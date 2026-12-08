import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { emptyYearText, orderLabel } from '@/components/post-order-bar';
import { ProfileFeed } from '@/components/profile-feed';
import { keepLoaded } from '@/lib/merge-page';
import { yearRange } from '@/lib/posts';

jest.setTimeout(20_000);

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn]),
}));
jest.mock('@/api/client', () => ({}));
jest.mock('@/lib/addressbook', () => ({
  ...jest.requireActual('@/lib/addressbook'),
  loadAddressBook: async () => ({ circleDefs: jest.requireActual('@/lib/addressbook').STARTER_CIRCLES, contacts: {} }),
}));
const mockFetch = jest.fn();
const mockYears = jest.fn();
jest.mock('@/lib/posts', () => ({
  ...jest.requireActual('@/lib/posts'),
  fetchAuthorPosts: (...a: unknown[]) => mockFetch(...a),
  fetchPostYears: (...a: unknown[]) => mockYears(...a),
}));
jest.mock('@/lib/thread', () => ({ fetchUserReplies: async () => [] }));
jest.mock('@/lib/shelf', () => ({ ...jest.requireActual('@/lib/shelf'), fetchShelf: async () => [] }));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/post-card', () => {
  const { Text } = jest.requireActual('react-native');
  return { PostCard: ({ post }: { post: { text: string } }) => <Text>{post.text}</Text> };
});
jest.mock('@/components/reply-card', () => ({ ReplyCard: () => null }));
jest.mock('@/components/post-actions', () => ({ usePostActions: () => ({ cardProps: () => ({}), sheet: null }) }));

const account = { userId: 'me', handle: 'me' } as never;
const at = (y: number) => new Date(y, 5, 1).getTime();
const post = (id: string, y: number) => ({ postId: id, text: `from ${y}`, media: [], authorId: 'maira', mine: false, createdAtMs: at(y) });
const ALL = [post('p3', 2021), post('p2', 2018), post('p1', 2014)];

// Owner 2026-12-08: "where we show posts add the ability to order by ascending or descending dates... also the ability
// to filter dates by year and filter should show the years that the user has posts".
describe('older posts on a profile', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockYears.mockReset();
    mockYears.mockResolvedValue([
      { year: 2021, count: 1 },
      { year: 2018, count: 1 },
      { year: 2014, count: 1 },
    ]);
    mockFetch.mockImplementation(async (_a: unknown, _u: string, opts: { order?: string; year?: number }) => {
      const posts = ALL.filter((p) => opts.year === undefined || new Date(p.createdAtMs).getFullYear() === opts.year);
      return { posts: opts.order === 'oldest' ? [...posts].reverse() : posts, hasMore: false };
    });
  });

  it('turns the order around: oldest first', async () => {
    await render(<ProfileFeed account={account} userId="maira" name="Maira" />);
    expect(await screen.findByText('from 2021')).toBeTruthy();
    expect(screen.getAllByText(/^from /).map((t) => t.props.children)).toEqual(['from 2021', 'from 2018', 'from 2014']);
    await fireEvent.press(screen.getByLabelText('Newest first. Show oldest first'));
    await waitFor(() => expect(screen.getAllByText(/^from /).map((t) => t.props.children)).toEqual(['from 2014', 'from 2018', 'from 2021']));
    expect(mockFetch).toHaveBeenLastCalledWith(account, 'maira', { audience: undefined, order: 'oldest', year: undefined });
    expect(screen.getByText('Oldest first')).toBeTruthy();
  });

  it('offers only the years they have posts in, and shows one', async () => {
    await render(<ProfileFeed account={account} userId="maira" name="Maira" />);
    expect(await screen.findByLabelText('2018, 1 post')).toBeTruthy();
    expect(mockYears).toHaveBeenCalledWith('maira', undefined);
    expect(screen.queryByLabelText(/^2019/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('2018, 1 post'));
    await waitFor(() => expect(screen.queryByText('from 2021')).toBeNull());
    expect(screen.getByText('from 2018')).toBeTruthy();
    expect(mockFetch).toHaveBeenLastCalledWith(account, 'maira', { audience: undefined, order: 'newest', year: 2018 });
    expect(screen.getByLabelText('2018, 1 post').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByLabelText('All years'));
    expect(await screen.findByText('from 2021')).toBeTruthy();
  });

  it('with posts in one year only, there’s no year to choose', async () => {
    mockYears.mockResolvedValue([{ year: 2026, count: 4 }]);
    await render(<ProfileFeed account={account} userId="maira" name="Maira" />);
    expect(await screen.findByText('Newest first')).toBeTruthy();
    expect(screen.queryByLabelText('All years')).toBeNull();
  });

  it('a year is that year in this device’s own time', () => {
    expect(yearRange(2018)).toEqual({ since: new Date(2018, 0, 1).toISOString(), until: new Date(2019, 0, 1).toISOString() });
    expect(orderLabel('oldest')).toBe('Oldest first');
    expect(emptyYearText(2019, true)).toBe('No photos or videos from 2019.');
    expect(emptyYearText(undefined, false)).toBeUndefined();
  });

  it('coming back to an oldest-first list keeps the later posts already loaded', () => {
    const p = (id: string, t: number) => ({ id, t });
    const opts = { id: (x: { id: string }) => x.id, at: (x: { t: number }) => x.t, more: true, oldestFirst: true };
    expect(keepLoaded([p('a', 1), p('b', 2), p('c', 3)], [p('a', 1), p('b', 2)], opts).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
});
