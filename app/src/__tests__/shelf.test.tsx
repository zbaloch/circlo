import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import ShelfScreen from '@/app/shelf/index';
import { PostCard } from '@/components/post-card';
import type { FeedPost } from '@/lib/posts';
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
const mockPhoto = { uri: 'file:///picked/watch.jpg', type: 'image', width: 800, height: 600 };
const mockPickPhoto = jest.fn(async () => mockPhoto);
jest.mock('@/lib/pick-photo', () => ({ pickPhoto: () => mockPickPhoto() }));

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

beforeEach(() => {
  jest.clearAllMocks();
  mockHeaderRight = undefined;
});

/** Presses the header's Add button (the header is the navigator's, so its element is pressed directly). */
const pressHeaderAdd = async () => {
  await waitFor(() => expect(mockHeaderRight).toBeDefined());
  const button = mockHeaderRight!() as ReactElement<{ accessibilityLabel: string; onPress: () => void }>;
  expect(button.props.accessibilityLabel).toBe('Add to Shelf');
  await act(async () => button.props.onPress());
};

describe('my Shelf', () => {
  // Owner 2026-12-03: All is a row per kind with See all (Things their own row), and each cover says where it is.
  it('shows a row per kind under All, marks what only I see and where each is, and filters by kind', async () => {
    shelfApi().fetchShelf.mockResolvedValue([
      entry('i1', 'Project Hail Mary', 'book', 'now', { byline: 'Andy Weir', year: 2021, postId: 'p1' }),
      entry('i2', 'Elden Ring', 'game', 'want', { onlyMe: true }),
      entry('i3', 'Arrival', 'film', 'finished'),
      entry('i4', 'Leica Q3', 'thing', 'now'),
    ]);
    await render(<ShelfScreen />);
    await screen.findByText('Project Hail Mary');
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['Books', 'Films', 'Games', 'Things']);
    expect(screen.queryByText('Now')).toBeNull();
    expect(screen.queryByText('Want to')).toBeNull();
    expect(screen.getAllByTestId('shelf-state')).toHaveLength(4);
    expect(screen.getByText('Watched')).toBeTruthy();
    expect(screen.getByText('Have')).toBeTruthy();
    // Each a cover with its title and byline under it; a lock on what I keep to myself.
    expect(screen.getByRole('button', { name: 'Project Hail Mary, Andy Weir · 2021, Reading' })).toBeTruthy();
    expect(screen.getByText('Andy Weir · 2021')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Elden Ring, Backlog, only you' })).toBeTruthy();
    expect(screen.getAllByTestId('shelf-only-me')).toHaveLength(1);
    // Each kind's chip says how many (owner 2026-12-10).
    expect(screen.getByRole('button', { name: 'All (4)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Books (1)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Songs (0)' })).toBeTruthy();

    // See all only on a row with more than fit across a phone (impeccable audit 2026-12-11); a kind's chip opens it.
    expect(screen.queryByRole('button', { name: 'See all games' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Games (1)' }));
    expect(screen.queryByText('Project Hail Mary')).toBeNull();
    expect(screen.getByText('Elden Ring')).toBeTruthy();
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['Backlog']);

    // A kind's own states, as a second row (owner 2026-12-01), each with how many.
    expect(screen.getByRole('button', { name: 'Backlog (1)' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Playing (0)' }));
    expect(screen.queryByText('Elden Ring')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Dropped (0)' }));
    expect(screen.queryByText('Elden Ring')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'All (1)' }));
    expect(screen.getByText('Elden Ring')).toBeTruthy();
    // Songs are just heard: no second row.
    await fireEvent.press(screen.getByRole('button', { name: 'Songs (0)' }));
    expect(screen.queryByRole('button', { name: /^Dropped/ })).toBeNull();
  });

  it('opens an entry to move it, see its post, post about it, or remove it', async () => {
    const book = entry('i1', 'Project Hail Mary', 'book', 'now', { postId: 'p1' });
    shelfApi().fetchShelf.mockResolvedValue([book]);
    shelfApi().moveShelfItem.mockResolvedValue({ ...book, state: 'finished' });
    await render(<ShelfScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: /^Project Hail Mary/ }));

    await fireEvent.press(screen.getByRole('button', { name: 'Read' }));
    expect(shelfApi().moveShelfItem).toHaveBeenCalledWith('i1', 'finished');
    // Who sees it (owner 2026-12-01): my connections, one of my circles, or only me.
    expect(await screen.findByText('All your connections · 2 people')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Family' }));
    expect(shelfApi().setShelfItemAudience).toHaveBeenCalledWith('i1', { kind: 'circle', circle: 1 });
    expect(screen.getByText('Only people in Family · 1 person')).toBeTruthy();
    expect(screen.getByTestId('shelf-circle')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Only me' }));
    expect(shelfApi().setShelfItemAudience).toHaveBeenLastCalledWith('i1', { kind: 'onlyMe' });
    expect(screen.getByText('Only you. Kept from your connections.')).toBeTruthy();
    expect(screen.getByTestId('shelf-only-me')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Everyone' }));
    expect(shelfApi().setShelfItemAudience).toHaveBeenLastCalledWith('i1', { kind: 'everyone' });

    await fireEvent.press(screen.getByRole('button', { name: 'See post' }));
    expect(mockPush).toHaveBeenCalledWith('/post/p1');

    await fireEvent.press(await screen.findByRole('button', { name: /^Project Hail Mary/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Post about it' }));
    const handed = mockPush.mock.calls[1][0] as { pathname: string; params: { shelf: string } };
    expect(handed.pathname).toBe('/compose');
    expect(JSON.parse(handed.params.shelf)).toEqual({ pick: expect.objectContaining({ itemId: 'i1', title: 'Project Hail Mary' }), state: 'finished' });

    await fireEvent.press(await screen.findByRole('button', { name: /^Project Hail Mary/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Remove from Shelf' }));
    expect(mockAlert).toHaveBeenCalledWith('Remove Project Hail Mary?', 'Posts about it stay.', expect.anything());
    expect(shelfApi().removeShelfItem).toHaveBeenCalledWith('i1');
    await waitFor(() => expect(screen.queryByText('Project Hail Mary')).toBeNull());
  });

  it('adds something found in a catalogue, only for me, or adds it and posts about it', async () => {
    shelfApi().fetchShelf.mockResolvedValue([]);
    shelfApi().searchShelf.mockResolvedValue({
      searchable: true,
      results: [{ source: 'openlibrary', sourceId: 'OL1W', title: 'Project Hail Mary', byline: 'Andy Weir', year: 2021, cover: null }],
    });
    shelfApi().addToShelf.mockImplementation(async (pick: { title: string; kind: 'book' }, state: 'now') =>
      entry('new', pick.title, pick.kind, state),
    );
    await render(<ShelfScreen />);
    expect(await screen.findByText('Your Shelf')).toBeTruthy();
    await pressHeaderAdd();
    // Nothing searched yet: no adding by name.
    expect(screen.queryByText(/by name/)).toBeNull();

    await fireEvent.changeText(screen.getByLabelText('Search for a book'), 'hail mary');
    const found = await screen.findByRole('button', { name: 'Project Hail Mary, Andy Weir · 2021' }, { timeout: 3000 });
    // Results came back, but what I want may not be among them: adding by name follows them.
    expect(screen.getByRole('button', { name: 'Not here? Add “hail mary” by name' })).toBeTruthy();
    await fireEvent.press(found);
    expect(shelfApi().searchShelf).toHaveBeenCalledWith('book', 'hail mary');

    await fireEvent.press(screen.getByRole('button', { name: 'Want to read' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Only me' }));
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Add to Shelf' }));
    });
    expect(shelfApi().addToShelf).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'book', source: 'openlibrary', sourceId: 'OL1W', title: 'Project Hail Mary' }),
      'want',
      { kind: 'onlyMe' },
    );
    expect(mockToast).toHaveBeenCalledWith('Added to your Shelf');
    expect(await screen.findByRole('header', { name: 'Books' })).toBeTruthy();
  });

  it('adds something by name when the catalogue can’t search it', async () => {
    shelfApi().fetchShelf.mockResolvedValue([]);
    shelfApi().searchShelf.mockResolvedValue({ searchable: false, results: [] });
    shelfApi().addToShelf.mockImplementation(async (pick: { title: string; kind: 'game' }, state: 'now') => entry('g', pick.title, pick.kind, state));
    await render(<ShelfScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add something' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Game' }));
    await fireEvent.changeText(screen.getByLabelText('Search for a game'), 'Hollow Knight');
    expect(await screen.findByText(/Search isn’t available for games yet/, {}, { timeout: 3000 })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Add “Hollow Knight” by name' }));
    await fireEvent.changeText(screen.getByLabelText('Studio'), 'Team Cherry');
    await fireEvent.changeText(screen.getByLabelText('Year'), '2017');
    await fireEvent.press(screen.getByRole('button', { name: 'Use this' }));
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Add and post' }));
    });
    // Seen by my connections unless I say otherwise.
    expect(shelfApi().addToShelf).toHaveBeenCalledWith({ kind: 'game', title: 'Hollow Knight', byline: 'Team Cherry', year: 2017 }, 'now', { kind: 'everyone' });
    const handed = mockPush.mock.calls[0][0] as { params: { shelf: string } };
    expect(JSON.parse(handed.params.shelf)).toEqual({ pick: expect.objectContaining({ itemId: 'g', title: 'Hollow Knight' }), state: 'now' });
  });
});

describe('my own photo', () => {
  it('can be added to something added by name', async () => {
    shelfApi().fetchShelf.mockResolvedValue([]);
    shelfApi().searchShelf.mockResolvedValue({ searchable: true, results: [] });
    shelfApi().addToShelf.mockImplementation(async (pick: { title: string; kind: 'book' }, state: 'now') => entry('w', pick.title, pick.kind, state));
    await render(<ShelfScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add something' }));
    await fireEvent.changeText(screen.getByLabelText('Search for a book'), 'Grandma’s recipes');
    await fireEvent.press(await screen.findByRole('button', { name: 'Add “Grandma’s recipes” by name' }, { timeout: 3000 }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add a photo (optional)' }));
    expect(await screen.findByRole('button', { name: 'Remove photo' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Use this' }));
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Add to Shelf' }));
    });
    expect(shelfApi().addToShelf).toHaveBeenCalledWith(expect.objectContaining({ title: 'Grandma’s recipes', photo: mockPhoto }), 'now', { kind: 'everyone' });
  });

  it('is added, changed or removed from the item’s sheet, only where there’s no catalogue cover', async () => {
    const typed = entry('t1', 'Grandad’s watch', 'book', 'now');
    const mine = entry('t2', 'Old camera', 'book', 'now', { cover: 'http://bucket/photo.jpg', ownPhoto: true });
    const catalogued = entry('c1', 'Dune', 'book', 'want', { cover: 'http://api.test/v1/reading/image?u=x' });
    shelfApi().fetchShelf.mockResolvedValue([typed, mine, catalogued]);
    shelfApi().setShelfItemPhoto.mockImplementation(async (id: string, p: unknown) => ({ ...typed, itemId: id, ownPhoto: !!p, cover: p ? 'http://bucket/new.jpg' : null }));
    await render(<ShelfScreen />);

    await fireEvent.press(await screen.findByRole('button', { name: /^Grandad’s watch/ }));
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Add a photo' }));
    });
    expect(shelfApi().setShelfItemPhoto).toHaveBeenCalledWith('t1', mockPhoto);
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText('Close')[0]);

    await fireEvent.press(screen.getByRole('button', { name: /^Old camera/ }));
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Remove photo' }));
    });
    expect(shelfApi().setShelfItemPhoto).toHaveBeenLastCalledWith('t2', null);
    await fireEvent.press(screen.getAllByLabelText('Close')[0]);

    await fireEvent.press(screen.getByRole('button', { name: /^Dune/ }));
    expect(screen.queryByRole('button', { name: 'Add a photo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change photo' })).toBeNull();
  });
});

describe('adding by name', () => {
  it('is offered after a search, even one that finds nothing', async () => {
    shelfApi().fetchShelf.mockResolvedValue([]);
    shelfApi().searchShelf.mockResolvedValue({ searchable: true, results: [] });
    await render(<ShelfScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add something' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Song' }));
    await fireEvent.changeText(screen.getByLabelText('Search for a song'), 'Our Kitchen Song');
    expect(await screen.findByText('Nothing found.', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add “Our Kitchen Song” by name' })).toBeTruthy();
  });
});

describe('Add opens on the right kind', () => {
  it('opens on the tab’s kind, and under All on the kind added or changed last', async () => {
    shelfApi().fetchShelf.mockResolvedValue([entry('i1', 'Elden Ring', 'game', 'now'), entry('i2', 'Dune', 'book', 'want')]);
    await render(<ShelfScreen />);
    await screen.findByText('Elden Ring');

    await pressHeaderAdd(); // All: the newest entry is a game
    expect(screen.getByLabelText('Search for a game')).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText('Close')[0]);

    await fireEvent.press(screen.getByRole('button', { name: 'Albums (0)' }));
    await pressHeaderAdd();
    expect(screen.getByLabelText('Search for an album')).toBeTruthy();
  });
});

describe('something already on my Shelf', () => {
  it('is marked in search, and opens instead of being added again (also when typed by name)', async () => {
    const book = entry('i1', 'Project Hail Mary', 'book', 'now', { byline: 'Andy Weir', source: 'openlibrary', sourceId: 'OL1W' });
    const song = entry('i2', 'Our Kitchen Song', 'song', 'want');
    shelfApi().fetchShelf.mockResolvedValue([book, song]);
    shelfApi().searchShelf.mockResolvedValue({
      searchable: true,
      results: [
        { source: 'openlibrary', sourceId: 'OL1W', title: 'Project Hail Mary', byline: 'Andy Weir', year: 2021, cover: null },
        { source: 'openlibrary', sourceId: 'OL9W', title: 'Hail Mary Pass', byline: null, year: null, cover: null },
      ],
    });
    await render(<ShelfScreen />);
    await screen.findByText('Project Hail Mary');
    await fireEvent.press(screen.getByRole('button', { name: 'Books (1)' }));
    await pressHeaderAdd();
    await fireEvent.changeText(screen.getByLabelText('Search for a book'), 'hail mary');
    const have = await screen.findByRole('button', { name: 'Project Hail Mary, Andy Weir · 2021, On your Shelf · Reading' }, { timeout: 3000 });
    expect(screen.getAllByTestId('cover-badge')).toHaveLength(1); // only the one I have
    await fireEvent.press(have);
    // Its sheet opens (states, who sees it…); nothing is added.
    expect(screen.getByText('Who sees it')).toBeTruthy();
    expect(shelfApi().addToShelf).not.toHaveBeenCalled();

    // By name: a typed title I already have opens that one too.
    await fireEvent.press(screen.getAllByLabelText('Close')[0]);
    shelfApi().searchShelf.mockResolvedValue({ searchable: true, results: [] });
    await fireEvent.press(screen.getByRole('button', { name: 'All (2)' }));
    await pressHeaderAdd();
    await fireEvent.press(screen.getByRole('button', { name: 'Song' }));
    await fireEvent.changeText(screen.getByLabelText('Search for a song'), 'our kitchen song');
    await fireEvent.press(await screen.findByRole('button', { name: 'Add “our kitchen song” by name' }, { timeout: 3000 }));
    await fireEvent.press(screen.getByRole('button', { name: 'Use this' }));
    expect(screen.getByText('Who sees it')).toBeTruthy();
    expect(shelfApi().addToShelf).not.toHaveBeenCalled();
  });
});

describe('searching', () => {
  it('keeps the last results (faded) while the next search loads, and never shows another kind’s', async () => {
    shelfApi().fetchShelf.mockResolvedValue([]);
    let answer: (v: unknown) => void = () => {};
    const dune = { source: 'openlibrary', sourceId: 'OL1W', title: 'Dune', byline: 'Frank Herbert', year: 1965, cover: null };
    shelfApi()
      .searchShelf.mockResolvedValueOnce({ searchable: true, results: [dune] })
      .mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await render(<ShelfScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add something' }));
    await fireEvent.changeText(screen.getByLabelText('Search for a book'), 'dune');
    await screen.findByRole('button', { name: 'Dune, Frank Herbert · 1965' }, { timeout: 3000 });

    // More words: the old results stay put while the new ones load, with a spinner in the field.
    await fireEvent.changeText(screen.getByLabelText('Search for a book'), 'dune messiah');
    await waitFor(() => expect(shelfApi().searchShelf).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(screen.getByRole('button', { name: 'Dune, Frank Herbert · 1965' })).toBeTruthy();
    expect(screen.getByTestId('shelf-searching')).toBeTruthy();
    expect(screen.queryByText(/by name/)).toBeNull(); // offered once these words have an answer
    await act(async () => answer({ searchable: true, results: [] }));
    expect(screen.getByText('Nothing found.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Dune, Frank Herbert · 1965' })).toBeNull();

    // Another kind with the same words: nothing from books is shown as a film.
    await fireEvent.changeText(screen.getByLabelText('Search for a book'), 'dune');
    await fireEvent.press(screen.getByRole('button', { name: 'Film' }));
    expect(screen.queryByText('Nothing found.')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Dune/ })).toBeNull();
    expect(screen.getByTestId('shelf-searching')).toBeTruthy();
  });
});

describe('a post about something', () => {
  it('shows what it is about on the card', async () => {
    const post: FeedPost = {
      postId: 'p1',
      authorId: 'u1',
      authorName: 'Sara',
      authorHandle: 'sara',
      createdAtMs: Date.now(),
      text: '',
      media: [],
      mine: false,
      replyCount: 0,
      likeCount: 0,
      likedByMe: false,
      shelf: { kind: 'book', state: 'now', title: 'Project Hail Mary', byline: 'Andy Weir', year: 2021, cover: null },
    };
    await render(<PostCard post={post} name="Sara" handle="sara" />);
    expect(screen.getByLabelText('Reading: Project Hail Mary, Andy Weir · 2021')).toBeTruthy();
    expect(screen.getByText('Reading')).toBeTruthy();
  });

  it('credits a thing’s photo beside it', async () => {
    const post: FeedPost = {
      postId: 'p2',
      authorId: 'u1',
      authorName: 'Sara',
      authorHandle: 'sara',
      createdAtMs: Date.now(),
      text: '',
      media: [],
      mine: false,
      replyCount: 0,
      likeCount: 0,
      likedByMe: false,
      shelf: { kind: 'thing', state: 'finished', title: 'Leica M6', byline: 'camera', year: null, cover: 'http://api.test/c', coverCredit: 'Photo: Jane Doe, CC BY 4.0 (Wikimedia Commons)' },
    };
    await render(<PostCard post={post} name="Sara" handle="sara" />);
    expect(screen.getByText('Had')).toBeTruthy();
    expect(screen.getByText('Photo: Jane Doe, CC BY 4.0 (Wikimedia Commons)')).toBeTruthy();
  });
});
