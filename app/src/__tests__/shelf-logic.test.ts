import { shelfAudienceLine } from '@/components/shelf-ui';
import {
  audienceOf,
  bylineLine,
  cardFrom,
  findOnShelf,
  coverUri,
  parseComposeShelf,
  pickFromEntry,
  postShelfBody,
  ALL_SHELF_KINDS,
  SHELF_FILTERS,
  SHELF_KINDS,
  shelfSections,
  shelfRows,
  offersSeeAll,
  SHELF_ROW_MAX,
  coverState,
  defaultState,
  stateChoices,
  stateFilters,
  statesFor,
  stateWords,
  type ShelfEntry,
} from '@/lib/shelf';

jest.mock('@/api/client', () => ({ api: {}, ok: jest.fn(), API_URL: 'http://api.test' }));

const entry = (title: string, kind: ShelfEntry['kind'], state: ShelfEntry['state'], extra: Partial<ShelfEntry> = {}): ShelfEntry => ({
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

describe('who sees an item', () => {
  const book = {
    circleDefs: [{ id: 1, name: 'Family' }],
    contacts: { a: { status: 'accepted' as const, displayName: 'A', handle: 'a', circles: [1] }, b: { status: 'accepted' as const, displayName: 'B', handle: 'b', circles: [] } },
  };
  it('reads an older server’s onlyMe, and says who it is in a line', () => {
    expect(audienceOf({ onlyMe: true })).toEqual({ kind: 'onlyMe' });
    expect(audienceOf({ onlyMe: false })).toEqual({ kind: 'everyone' });
    expect(audienceOf({ onlyMe: false, audience: { kind: 'circle', circle: 1 } })).toEqual({ kind: 'circle', circle: 1 });
    expect(shelfAudienceLine(book, { kind: 'everyone' })).toBe('All your connections · 2 people');
    expect(shelfAudienceLine(book, { kind: 'circle', circle: 1 })).toBe('Only people in Family · 1 person');
    expect(shelfAudienceLine(null, { kind: 'circle', circle: 1 })).toBe('Only people in this circle');
    expect(shelfAudienceLine(book, { kind: 'onlyMe' })).toBe('Only you. Kept from your connections.');
  });
});

describe('Shelf words', () => {
  it('says each state the way its kind does', () => {
    expect(stateWords('book', 'now')).toBe('Reading');
    expect(stateWords('book', 'finished')).toBe('Read');
    expect(stateWords('film', 'want')).toBe('Watchlist');
    expect(stateWords('series', 'finished')).toBe('Watched');
    expect(stateWords('album', 'now')).toBe('Listening');
    expect(stateWords('song', 'finished')).toBe('Listened to');
    expect(stateWords('game', 'finished')).toBe('Played');
    expect(stateWords('game', 'dropped')).toBe('Dropped');
    expect(stateChoices('book').map((c) => c.label)).toEqual(['Want to read', 'Reading', 'Read', 'Dropped']);
    expect(stateChoices('film').map((c) => c.label)).toEqual(['Watchlist', 'Watching', 'Watched', 'Dropped']);
    expect(stateChoices('series').map((c) => c.label)).toEqual(['Watchlist', 'Watching', 'Watched', 'Dropped']);
    expect(stateChoices('game').map((c) => c.label)).toEqual(['Backlog', 'Playing', 'Played', 'Dropped']);
    expect(stateChoices('album').map((c) => c.label)).toEqual(['Want to listen', 'Listening', 'Listened', 'Dropped']);
    expect(stateChoices('thing').map((c) => c.label)).toEqual(['Want', 'Have', 'Had']);
  });

  it('has songs just heard: one state, nothing to choose, and older song posts still read Listened to', () => {
    expect(statesFor('song')).toEqual(['finished']);
    expect(defaultState('song', 'now')).toBe('finished');
    expect(defaultState('book', 'now')).toBe('now');
    expect(defaultState('thing', 'dropped')).toBe('want');
    expect(stateWords('song', 'want')).toBe('Listened to');
    expect(stateFilters('song')).toEqual([]);
    expect(stateFilters('all')).toEqual([]);
    expect(stateFilters('book').map((f) => f.label)).toEqual(['All', 'Want to read', 'Reading', 'Read', 'Dropped']);
  });

  it('joins byline and year, leaving out what is missing', () => {
    expect(bylineLine({ byline: 'Andy Weir', year: 2021 })).toBe('Andy Weir · 2021');
    expect(bylineLine({ byline: null, year: 2026 })).toBe('2026');
    expect(bylineLine({})).toBe('');
  });
});

describe('Shelf sections', () => {
  const all = [
    entry('Dune', 'book', 'want'),
    entry('Elden Ring', 'game', 'now'),
    entry('Slow Horses', 'series', 'now'),
    entry('Abbey Road', 'album', 'finished'),
    entry('Arrival', 'film', 'finished'),
    entry('Something', 'song', 'want'),
  ];

  it('goes Now, Want to, Finished, keeping the server’s order and leaving out empty ones', () => {
    expect(shelfSections(all).map((s) => [s.title, s.entries.map((e) => e.title)])).toEqual([
      ['Now', ['Elden Ring', 'Slow Horses']],
      ['Want to', ['Dune', 'Something']],
      ['Finished', ['Abbey Road', 'Arrival']],
    ]);
  });

  it('filters by kind: All, Books, Films, TV, Games, Albums, Songs, Things, Bookmarks', () => {
    // Things are back (owner 2026-12-01: THINGS_ENABLED on).
    expect(SHELF_FILTERS.map((f) => f.label)).toEqual(['All', 'Books', 'Films', 'TV', 'Games', 'Albums', 'Songs', 'Things', 'Bookmarks']);
    expect(SHELF_KINDS.map((k) => k.label)).toEqual(['Book', 'Film', 'TV', 'Game', 'Album', 'Song', 'Thing', 'Bookmark']);
    expect(ALL_SHELF_KINDS.map((k) => k.label)).toEqual(['Book', 'Film', 'TV', 'Game', 'Album', 'Song', 'Thing', 'Bookmark']);
    expect(shelfSections(all, 'series').flatMap((s) => s.entries.map((e) => e.title))).toEqual(['Slow Horses']);
    expect(shelfSections(all, 'book').map((s) => s.title)).toEqual(['Want to read']);
    expect(shelfSections(all, 'song').flatMap((s) => s.entries.map((e) => e.title))).toEqual(['Something']);
    expect(shelfSections(all, 'album').flatMap((s) => s.entries.map((e) => e.title))).toEqual(['Abbey Road']);
  });

  // Owner 2026-12-03: All is a row per kind (a Thing is just had, not consumed, so it's never mixed in with media),
  // newest first, each with See all; no Now / Want to / Finished there.
  it('All: one row per kind, in the kinds’ order, newest first, a few covers each', () => {
    const many = Array.from({ length: SHELF_ROW_MAX + 3 }, (_, i) => entry(`Book ${i}`, 'book', 'now'));
    const rows = shelfRows([entry('Camera', 'thing', 'now'), ...all, ...many]);
    expect(rows.map((r) => [r.kind, r.title])).toEqual([
      ['book', 'Books'],
      ['film', 'Films'],
      ['series', 'TV'],
      ['game', 'Games'],
      ['album', 'Albums'],
      ['song', 'Songs'],
      ['thing', 'Things'],
    ]);
    const books = rows[0];
    expect(books.entries).toHaveLength(SHELF_ROW_MAX);
    expect(books.entries[0].title).toBe('Dune');
    expect(books.total).toBe(SHELF_ROW_MAX + 4);
    expect(shelfRows([])).toEqual([]);
    // See all only where there's more than fits across a phone (impeccable audit 2026-12-11).
    expect(offersSeeAll(books)).toBe(true);
    expect(offersSeeAll({ total: 3 })).toBe(false);
    expect(offersSeeAll({ total: 1 })).toBe(false);
  });

  it('says on a cover where it is, in its kind’s words; nothing for songs, which are just heard', () => {
    expect(coverState(entry('Arrival', 'film', 'finished'))).toBe('Watched');
    expect(coverState(entry('Dune', 'book', 'want'))).toBe('Want to read');
    expect(coverState(entry('Camera', 'thing', 'now'))).toBe('Have');
    expect(coverState(entry('Something', 'song', 'finished'))).toBeNull();
  });

  it('says each kind properly inside a sentence', () => {
    expect(ALL_SHELF_KINDS.map((k) => k.a)).toEqual(['a book', 'a film', 'a TV series', 'a game', 'an album', 'a song', 'a thing', 'a bookmark']);
  });

  it('never fails on a kind this app doesn’t know (a newer server)', () => {
    expect(stateWords('telescope' as never, 'now')).toBe('Now');
    expect(stateWords('telescope' as never, 'finished')).toBe('Done');
  });
});

describe('what’s already on my Shelf', () => {
  const mine = [
    entry('Project Hail Mary', 'book', 'now', { itemId: 'i1', source: 'openlibrary', sourceId: 'OL1W' }),
    entry('Our Kitchen Song', 'song', 'want', { itemId: 'i2' }),
  ];
  it('matches the same catalogue entry, or a typed title of the same kind, as the server does', () => {
    expect(findOnShelf(mine, 'book', { source: 'openlibrary', sourceId: 'OL1W', title: 'Anything' })?.itemId).toBe('i1');
    expect(findOnShelf(mine, 'book', { source: 'openlibrary', sourceId: 'OL2W', title: 'Project Hail Mary' })).toBeUndefined();
    expect(findOnShelf(mine, 'song', { title: '  our  kitchen song ' })?.itemId).toBe('i2');
    expect(findOnShelf(mine, 'album', { title: 'Our Kitchen Song' })).toBeUndefined();
    expect(findOnShelf(mine, 'book', { title: 'Project Hail Mary' })).toBeUndefined(); // typed vs catalogue: different items
  });
});

describe('Shelf and the server', () => {
  it('puts the API address in front of signed covers', () => {
    expect(coverUri('/v1/reading/image?u=abc&e=1&s=x', 'http://api.test/')).toBe('http://api.test/v1/reading/image?u=abc&e=1&s=x');
    expect(coverUri(null)).toBeNull();
    expect(cardFrom({ kind: 'book', state: 'now', title: 'Dune', cover: '/v1/reading/image?u=a' }, 'http://api.test')).toEqual({
      kind: 'book',
      state: 'now',
      title: 'Dune',
      byline: null,
      year: null,
      cover: 'http://api.test/v1/reading/image?u=a',
    });
  });

  it('posts about my item by its id, and about anything else by what was picked', () => {
    expect(postShelfBody({ kind: 'book', title: 'Dune', itemId: 'i1', byline: 'Frank Herbert' }, 'finished')).toEqual({ itemId: 'i1', state: 'finished' });
    expect(postShelfBody({ kind: 'book', title: 'Project Hail Mary', source: 'openlibrary', sourceId: 'OL1W', byline: 'Andy Weir', year: 2021 }, 'now'))
      .toEqual({ kind: 'book', state: 'now', title: 'Project Hail Mary', source: 'openlibrary', sourceId: 'OL1W', byline: 'Andy Weir', year: 2021 });
    expect(postShelfBody({ kind: 'game', title: 'Typed', byline: null, year: null }, 'want')).toEqual({ kind: 'game', state: 'want', title: 'Typed' });
    // With my own photo, once uploaded.
    expect(postShelfBody({ kind: 'game', title: 'Typed' }, 'want', 'k'.repeat(64))).toEqual({ kind: 'game', state: 'want', title: 'Typed', photoKey: 'k'.repeat(64) });
    expect(postShelfBody({ kind: 'book', title: 'Dune', itemId: 'i1' }, 'now', 'k'.repeat(64))).toEqual({ itemId: 'i1', state: 'now', photoKey: 'k'.repeat(64) });
    expect(pickFromEntry(entry('Dune', 'book', 'want', { itemId: 'i1', byline: 'Frank Herbert' }))).toEqual({
      kind: 'book',
      title: 'Dune',
      itemId: 'i1',
      byline: 'Frank Herbert',
      year: null,
      cover: null,
      coverCredit: null,
    });
  });

  it('heads Things the way they’re said, and keeps a photo’s credit with it', () => {
    const things = [entry('Leica M6', 'thing', 'now'), entry('Old bike', 'thing', 'finished'), entry('Rimowa case', 'thing', 'want')];
    expect(shelfSections(things, 'thing').map((s) => s.title)).toEqual(['Have', 'Want', 'Had']);
    expect(shelfSections(things, 'all').map((s) => s.title)).toEqual(['Now', 'Want to', 'Finished']);
  });

  it('shows one state of a kind when picked, Dropped last', () => {
    const books = [entry('Dune', 'book', 'dropped'), entry('Emma', 'book', 'now'), entry('Ulysses', 'book', 'want'), entry('Arrival', 'film', 'dropped')];
    expect(shelfSections(books, 'book').map((s) => s.title)).toEqual(['Reading', 'Want to read', 'Dropped']);
    expect(shelfSections(books, 'book', 'dropped').flatMap((s) => s.entries.map((e) => e.title))).toEqual(['Dune']);
    expect(shelfSections(books, 'all').map((s) => s.title)).toEqual(['Now', 'Want to', 'Dropped']);
    expect(cardFrom({ kind: 'thing', state: 'now', title: 'Leica M6', cover: null, coverCredit: 'Photo: Jane Doe, CC BY 4.0 (Wikimedia Commons)' }, 'http://api.test'))
      .toMatchObject({ coverCredit: 'Photo: Jane Doe, CC BY 4.0 (Wikimedia Commons)' });
  });

  it('reads what the Shelf page hands the composer, ignoring anything malformed', () => {
    const handed = { pick: { kind: 'book', title: 'Dune', itemId: 'i1' }, state: 'now' };
    expect(parseComposeShelf(JSON.stringify(handed))).toEqual(handed);
    expect(parseComposeShelf(undefined)).toBeNull();
    expect(parseComposeShelf('{not json')).toBeNull();
    expect(parseComposeShelf(JSON.stringify({ pick: { kind: 'podcast', title: 'x' }, state: 'now' }))).toBeNull();
    expect(parseComposeShelf(JSON.stringify({ pick: { kind: 'book', title: 'x' }, state: 'later' }))).toBeNull();
  });
});
