import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { emptyFilterText, filterValue, postFilterOptions } from '@/components/post-filter-bar';
import { ProfileFeed } from '@/components/profile-feed';
import { STARTER_CIRCLES } from '@/lib/addressbook';

jest.setTimeout(20_000);

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn]),
}));
jest.mock('@/api/client', () => ({}));
jest.mock('@/lib/addressbook', () => ({
  ...jest.requireActual('@/lib/addressbook'),
  loadAddressBook: async () => ({ circleDefs: [...jest.requireActual('@/lib/addressbook').STARTER_CIRCLES, { id: 6, name: 'Book Club', membersVisible: false }], contacts: {} }),
}));
const mockFetch = jest.fn();
jest.mock('@/lib/posts', () => ({
  ...jest.requireActual('@/lib/posts'),
  fetchAuthorPosts: (...a: unknown[]) => mockFetch(...a),
}));
jest.mock('@/lib/thread', () => ({ fetchUserReplies: async () => [] }));
const mockShelf = jest.fn();
const mockCopy = jest.fn();
jest.mock('@/lib/shelf', () => ({
  ...jest.requireActual('@/lib/shelf'),
  fetchShelf: (...a: unknown[]) => mockShelf(...a),
  copyToShelf: (...a: unknown[]) => mockCopy(...a),
}));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
// Cards need Reanimated's native runtime; a stand-in shows the post's text.
jest.mock('@/components/post-card', () => {
  const { Text } = jest.requireActual('react-native');
  return { PostCard: ({ post }: { post: { text: string } }) => <Text>{post.text}</Text> };
});
jest.mock('@/components/reply-card', () => ({ ReplyCard: () => null }));
jest.mock('@/components/post-actions', () => ({ usePostActions: () => ({ cardProps: () => ({}), sheet: null }) }));

const account = { userId: 'me', handle: 'me' } as never;
const post = (id: string, text: string) => ({ postId: id, text, media: [], authorId: 'me', mine: true, createdAtMs: 0 });

describe('filtering my profile by circle', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockImplementation(async (_a: unknown, _u: string, opts: { audience?: unknown }) => ({
      posts: opts.audience === 'onlyMe' ? [post('p1', 'a thought')] : opts.audience === 2 ? [] : [post('p1', 'a thought'), post('p2', 'hello all')],
      hasMore: false,
    }));
  });

  it('shows only the posts shared with the chosen circle, Only me or Everyone', async () => {
    await render(<ProfileFeed account={account} userId="me" name="Me" />);
    expect(await screen.findByText('hello all')).toBeTruthy();
    // All, Only me, Everyone, then my circles in order.
    await waitFor(() => expect(screen.getByLabelText('Shared with Book Club')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Shared with Only me'));
    await waitFor(() => expect(screen.queryByText('hello all')).toBeNull());
    expect(screen.getByText('a thought')).toBeTruthy();
    expect(mockFetch).toHaveBeenLastCalledWith(account, 'me', { audience: 'onlyMe', order: 'newest' });
    expect(screen.getByLabelText('Shared with Only me').props.accessibilityState).toEqual({ selected: true });

    await fireEvent.press(screen.getByLabelText('Shared with Close Friends'));
    expect(await screen.findByText('No posts shared with Close Friends yet.')).toBeTruthy();
    expect(mockFetch).toHaveBeenLastCalledWith(account, 'me', { audience: 2, order: 'newest' });

    await fireEvent.press(screen.getByLabelText('All posts'));
    expect(await screen.findByText('hello all')).toBeTruthy();
  });

  it('isn’t there on anyone else’s profile, whose circles I never see', async () => {
    await render(<ProfileFeed account={account} userId="imran" name="Imran" />);
    expect(await screen.findByText('hello all')).toBeTruthy();
    expect(screen.queryByLabelText('All posts')).toBeNull();
    expect(mockFetch).toHaveBeenCalledWith(account, 'imran', { audience: undefined, order: 'newest' });
  });

  it('lists the choices and says when one is empty', () => {
    expect(postFilterOptions({ circleDefs: STARTER_CIRCLES }).map((o) => o.label)).toEqual([
      'All',
      'Only me',
      'Everyone',
      'Family',
      'Close Friends',
      'School',
      'Work',
      'Acquaintances',
    ]);
    expect(postFilterOptions({ circleDefs: STARTER_CIRCLES }).map((o) => filterValue(o.key))).toEqual([undefined, 'onlyMe', 'everyone', 1, 2, 3, 4, 5]);
    const [all, onlyMe] = postFilterOptions(null);
    expect(emptyFilterText(all, false)).toBeUndefined();
    expect(emptyFilterText(onlyMe, true)).toBe('No photos or videos just for you yet.');
  });
});

