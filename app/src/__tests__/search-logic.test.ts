import {
  addPage, countLabel, filterChips, highlight, hitHref, hitRow, keepSearches, forgetSearches, MAX_RECENT, recentSearches, search, searchable, withRecent,
  type SearchHit,
} from '@/lib/search';

const mockPost = jest.fn(async (..._a: unknown[]) => ({ sections: [] }));
jest.mock('@/api/client', () => ({ api: { POST: (...a: unknown[]) => mockPost(...a) }, ok: (r: unknown) => r }));
const mockStore = new Map<string, string>();
jest.mock('@/lib/storage', () => ({
  getItem: async (k: string) => mockStore.get(k) ?? null,
  setItem: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItem: async (k: string) => void mockStore.delete(k),
}));

const hit = (h: Partial<SearchHit> & Pick<SearchHit, 'type'>): SearchHit => ({ id: 'x1', ...h });
const ana = { userId: 'ana', name: 'Ana', username: 'ana', avatarUrl: null };

describe('search', () => {
  it('sends the words in the body, never in the address', async () => {
    await search('river walk', 'posts', 'replies', 't:1:00');
    expect(mockPost).toHaveBeenCalledWith('/v1/search', { body: { q: 'river walk', tab: 'posts', filter: 'replies', cursor: 't:1:00' } });
    await search('river', null);
    expect(mockPost).toHaveBeenLastCalledWith('/v1/search', { body: { q: 'river' } });
  });

  it('waits for two characters, and sends at most eight words', () => {
    expect(searchable(' a ')).toBeNull();
    expect(searchable('  ab  c ')).toBe('ab c');
    expect(searchable('海边')).toBe('海边');
    expect(searchable('1 2 3 4 5 6 7 8 9 10')).toBe('1 2 3 4 5 6 7 8');
  });

  it('opens each thing on its own page', () => {
    const href = (h: Partial<SearchHit> & Pick<SearchHit, 'type'>) => hitHref(hit(h));
    expect(href({ type: 'post' })).toEqual({ pathname: '/post/[id]', params: { id: 'x1' } });
    expect(href({ type: 'reply', parentId: 'p' })).toEqual({ pathname: '/post/[id]', params: { id: 'p', reply: 'x1' } });
    expect(href({ type: 'person' })).toEqual({ pathname: '/friend/[id]', params: { id: 'x1' } });
    expect(href({ type: 'circle', id: '2' })).toEqual({ pathname: '/circle/[n]', params: { n: '2' } });
    expect(href({ type: 'chat' })).toEqual({ pathname: '/chat/[id]', params: { id: 'x1' } });
    expect(href({ type: 'message', parentId: 'c', seq: 41 })).toEqual({ pathname: '/chat/[id]', params: { id: 'c', message: '41' } });
    expect(href({ type: 'shelf' })).toEqual({ pathname: '/shelf', params: { item: 'x1' } });
    expect(href({ type: 'contact' })).toEqual({ pathname: '/rolodex/[id]', params: { id: 'x1' } });
    expect(href({ type: 'list' })).toEqual({ pathname: '/todos', params: { list: 'x1' } });
    expect(href({ type: 'todo' })).toEqual({ pathname: '/todos/[id]', params: { id: 'x1' } });
    expect(href({ type: 'source' })).toEqual({ pathname: '/feeds', params: { source: 'x1' } });
    expect(href({ type: 'article' })).toEqual({ pathname: '/feeds/[id]', params: { id: 'x1' } });
  });

  it('says what each result is', () => {
    const now = Date.parse('2026-12-31T12:00:00Z');
    const at = '2026-12-31T10:00:00Z';
    expect(hitRow(hit({ type: 'reply', person: ana, text: 'hi', at }), 'me', now)).toEqual({ title: 'Ana', line: 'Reply · 2h', text: 'hi' });
    expect(hitRow(hit({ type: 'post', person: ana, text: 'hi', at }), 'ana', now).title).toBe('You');
    expect(hitRow(hit({ type: 'message', detail: 'Picnic', person: ana, text: 'hi', at }), 'me', now)).toEqual({ title: 'Picnic', line: 'Ana · 2h', text: 'hi' });
    expect(hitRow(hit({ type: 'message', detail: 'Ana', person: ana, text: 'hi', at }), 'me', now)).toEqual({ title: 'Ana', line: '2h', text: 'hi' });
    expect(hitRow(hit({ type: 'shelf', kind: 'book', title: 'Dune', detail: 'Frank Herbert' }), 'me').line).toBe('Book · Frank Herbert');
    expect(hitRow(hit({ type: 'todo', title: 'Bread', detail: 'General', done: true }), 'me').line).toBe('General · Completed');
  });

  it('marks the words whatever their capitals and accents', () => {
    const marked = (t: string, q: string) => highlight(t, q).filter((p) => p.match).map((p) => p.text);
    expect(marked('Lunch at the Café Zürich', 'cafe ZURICH')).toEqual(['Café', 'Zürich']);
    expect(marked('party 🎉 time', '🎉')).toEqual(['🎉']);
    expect(marked('İstanbul and ISTANBUL', 'istanbul')).toHaveLength(2);
    expect(highlight('nothing', 'zebra')).toEqual([{ text: 'nothing', match: false }]);
    expect(highlight('a.b', '.').map((p) => p.text).join('')).toBe('a.b');
  });

  it('offers chips only when there’s a choice', () => {
    expect(filterChips(['posts'])).toEqual([]);
    expect(filterChips(null)).toEqual([]);
    expect(filterChips(['film', 'book', 'somethingnew']).map((c) => c.label)).toEqual(['Books', 'Films']);
  });

  it('counts results', () => {
    expect(countLabel({ count: 0, countMore: false })).toBeNull();
    expect(countLabel({ count: 1, countMore: false })).toBe('1 result');
    expect(countLabel({ count: 47, countMore: false })).toBe('47 results');
    expect(countLabel({ count: 100, countMore: true })).toBe('100+ results');
  });

  it('adds a page without repeats', () => {
    const a = hit({ type: 'post', id: '1' });
    const reply = hit({ type: 'reply', id: '1' });
    expect(addPage([a], [a, reply])).toEqual([a, reply]);
  });

  it('keeps ten recent searches per account on this device, and forgets them', async () => {
    expect(withRecent(['b', 'A'], 'a')).toEqual(['a', 'b']);
    expect(withRecent(Array.from({ length: 12 }, (_, i) => `q${i}`), 'new')).toHaveLength(MAX_RECENT);
    expect(withRecent(Array.from({ length: 9 }, (_, i) => `${i}`.repeat(100)), 'new').join('').length).toBeLessThanOrEqual(600);
    await keepSearches('me', ['dune']);
    expect(await recentSearches('me')).toEqual(['dune']);
    expect(await recentSearches('other')).toEqual([]);
    await forgetSearches('me');
    expect(await recentSearches('me')).toEqual([]);
  });
});
