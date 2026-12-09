import {
  bookmarkAddress,
  cleanTag,
  coverState,
  findOnShelf,
  hasTag,
  MAX_TAGS,
  parseComposeShelf,
  pinnedFirst,
  POSTABLE_KINDS,
  SHELF_FILTERS,
  shelfRows,
  shelfSections,
  shelfTags,
  stateChoices,
  stateWords,
  withTag,
  type ShelfEntry,
} from '@/lib/shelf';

jest.mock('@/api/client', () => ({ api: {}, ok: jest.fn(), API_URL: 'http://api.test' }));

const bookmark = (title: string, url: string, tags: string[] = []): ShelfEntry => ({
  kind: 'bookmark',
  state: 'finished',
  title,
  byline: null,
  year: null,
  cover: null,
  postId: null,
  updatedAtMs: 0,
  itemId: title,
  url,
  description: null,
  tags,
});

// Owner 2026-12-09: links to remember on the Shelf, with their page's preview, tagged into lists ("UI/UX").
describe('bookmarks', () => {
  it('take a typed or pasted link, adding https:// when it has no scheme', () => {
    expect(bookmarkAddress('https://tweakcn.com/')).toBe('https://tweakcn.com/');
    expect(bookmarkAddress('  tweakcn.com ')).toBe('https://tweakcn.com/');
    expect(bookmarkAddress('http://example.org/a?b=1')).toBe('http://example.org/a?b=1');
  });

  it('refuse what isn’t a web link', () => {
    expect(bookmarkAddress('')).toBeNull();
    expect(bookmarkAddress('hello there')).toBeNull();
    expect(bookmarkAddress('localhost')).toBeNull();
    expect(bookmarkAddress('ftp://example.org/file')).toBeNull();
    expect(bookmarkAddress('javascript:alert(1)')).toBeNull();
  });

  it('are just saved: one state, and no state on the tile', () => {
    expect(stateWords('bookmark', 'finished')).toBe('Saved');
    expect(stateChoices('bookmark')).toHaveLength(1);
    expect(coverState({ kind: 'bookmark', state: 'finished' })).toBeNull();
  });

  it('have their own tab on the Shelf but are never what a post is about', () => {
    expect(SHELF_FILTERS.map((f) => f.label)).toContain('Bookmarks');
    expect(POSTABLE_KINDS.map((k) => k.kind)).not.toContain('bookmark');
    const pick = { kind: 'bookmark', title: 'tweakcn', url: 'https://tweakcn.com/' };
    expect(parseComposeShelf(JSON.stringify({ pick, state: 'finished' }))).toBeNull();
  });

  it('are found on my Shelf by their link, so saving one again changes it', () => {
    const mine = [bookmark('tweakcn', 'https://tweakcn.com/'), bookmark('Other', 'https://other.example/')];
    expect(findOnShelf(mine, 'bookmark', { title: 'Anything', url: 'https://tweakcn.com/' })?.title).toBe('tweakcn');
    expect(findOnShelf(mine, 'bookmark', { title: 'tweakcn', url: 'https://new.example/' })).toBeUndefined();
  });

  it('tags are tidied as the server keeps them, each once whatever its case', () => {
    expect(cleanTag('  #UI/UX  ')).toBe('UI/UX');
    expect(cleanTag('Type   faces')).toBe('Type faces');
    expect(cleanTag(' # ')).toBeNull();
    expect(withTag(['UI/UX'], 'ui/ux')).toEqual(['UI/UX']);
    expect(withTag(['UI/UX'], '#Fonts')).toEqual(['UI/UX', 'Fonts']);
    const full = Array.from({ length: MAX_TAGS }, (_, i) => `t${i}`);
    expect(withTag(full, 'one more')).toBe(full);
  });

  it('my tags make lists: every tag once, A to Z, and a tag picks its bookmarks', () => {
    const mine = [bookmark('tweakcn', 'https://tweakcn.com/', ['UI/UX', 'colours']), bookmark('Fonts', 'https://fonts.example/', ['ui/ux', 'Type'])];
    expect(shelfTags(mine)).toEqual(['colours', 'Type', 'UI/UX']);
    expect(hasTag(mine[1], 'UI/UX')).toBe(true);
    const sections = shelfSections(mine, 'bookmark', 'all', 'Type');
    expect(sections.map((s) => s.title)).toEqual(['Saved']);
    expect(sections[0].entries.map((e) => e.title)).toEqual(['Fonts']);
    expect(shelfSections(mine, 'bookmark', 'all', null)[0].entries).toHaveLength(2);
  });
});

// Owner 2026-12-09: my pinned bookmarks stay at the top, the newest pin first; the rest keep their order.
describe('pinned bookmarks', () => {
  const a = bookmark('A', 'https://a.example/', ['UI/UX']);
  const b = { ...bookmark('B', 'https://b.example/', ['UI/UX']), pinnedAtMs: 100 };
  const c = bookmark('C', 'https://c.example/');
  const d = { ...bookmark('D', 'https://d.example/'), pinnedAtMs: 200 };

  it('go first, the newest pin first', () => {
    expect(pinnedFirst([a, b, c, d]).map((e) => e.title)).toEqual(['D', 'B', 'A', 'C']);
    expect(pinnedFirst([a, c])).toEqual([a, c]);
  });

  it('go first under Bookmarks, in a tag and in the row under All', () => {
    expect(shelfSections([a, b, c, d], 'bookmark')[0].entries.map((e) => e.title)).toEqual(['D', 'B', 'A', 'C']);
    expect(shelfSections([a, b, c, d], 'bookmark', 'all', 'ui/ux')[0].entries.map((e) => e.title)).toEqual(['B', 'A']);
    expect(shelfRows([a, b, c, d])[0].entries.map((e) => e.title)).toEqual(['D', 'B', 'A', 'C']);
  });
});