describe('a profile’s Shelf tab', () => {
  const item = (title: string, kind: string, state: string, postId: string | null = null, extra: object = {}) =>
    ({ kind, state, title, byline: null, year: null, cover: null, postId, updatedAtMs: 0, itemId: `id-${title}`, ...extra });

  it('shows someone’s Shelf as covers, with the same kind filters as my own', async () => {
    mockFetch.mockResolvedValue({ posts: [], hasMore: false });
    mockShelf.mockImplementation(async (_a: unknown, who: string) =>
      who === 'imran' ? [item('Dune', 'book', 'now', 'p9'), item('Elden Ring', 'game', 'want'), item('Abbey Road', 'album', 'finished')] : []);
    await render(<ProfileFeed account={account} userId="imran" name="Imran" />);
    await fireEvent.press(await screen.findByRole('tab', { name: 'Shelf' }));
    expect(await screen.findByText('Dune')).toBeTruthy();
    expect(mockShelf).toHaveBeenCalledWith(account, 'imran');
    // Each chip says how many of theirs I can see (owner 2026-12-10).
    for (const chip of ['All (3)', 'Books (1)', 'Films (0)', 'TV (0)', 'Games (1)', 'Albums (1)', 'Songs (0)']) {
      expect(screen.getByRole('button', { name: chip })).toBeTruthy();
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Games (1)' }));
    expect(screen.getByRole('button', { name: 'Backlog (1)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Playing (0)' })).toBeTruthy();
    expect(screen.queryByText('Dune')).toBeNull();
    expect(screen.getByText('Elden Ring')).toBeTruthy();

    // A cover opens a sheet: their post, and adding it to my own Shelf.
    await fireEvent.press(screen.getByRole('button', { name: 'All (3)' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Dune, Reading' }));
    await fireEvent.press(screen.getByRole('button', { name: 'See Imran’s post' }));
    expect(jest.requireMock('expo-router').router.push).toHaveBeenCalledWith('/post/p9');
  });
});

describe('adding from someone else’s Shelf', () => {
  const item = (title: string, kind: string, state: string, extra: object = {}) =>
    ({ kind, state, title, byline: null, year: null, cover: null, postId: null, updatedAtMs: 0, itemId: `id-${title}`, ...extra });

  it('says when it’s on my Shelf already, and otherwise adds it in the state I choose', async () => {
    mockFetch.mockResolvedValue({ posts: [], hasMore: false });
    const dune = item('Dune', 'book', 'now', { source: 'openlibrary', sourceId: 'OL1W' });
    const ring = item('Elden Ring', 'game', 'want', { source: 'wikidata', sourceId: 'game:Q64826862' });
    mockShelf.mockImplementation(async (_a: unknown, who: string) =>
      who === 'imran' ? [dune, ring] : [item('Dune', 'book', 'finished', { itemId: 'mine-1', source: 'openlibrary', sourceId: 'OL1W' })]);
    // As the server does: my own copy of their item, the same catalogue entry.
    mockCopy.mockImplementation(async (theirs: object, state: string) => ({ ...theirs, state, itemId: 'mine-2', postId: null }));
    await render(<ProfileFeed account={account} userId="imran" name="Imran" />);
    await fireEvent.press(await screen.findByRole('tab', { name: 'Shelf' }));

    await fireEvent.press(await screen.findByRole('button', { name: 'Dune, Reading' }));
    expect(screen.getByText('On your Shelf · Read')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to my Shelf' })).toBeNull();
    await fireEvent.press(screen.getAllByLabelText('Close')[0]);

    await fireEvent.press(screen.getByRole('button', { name: 'Elden Ring, Backlog' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Playing' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add to my Shelf' }));
    expect(mockCopy).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'id-Elden Ring' }), 'now', { kind: 'everyone' });
    expect(await screen.findByText('On your Shelf · Playing')).toBeTruthy();
  });
});
