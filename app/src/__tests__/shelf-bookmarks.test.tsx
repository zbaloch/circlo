import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import ShelfScreen from '@/app/shelf/index';
import type { ShelfEntry } from '@/lib/shelf';

jest.setTimeout(20_000);

const mockPush = jest.fn();
let mockHeaderRight: (() => ReactElement | null) | undefined;
jest.mock('expo-router', () => ({
  router: { push: (p: unknown) => mockPush(p), back: jest.fn() },
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({
    setOptions: (o: { headerRight?: () => ReactElement | null }) => {
      mockHeaderRight = o.headerRight;
    },
  }),
  useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn]),
}));
jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useSharedValue: (v: number) => ({ value: v }),
  useAnimatedStyle: () => ({}),
  withTiming: (v: number) => v,
}));
jest.mock('@/api/client', () => ({ api: {}, ok: jest.fn(), API_URL: 'http://api.test' }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
// One session object, as the app's is: a new account on every render would reload the Shelf each time.
const mockSession = { status: 'signedIn', account: { userId: 'me', handle: 'me' } };
jest.mock('@/lib/session', () => ({ useSession: () => mockSession }));
const mockToast = jest.fn();
jest.mock('@/lib/toast', () => ({ showToast: (m: string) => mockToast(m) }));
type Btn = { text: string; style?: string; onPress?: () => void };
const mockAlert = jest.fn((_t: string, _m?: string, buttons?: Btn[]) => buttons?.find((b) => b.style === 'destructive')?.onPress?.());
jest.mock('@/lib/dialog', () => ({ ...jest.requireActual('@/lib/dialog'), showAlert: (t: string, m?: string, b?: Btn[]) => mockAlert(t, m, b) }));
jest.mock('@/lib/shelf', () => ({
  ...jest.requireActual('@/lib/shelf'),
  fetchShelf: jest.fn(),
  searchShelf: jest.fn(),
  addToShelf: jest.fn(),
  moveShelfItem: jest.fn(),
  setShelfItemAudience: jest.fn(async () => ({})),
  setShelfItemPhoto: jest.fn(),
  removeShelfItem: jest.fn(async () => {}),
  setShelfItemTags: jest.fn(async () => ({})),
  pinShelfItem: jest.fn(),
  fetchBookmarkPreview: jest.fn(),
}));

const shelfApi = () => jest.requireMock('@/lib/shelf') as Record<string, jest.Mock>;
// My circles (names only I see) and one connection, in Family.
jest.mock('@/lib/addressbook', () => ({
  ...jest.requireActual('@/lib/addressbook'),
  loadAddressBook: async () => ({
    circleDefs: jest.requireActual('@/lib/addressbook').STARTER_CIRCLES,
    contacts: { bo: { status: 'accepted', displayName: 'Bo', handle: 'bo', circles: [1] }, cy: { status: 'accepted', displayName: 'Cy', handle: 'cy', circles: [] } },
  }),
}));

const entry = (itemId: string, title: string, kind: ShelfEntry['kind'], state: ShelfEntry['state'], extra: Partial<ShelfEntry> = {}): ShelfEntry => ({
  itemId,
  kind,
  state,
  title,
  byline: null,
  year: null,
  cover: null,
  postId: null,
  updatedAtMs: 0,
  ...extra,
});

const mockOpen = jest.fn(async (_url: string, _colors: unknown) => {});
jest.mock('@/lib/open-article', () => ({ openArticle: (url: string, colors: unknown) => mockOpen(url, colors) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockHeaderRight = undefined;
});

const pressHeaderAdd = async () => {
  await waitFor(() => expect(mockHeaderRight).toBeDefined());
  const button = mockHeaderRight!() as ReactElement<{ onPress: () => void }>;
  await act(async () => button.props.onPress());
};

const bookmark = (itemId: string, title: string, url: string, tags: string[], extra: Partial<ShelfEntry> = {}) =>
  entry(itemId, title, 'bookmark', 'finished', { url, tags, description: `${title}, described`, ...extra });

// Owner 2026-12-09: links to remember, with their page's title and picture, tagged into lists, shared like Things,
// opened with a tap; the link itself never shown.
describe('bookmarks on my Shelf', () => {
  it('saves a link with its page’s preview, my tags and who sees it', async () => {
    shelfApi().fetchShelf.mockResolvedValue([bookmark('b0', 'Old one', 'https://old.example/', ['Fonts'])]);
    shelfApi().fetchBookmarkPreview.mockResolvedValue({
      title: 'tweakcn — Theme editor',
      description: 'Customise shadcn themes',
      image: 'http://api.test/v1/reading/image?x',
      found: true,
    });
    shelfApi().addToShelf.mockImplementation(async (pick: { title: string; url: string }) => bookmark('b1', pick.title, pick.url, ['UI/UX']));
    await render(<ShelfScreen />);
    await screen.findByText('Old one');
    await pressHeaderAdd();
    await fireEvent.press(screen.getByRole('button', { name: 'Bookmark' }));
    await fireEvent.changeText(screen.getByLabelText('Link'), 'tweakcn.com');
    await waitFor(() => expect(shelfApi().fetchBookmarkPreview).toHaveBeenCalledWith('https://tweakcn.com/'), { timeout: 3000 });
    await fireEvent.press(await screen.findByRole('button', { name: 'Use this' }));

    // The page's title, mine to change; tags typed or picked from my others; who sees it.
    expect(screen.getByLabelText('Title').props.value).toBe('tweakcn — Theme editor');
    await fireEvent.changeText(screen.getByLabelText('Title'), 'tweakcn');
    await fireEvent.changeText(screen.getByLabelText('Add a tag'), '#UI/UX');
    await fireEvent(screen.getByLabelText('Add a tag'), 'submitEditing');
    expect(screen.getByRole('button', { name: 'Remove tag UI/UX' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Add tag Fonts' }));
    await fireEvent.changeText(screen.getByLabelText('Add a tag'), 'colours');
    await fireEvent.press(await screen.findByRole('button', { name: 'Family' }));
    // Nowhere the link itself.
    expect(screen.queryByText(/tweakcn\.com/)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Save bookmark' }));

    expect(shelfApi().addToShelf).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'bookmark', title: 'tweakcn', url: 'https://tweakcn.com/', description: 'Customise shadcn themes' }),
      'finished',
      { kind: 'circle', circle: 1 },
      // What was typed but not yet added is kept too.
      ['UI/UX', 'Fonts', 'colours'],
    );
    expect(mockToast).toHaveBeenCalledWith('Saved to your Shelf');
  });

  it('a link already saved opens it instead of saving it twice', async () => {
    shelfApi().fetchShelf.mockResolvedValue([bookmark('b0', 'tweakcn', 'https://tweakcn.com/', [])]);
    shelfApi().fetchBookmarkPreview.mockResolvedValue({ title: 'tweakcn', description: null, image: null, found: true });
    await render(<ShelfScreen />);
    await pressHeaderAdd();
    await fireEvent.changeText(await screen.findByLabelText('Link'), 'https://tweakcn.com/');
    await fireEvent.press(await screen.findByRole('button', { name: 'Open it' }, { timeout: 3000 }));
    expect(shelfApi().addToShelf).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Open link' })).toBeTruthy();
  });

  it('opens a bookmark’s link with a tap, lists them by tag, and changes their tags from ⋯', async () => {
    shelfApi().fetchShelf.mockResolvedValue([
      bookmark('b1', 'tweakcn', 'https://tweakcn.com/', ['UI/UX']),
      bookmark('b2', 'Fonts site', 'https://fonts.example/', ['Type', 'ui/ux']),
      entry('i1', 'Arrival', 'film', 'finished'),
    ]);
    await render(<ShelfScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'See all bookmarks' }));
    expect(screen.queryByText('Arrival')).toBeNull();
    expect(screen.queryByText(/https?:/)).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'tweakcn, bookmark. Opens the link' }));
    expect(mockOpen).toHaveBeenCalledWith('https://tweakcn.com/', expect.anything());

    // My tags are my lists.
    // My tags, each with how many bookmarks it has (owner 2026-12-10).
    expect(screen.getByRole('button', { name: 'Bookmarks (2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All (2)' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Type (1)' }));
    expect(screen.queryByText('tweakcn')).toBeNull();
    expect(screen.getByText('Fonts site')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'UI/UX (2)' }));
    expect(screen.getByText('tweakcn')).toBeTruthy();
    expect(screen.getByText('Fonts site')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'More for tweakcn' }));
    expect(screen.queryByRole('button', { name: 'Post about it' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove tag UI/UX' }));
    expect(shelfApi().setShelfItemTags).toHaveBeenCalledWith('b1', []);
  });

  // Owner 2026-12-09: pinned bookmarks stay at the top, the newest pin first; only I see the pin.
  it('pins a bookmark to the top from ⋯, and unpins it', async () => {
    shelfApi().fetchShelf.mockResolvedValue([
      bookmark('b1', 'Newest', 'https://a.example/', []),
      bookmark('b2', 'Older', 'https://b.example/', [], { pinnedAtMs: 1000 }),
      bookmark('b3', 'Oldest', 'https://c.example/', []),
    ]);
    shelfApi().pinShelfItem.mockImplementation(async (itemId: string, pinned: boolean) =>
      bookmark(itemId, 'Oldest', 'https://c.example/', [], pinned ? { pinnedAtMs: 2000 } : {}),
    );
    await render(<ShelfScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'See all bookmarks' }));
    const order = () => screen.getAllByRole('button', { name: /Opens the link$/ }).map((b) => b.props.accessibilityLabel as string);
    expect(order()).toEqual(['Older, pinned bookmark. Opens the link', 'Newest, bookmark. Opens the link', 'Oldest, bookmark. Opens the link']);
    expect(screen.getAllByTestId('shelf-pinned')).toHaveLength(1);

    await fireEvent.press(screen.getByRole('button', { name: 'More for Oldest' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Pin to top' }));
    expect(shelfApi().pinShelfItem).toHaveBeenCalledWith('b3', true);
    await waitFor(() => expect(order()[0]).toBe('Oldest, pinned bookmark. Opens the link'));
    expect(order()[1]).toBe('Older, pinned bookmark. Opens the link');

    await fireEvent.press(screen.getByRole('button', { name: 'More for Oldest' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Unpin' }));
    expect(shelfApi().pinShelfItem).toHaveBeenCalledWith('b3', false);
    await waitFor(() => expect(order()).toEqual(['Older, pinned bookmark. Opens the link', 'Newest, bookmark. Opens the link', 'Oldest, bookmark. Opens the link']));
  });
});
