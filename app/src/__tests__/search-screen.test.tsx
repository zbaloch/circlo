import { act, fireEvent, render, screen } from '@testing-library/react-native';

import SearchPage from '@/app/search';
import { SearchButton } from '@/components/search-button';
import type { SearchHit, SearchSection } from '@/lib/search';

const mockRouter = { push: jest.fn() };
let mockParams: Record<string, string> = {};
const mockRedirect = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockRouter.push(...a) },
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ canGoBack: () => true, goBack: jest.fn() }),
  Redirect: ({ href }: { href: unknown }) => {
    mockRedirect(href);
    return null;
  },
}));
let mockSidebar = 'none';
jest.mock('@/lib/web-layout', () => ({ useSidebar: () => mockSidebar }));
jest.mock('@/lib/session', () => ({ useSession: () => ({ status: 'signedIn', account: { userId: 'me', handle: 'me' } }) }));
jest.mock('@/api/client', () => ({ ApiError: class extends Error {}, api: {}, ok: (r: unknown) => r }));
const mockSearch = jest.fn();
let mockRecent: string[] = [];
const mockKeep = jest.fn();
const mockForget = jest.fn();
jest.mock('@/lib/search', () => ({
  ...jest.requireActual('@/lib/search'),
  search: (...a: unknown[]) => mockSearch(...a),
  recentSearches: async () => mockRecent,
  keepSearches: async (...a: unknown[]) => mockKeep(...a),
  forgetSearches: async (...a: unknown[]) => mockForget(...a),
}));

const post = (id: string, text: string): SearchHit => ({ type: 'post', id, text, person: { userId: 'ana', name: 'Ana', username: 'ana', avatarUrl: null }, at: '2026-12-01T10:00:00Z' });
const section = (s: Partial<SearchSection> & Pick<SearchSection, 'tab'>): SearchSection => ({ hits: [], next: null, count: null, countMore: false, filters: null, failed: false, ...s });

async function type(words: string) {
  await fireEvent.changeText(screen.getByLabelText('Search Circlo'), words);
}
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

describe('Search', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockParams = {};
    mockRecent = [];
    mockSidebar = 'none';
    mockSearch.mockResolvedValue([section({ tab: 'posts', hits: [post('p1', 'by the river')], next: 't:1:00' }), section({ tab: 'people' })]);
  });
  afterEach(() => jest.useRealTimers());

  it('searches once typing stops, under All, and opens a result', async () => {
    await render(<SearchPage />);
    await type('ri');
    await wait(100);
    await type('river');
    await wait(299);
    expect(mockSearch).not.toHaveBeenCalled();
    await wait(1);
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(mockSearch).toHaveBeenCalledWith('river', null, null);
    // Kinds with nothing have no heading.
    expect(screen.queryByRole('header', { name: 'People' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: /^Ana, Post/ }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/post/[id]', params: { id: 'p1' } });
    expect(mockKeep).toHaveBeenCalledWith('me', ['river']);
  });

  it('an older answer never replaces a newer one', async () => {
    let first: (s: SearchSection[]) => void = () => {};
    mockSearch.mockImplementationOnce(() => new Promise((r) => (first = r)));
    await render(<SearchPage />);
    await type('river');
    await wait(300);
    mockSearch.mockResolvedValue([section({ tab: 'posts', hits: [post('p2', 'at the lake')] })]);
    await type('lake');
    await wait(300);
    await act(async () => first([section({ tab: 'posts', hits: [post('p1', 'by the river')] })]));
    expect(screen.getByRole('button', { name: /lake/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /river/ })).toBeNull();
  });

  it('a tab keeps the words and asks at once; chips narrow it', async () => {
    await render(<SearchPage />);
    await type('dune');
    await wait(300);
    mockSearch.mockResolvedValue([section({ tab: 'shelf', hits: [{ type: 'shelf', id: 's1', kind: 'book', title: 'Dune' }], count: 2, filters: ['book', 'film'] })]);
    await fireEvent.press(screen.getByRole('tab', { name: 'Shelf' }));
    await wait(0);
    expect(mockSearch).toHaveBeenLastCalledWith('dune', 'shelf', null);
    expect(screen.getByText('2 results')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Books' }));
    await wait(0);
    expect(mockSearch).toHaveBeenLastCalledWith('dune', 'shelf', 'book');
    await fireEvent.press(screen.getByRole('button', { name: 'Books' }));
    await wait(0);
    expect(mockSearch).toHaveBeenLastCalledWith('dune', 'shelf', null);
  });

  it('See all goes to that tab, and scrolling loads more', async () => {
    await render(<SearchPage />);
    await type('river');
    await wait(300);
    mockSearch.mockResolvedValue([section({ tab: 'posts', hits: [post('p1', 'one')], next: 't:9:00', count: 2 })]);
    await fireEvent.press(screen.getByRole('button', { name: 'See all in Posts' }));
    await wait(0);
    mockSearch.mockResolvedValue([section({ tab: 'posts', hits: [post('p1', 'one'), post('p2', 'two')] })]);
    await act(async () => screen.getByTestId('search-results').props.onEndReached?.({ distanceFromEnd: 0 }));
    await wait(0);
    expect(mockSearch).toHaveBeenLastCalledWith('river', 'posts', null, 't:9:00');
    expect(screen.getAllByRole('button', { name: /^Ana, Post/ })).toHaveLength(2);
  });

  it('says when there’s nothing, when one kind failed, and when it couldn’t search', async () => {
    mockSearch.mockResolvedValue([section({ tab: 'posts' })]);
    await render(<SearchPage />);
    await type('zebra');
    await wait(300);
    expect(screen.getByText('No results for “zebra”')).toBeTruthy();
    mockSearch.mockResolvedValue([section({ tab: 'posts', hits: [post('p1', 'here')] }), section({ tab: 'messages', failed: true })]);
    await type('zebras');
    await wait(300);
    expect(screen.getByText('Couldn’t search Messages.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /here/ })).toBeTruthy();
    mockSearch.mockRejectedValueOnce(new Error('offline'));
    await type('zebra crossing');
    await wait(300);
    expect(screen.getByText('Couldn’t search. Check your connection.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await wait(0);
    expect(screen.queryByText('Couldn’t search. Check your connection.')).toBeNull();
  });

  it('shows recent searches before typing, to use, remove or clear', async () => {
    mockRecent = ['dune', 'river'];
    await render(<SearchPage />);
    await wait(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Remove dune from recent searches' }));
    expect(mockKeep).toHaveBeenCalledWith('me', ['river']);
    await fireEvent.press(screen.getByRole('button', { name: 'Search for river' }));
    await wait(300);
    expect(mockSearch).toHaveBeenCalledWith('river', null, null);
    await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Clear all recent searches' }));
    expect(mockForget).toHaveBeenCalledWith('me');
    expect(screen.queryByText('Recent')).toBeNull();
  });

  it('old links to the People tab still go there', async () => {
    mockParams = { invite: 'tok' };
    const view = await render(<SearchPage />);
    expect(mockRedirect).toHaveBeenLastCalledWith({ pathname: '/people', params: { invite: 'tok' } });
    mockParams = { section: 'friends' };
    await view.rerender(<SearchPage />);
    expect(mockRedirect).toHaveBeenLastCalledWith({ pathname: '/people', params: { section: 'friends' } });
  });

  it('the magnifier is on phones; the sidebar has its own link', async () => {
    const view = await render(<SearchButton />);
    await fireEvent.press(screen.getByRole('button', { name: 'Search' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/search');
    mockSidebar = 'icons';
    await view.rerender(<SearchButton />);
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });
});
