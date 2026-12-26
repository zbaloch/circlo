/**
 * Shelf (PLAN.md "Shelf", owner decisions 2026-11-30 and 12-01): the books, films, TV series, games, albums and songs
 * I want to get to, am into now, or have finished. My connections see my Shelf, except what I mark Only me; a post
 * about an item goes to its own audience. Catalogue search runs on the server, so the catalogues never see who
 * searches; covers come through Circlo's signed image links.
 */
import { getLocales } from 'expo-localization';

import { api, API_URL, ok } from '@/api/client';
import type { components } from '@/api/schema';
import type { IconName } from '@/components/ui/icon';
import { THINGS_ENABLED } from '@/lib/features';

import type { StoredAccount } from './keystore';
import { uploadAvatar, type PickedMedia } from './media';
import { imageUri } from './reading';

export type ShelfKind = components['schemas']['ShelfKind'];
export type ShelfState = components['schemas']['ShelfState'];
export type ShelfSource = components['schemas']['ShelfSource'];
/**
 * Who sees an item on my Shelf (owner 2026-12-01): everyone (my connections), the people in one of my circles (as it is
 * now), or only me. Mine only: never sent about anyone else's.
 */
export type ShelfAudience = components['schemas']['ShelfAudience'];
export const SHELF_EVERYONE: ShelfAudience = { kind: 'everyone' };

/** What a post is about, or an entry's look: `cover` is a full address (or null for the kind's tile). */
/** `coverCredit`: the photo's credit where its licence asks for one (Wikimedia Commons, for things); show it beside it. */
export type ShelfCard = {
  kind: ShelfKind;
  state: ShelfState;
  title: string;
  byline: string | null;
  year: number | null;
  cover: string | null;
  coverCredit?: string | null;
};

/**
 * An entry on someone's Shelf. `itemId` and `onlyMe` (kept from my connections) only on my own; `postId` is the newest
 * post about it I may see.
 */
export type ShelfEntry = ShelfCard & {
  itemId?: string;
  onlyMe?: boolean;
  /** Mine only: who sees it. */
  audience?: ShelfAudience;
  /** Mine only: the cover is my own photo (so I can change or remove it). */
  ownPhoto?: boolean;
  /** Mine only: the catalogue entry it came from (none when typed), to tell what's already on my Shelf. */
  source?: ShelfSource;
  sourceId?: string;
  postId: string | null;
  updatedAtMs: number;
  /** A bookmark's link (opened on a tap, never shown) and its page's line about itself. */
  url?: string;
  description?: string | null;
  /** Mine only: a bookmark's tags, in my order. */
  tags?: string[];
  /** Mine only: when I pinned this bookmark to the top of my bookmarks (none: not pinned). */
  pinnedAtMs?: number;
};

/** A catalogue search result. */
export type ShelfResult = {
  source: ShelfSource;
  sourceId: string;
  title: string;
  byline: string | null;
  year: number | null;
  cover: string | null;
  coverCredit?: string | null;
};

/** Something picked to add or post about: one of my items, a catalogue entry, or a typed title. */
export type ShelfPick = {
  kind: ShelfKind;
  title: string;
  itemId?: string;
  source?: ShelfSource;
  sourceId?: string;
  byline?: string | null;
  year?: number | null;
  cover?: string | null;
  coverCredit?: string | null;
  /** My own photo picked for it (something without a cover), uploaded when it's added or posted. */
  photo?: PickedMedia | null;
  /** A bookmark's link and its page's line about itself (from its preview). */
  url?: string;
  description?: string | null;
};

/**
 * The kinds, in the owner's order (2026-11-30): `label` on the picker's chips and rows, `filter` on the Shelf's chips,
 * `a` and `plural` inside sentences ("Search for an album", "Search isn't available for TV series yet").
 */
export const ALL_SHELF_KINDS: { kind: ShelfKind; label: string; filter: string; a: string; plural: string; icon: IconName; byline: string }[] = [
  { kind: 'book', label: 'Book', filter: 'Books', a: 'a book', plural: 'books', icon: 'book-outline', byline: 'Author' },
  { kind: 'film', label: 'Film', filter: 'Films', a: 'a film', plural: 'films', icon: 'film-outline', byline: 'Director' },
  { kind: 'series', label: 'TV', filter: 'TV', a: 'a TV series', plural: 'TV series', icon: 'tv-outline', byline: 'Network or creator' },
  { kind: 'game', label: 'Game', filter: 'Games', a: 'a game', plural: 'games', icon: 'game-controller-outline', byline: 'Studio' },
  { kind: 'album', label: 'Album', filter: 'Albums', a: 'an album', plural: 'albums', icon: 'disc-outline', byline: 'Artist' },
  { kind: 'song', label: 'Song', filter: 'Songs', a: 'a song', plural: 'songs', icon: 'musical-notes-outline', byline: 'Artist' },
  // Things (owner 2026-12-01): a car, a camera, a bag… found on Wikidata (photos from Wikimedia Commons) or typed.
  { kind: 'thing', label: 'Thing', filter: 'Things', a: 'a thing', plural: 'things', icon: 'cube-outline', byline: 'What it is' },
  // Bookmarks (owner 2026-12-09): links to remember, saved with their page's preview, tagged into lists.
  { kind: 'bookmark', label: 'Bookmark', filter: 'Bookmarks', a: 'a bookmark', plural: 'bookmarks', icon: 'bookmark-outline', byline: 'Site' },
];

/** The kinds people can pick and filter by: Thing only while THINGS_ENABLED (lib/features). */
export const SHELF_KINDS = ALL_SHELF_KINDS.filter((k) => THINGS_ENABLED || k.kind !== 'thing');

/** The kinds a post can be about: not bookmarks (they're links to remember, not something to post about). */
export const POSTABLE_KINDS = SHELF_KINDS.filter((k) => k.kind !== 'bookmark');

/** A kind's words and icon; one this app doesn't know shows as a book rather than failing. */
export function kindInfo(kind: ShelfKind) {
  return ALL_SHELF_KINDS.find((k) => k.kind === kind) ?? ALL_SHELF_KINDS[0];
}

/**
 * Each kind's states, in the owner's words (2026-12-01): a kind has only the states named here. Songs are just heard
 * (finished); things have no Dropped (Had covers sold, given away, thrown out or stopped working).
 */
const WORDS: Record<ShelfKind, Partial<Record<ShelfState, string>>> = {
  book: { want: 'Want to read', now: 'Reading', finished: 'Read', dropped: 'Dropped' },
  film: { want: 'Watchlist', now: 'Watching', finished: 'Watched', dropped: 'Dropped' },
  series: { want: 'Watchlist', now: 'Watching', finished: 'Watched', dropped: 'Dropped' },
  game: { want: 'Backlog', now: 'Playing', finished: 'Played', dropped: 'Dropped' },
  album: { want: 'Want to listen', now: 'Listening', finished: 'Listened', dropped: 'Dropped' },
  song: { finished: 'Listened to' },
  thing: { want: 'Want', now: 'Have', finished: 'Had' },
  bookmark: { finished: 'Saved' },
};

/** Every state, in the order they're offered: want, now, finished, dropped. */
export const SHELF_STATES: ShelfState[] = ['want', 'now', 'finished', 'dropped'];

/** The states a kind has, in order (one for songs). Pure. */
export function statesFor(kind: ShelfKind): ShelfState[] {
  const words = WORDS[kind] ?? WORDS.book;
  return SHELF_STATES.filter((s) => words[s]);
}

/** `preferred` if the kind has it, else its first state (a song is always heard). Pure. */
export function defaultState(kind: ShelfKind, preferred: ShelfState): ShelfState {
  const states = statesFor(kind);
  return states.includes(preferred) ? preferred : states[0];
}

/** "Reading", "Watchlist", "Played": a state, said the way the kind says it. Pure. */
export function stateWords(kind: ShelfKind, state: ShelfState): string {
  // A song posted about before songs were just heard still reads "Listened to".
  if (kind === 'song') return WORDS.song.finished ?? '';
  // A kind or state this app doesn't know (a newer server) gets plain words instead of crashing the app.
  return WORDS[kind]?.[state] ?? ({ want: 'Want', now: 'Now', finished: 'Done', dropped: 'Dropped' } as Record<string, string>)[state] ?? '';
}

/** A kind's states as chip choices (just one for songs, so there's nothing to choose). Pure. */
export function stateChoices(kind: ShelfKind): { value: ShelfState; label: string }[] {
  return statesFor(kind).map((s) => ({ value: s, label: stateWords(kind, s) }));
}

/** "Andy Weir · 2021". Pure. */
export function bylineLine(c: { byline?: string | null; year?: number | null }): string {
  return [c.byline, c.year ? String(c.year) : null].filter(Boolean).join(' · ');
}

/** All, or one kind. */
export type ShelfFilter = 'all' | ShelfKind;

/** The Shelf's chips: All, Books, Films, TV, Games, Albums, Songs. */
export const SHELF_FILTERS: { value: ShelfFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...SHELF_KINDS.map((k) => ({ value: k.kind, label: k.filter })),
];

function inFilter(kind: ShelfKind, filter: ShelfFilter): boolean {
  return filter === 'all' || kind === filter;
}

/** All of a kind's states, or one. */
export type ShelfStateFilter = 'all' | ShelfState;

/**
 * The second row of chips once a kind is picked (owner 2026-12-01): All, Want to read, Reading, Read, Dropped. None
 * for All, or for a kind with one state (songs). Pure.
 */
/** How many entries a chip stands for (owner 2026-12-10): of a kind (or all), in a state (or all), with a tag (or any). Pure. */
export function shelfCount(entries: ShelfEntry[], filter: ShelfFilter, state: ShelfStateFilter = 'all', tag: string | null = null): number {
  return entries.filter((e) => inFilter(e.kind, filter) && (state === 'all' || e.state === state) && (!tag || hasTag(e, tag))).length;
}

/** A chip's label with its count: "Watchlist (10)". Pure. */
export function withCount(label: string, n: number): string {
  return `${label} (${n})`;
}

export function stateFilters(filter: ShelfFilter): { value: ShelfStateFilter; label: string }[] {
  if (filter === 'all') return [];
  const choices = stateChoices(filter);
  return choices.length > 1 ? [{ value: 'all', label: 'All' }, ...choices] : [];
}

export type ShelfSection = { state: ShelfState; title: string; entries: ShelfEntry[] };

const SECTION_ORDER: { state: ShelfState; title: string }[] = [
  { state: 'now', title: 'Now' },
  { state: 'want', title: 'Want to' },
  { state: 'finished', title: 'Finished' },
  { state: 'dropped', title: 'Dropped' },
];

/**
 * Now, Want to, Finished, Dropped (in a kind's own words once one is picked: Reading, Want to read, Read, Dropped;
 * empty ones left out), each keeping the server's order (newest change first); only `state` when one is picked. Pure.
 */
export function shelfSections(entries: ShelfEntry[], filter: ShelfFilter = 'all', state: ShelfStateFilter = 'all', tag: string | null = null): ShelfSection[] {
  const shown = pinnedFirst(entries.filter((e) => inFilter(e.kind, filter) && (state === 'all' || e.state === state) && (!tag || hasTag(e, tag))));
  return SECTION_ORDER.map((s) => ({ ...s, title: filter === 'all' ? s.title : stateWords(filter, s.state), entries: shown.filter((e) => e.state === s.state) }))
    .filter((s) => s.entries.length > 0);
}

/** My pinned bookmarks first, the newest pin first (owner 2026-12-09), then the rest in the order given. Pure. */
export function pinnedFirst(entries: ShelfEntry[]): ShelfEntry[] {
  const pinned = entries.filter((e) => e.pinnedAtMs).sort((a, b) => (b.pinnedAtMs ?? 0) - (a.pinnedAtMs ?? 0));
  return pinned.length ? [...pinned, ...entries.filter((e) => !e.pinnedAtMs)] : entries;
}

/** How many covers a row under All shows before See all. */
export const SHELF_ROW_MAX = 10;

export type ShelfRow = { kind: ShelfKind; title: string; entries: ShelfEntry[]; total: number };

/**
 * All, as a row per kind (owner 2026-12-03): Books, Films, TV, Games, Albums, Songs, then Things (a thing is just had,
 * not read or watched, so it never mixes in with the rest), each newest first with up to SHELF_ROW_MAX covers and See
 * all for the rest; kinds I have nothing of are left out. Pure.
 */
export function shelfRows(entries: ShelfEntry[]): ShelfRow[] {
  return ALL_SHELF_KINDS.map((k) => {
    const of = pinnedFirst(entries.filter((e) => e.kind === k.kind));
    return { kind: k.kind, title: k.filter, entries: of.slice(0, SHELF_ROW_MAX), total: of.length };
  }).filter((r) => r.total > 0);
}

/**
 * Whether a row of the Shelf offers See all: only when it has more than fit across a phone (impeccable audit
 * 2026-12-11: See all over one item led to the same one item). Pure.
 */
export function offersSeeAll(row: Pick<ShelfRow, 'total'>): boolean {
  return row.total > SHELF_ROW_SEE_ALL;
}

/** How many covers a row shows across a phone before See all is worth it. */
export const SHELF_ROW_SEE_ALL = 3;

/** Where an item is, on its cover ("Watched", "Want to read", "Have"); null for songs, which are just heard. Pure. */
export function coverState(e: Pick<ShelfCard, 'kind' | 'state'>): string | null {
  return statesFor(e.kind).length > 1 ? stateWords(e.kind, e.state) : null;
}

/** A signed cover path as a full address on this API (null stays null). Pure. */
export function coverUri(cover: string | null | undefined, apiUrl = API_URL): string | null {
  return cover ? imageUri(cover, apiUrl) : null;
}

type CardRow = components['schemas']['ShelfCard'];
type EntryRow = components['schemas']['MyShelfItem'];

/** The app's form of a post's card. Pure. */
export function cardFrom(row: CardRow, apiUrl = API_URL): ShelfCard {
  return {
    kind: row.kind,
    state: row.state,
    title: row.title,
    byline: row.byline ?? null,
    year: row.year ?? null,
    cover: coverUri(row.cover, apiUrl),
    ...(row.coverCredit ? { coverCredit: row.coverCredit } : {}),
  };
}

function entryFrom(row: EntryRow): ShelfEntry {
  return {
    ...cardFrom(row),
    itemId: row.itemId,
    onlyMe: row.onlyMe,
    audience: row.audience,
    ownPhoto: row.ownPhoto,
    source: (row.source as ShelfSource | null | undefined) ?? undefined,
    sourceId: row.sourceId ?? undefined,
    postId: row.postId ?? null,
    updatedAtMs: Date.parse(row.updatedAt),
    ...(row.url ? { url: row.url, description: row.description ?? null, tags: row.tags ?? [] } : {}),
    ...(row.pinnedAt ? { pinnedAtMs: Date.parse(row.pinnedAt) } : {}),
  };
}

/**
 * What a post sends about its item: my item by id, or the picked entry (the server adds it to my Shelf), with my own
 * photo once it's uploaded (`photoKey`). Pure.
 */
export function postShelfBody(pick: ShelfPick, state: ShelfState, photoKey?: string): components['schemas']['PostShelf'] {
  const photo = photoKey ? { photoKey } : {};
  if (pick.itemId) return { itemId: pick.itemId, state, ...photo };
  return { ...newItemBody(pick, state), ...photo };
}

/** The look of something picked: its cover, or my own photo picked for it (shown from the phone before it's uploaded). */
export function pickCard(pick: ShelfPick, state: ShelfState): ShelfCard {
  return {
    kind: pick.kind,
    state,
    title: pick.title,
    byline: pick.byline ?? null,
    year: pick.year ?? null,
    cover: pick.photo?.uri ?? pick.cover ?? null,
    coverCredit: pick.photo ? null : (pick.coverCredit ?? null),
  };
}

function newItemBody(pick: ShelfPick, state: ShelfState): components['schemas']['NewShelfItem'] {
  return {
    kind: pick.kind,
    state,
    title: pick.title,
    ...(pick.source ? { source: pick.source, sourceId: pick.sourceId } : {}),
    ...(pick.byline ? { byline: pick.byline } : {}),
    ...(pick.year ? { year: pick.year } : {}),
    ...(pick.url ? { url: pick.url } : {}),
  };
}

/**
 * What's already on my Shelf for a search result or a typed title: the same catalogue entry, or a typed one of the same
 * kind and title (as the server matches them, so adding it again would only move it). Pure.
 */
export function findOnShelf(
  mine: ShelfEntry[],
  kind: ShelfKind,
  wanted: { source?: ShelfSource | null; sourceId?: string | null; title: string; url?: string },
): ShelfEntry | undefined {
  if (wanted.url) return mine.find((e) => e.url === wanted.url);
  if (wanted.source && wanted.sourceId) return mine.find((e) => e.source === wanted.source && e.sourceId === wanted.sourceId);
  const title = wanted.title.trim().replace(/\s+/g, ' ').toLowerCase();
  return mine.find((e) => !e.source && e.kind === kind && e.title.toLowerCase() === title);
}

/** A pick from an entry on my Shelf (to post about it). Pure. */
export function pickFromEntry(e: ShelfEntry): ShelfPick {
  return { kind: e.kind, title: e.title, itemId: e.itemId, byline: e.byline, year: e.year, cover: e.cover, coverCredit: e.coverCredit ?? null };
}

/** What the Shelf page hands the composer ("Post about it"): an item and its state, as JSON in the `shelf` param. */
export type ComposeShelf = { pick: ShelfPick; state: ShelfState };

/** Reads the composer's `shelf` param; anything malformed is ignored. Pure. */
export function parseComposeShelf(param: string | undefined): ComposeShelf | null {
  if (!param) return null;
  try {
    const v = JSON.parse(param) as ComposeShelf;
    const kinds = POSTABLE_KINDS.map((k) => k.kind);
    return v?.pick && typeof v.pick.title === 'string' && kinds.includes(v.pick.kind) && SHELF_STATES.includes(v.state) ? v : null;
  } catch {
    return null;
  }
}

// ---------- the server ----------

export async function searchShelf(kind: ShelfKind, q: string): Promise<{ searchable: boolean; results: ShelfResult[] }> {
  const r = ok(await api.GET('/v1/shelf/search', { params: { query: { kind, q } } }));
  return {
    searchable: r.searchable,
    results: r.results.map((x) => ({ ...x, byline: x.byline ?? null, year: x.year ?? null, cover: coverUri(x.cover), coverCredit: x.coverCredit ?? null })),
  };
}

/** Someone's Shelf as I may see it (all of mine). */
export async function fetchShelf(_account: StoredAccount, userId: string): Promise<ShelfEntry[]> {
  return ok(await api.GET('/v1/users/{userId}/shelf', { params: { path: { userId } } })).items.map(entryFrom);
}

/** Who sees my entry (an older server's answer has only `onlyMe`). Pure. */
export function audienceOf(e: Pick<ShelfEntry, 'audience' | 'onlyMe'>): ShelfAudience {
  return e.audience ?? (e.onlyMe ? { kind: 'onlyMe' } : SHELF_EVERYONE);
}

/** Adds to my Shelf (seen by `audience`: my connections unless I choose), or moves the item already there. */
export async function addToShelf(pick: ShelfPick, state: ShelfState, audience: ShelfAudience = SHELF_EVERYONE, tags?: string[]): Promise<ShelfEntry> {
  const photo = pick.photo ? { photoKey: await uploadAvatar(pick.photo) } : {};
  return entryFrom(ok(await api.POST('/v1/shelf', { body: { ...newItemBody(pick, state), audience, ...photo, ...(tags ? { tags } : {}) } })));
}

/** All of a bookmark's tags, replacing the ones it had. */
export async function setShelfItemTags(itemId: string, tags: string[]): Promise<ShelfEntry> {
  return entryFrom(ok(await api.PATCH('/v1/shelf/{itemId}', { params: { path: { itemId } }, body: { tags } })));
}

/** Pins a bookmark to the top of my bookmarks, or unpins it. */
export async function pinShelfItem(itemId: string, pinned: boolean): Promise<ShelfEntry> {
  return entryFrom(ok(await api.PATCH('/v1/shelf/{itemId}', { params: { path: { itemId } }, body: { pinned } })));
}

/** Gives my item (one without a catalogue cover) my own photo, or takes it off (`null`). */
export async function setShelfItemPhoto(itemId: string, photo: PickedMedia | null): Promise<ShelfEntry> {
  const body = photo ? { photoKey: await uploadAvatar(photo) } : { removePhoto: true };
  return entryFrom(ok(await api.PATCH('/v1/shelf/{itemId}', { params: { path: { itemId } }, body })));
}

/** Adds something from a connection's Shelf to mine, as it is (its cover too), in `state`. */
export async function copyToShelf(theirs: ShelfEntry, state: ShelfState, audience: ShelfAudience = SHELF_EVERYONE): Promise<ShelfEntry> {
  if (!theirs.itemId) throw new Error('no item');
  return entryFrom(ok(await api.POST('/v1/shelf', { body: { kind: theirs.kind, state, copyOf: theirs.itemId, audience } })));
}

/** Changes who sees my item: my connections, one of my circles, or only me. */
export async function setShelfItemAudience(itemId: string, audience: ShelfAudience): Promise<ShelfEntry> {
  return entryFrom(ok(await api.PATCH('/v1/shelf/{itemId}', { params: { path: { itemId } }, body: { audience } })));
}

export async function moveShelfItem(itemId: string, state: ShelfState): Promise<ShelfEntry> {
  return entryFrom(ok(await api.PATCH('/v1/shelf/{itemId}', { params: { path: { itemId } }, body: { state } })));
}

/** Something I added by name, whose title, byline and year I may change (a catalogue entry's are the catalogue's). Pure. */
export function canEditDetails(e: Pick<ShelfEntry, 'itemId' | 'source'>): boolean {
  return !!e.itemId && !e.source;
}

/** What's wrong with the details typed, or null. Pure. */
export function detailsProblem(d: { title: string; year: string }): string | null {
  if (!d.title.trim()) return 'Give it a title.';
  if (d.year.trim()) {
    const y = Number(d.year);
    if (!Number.isInteger(y) || y < 1 || y > 2100) return 'That isn’t a year.';
  }
  return null;
}

/** Changes the title, byline and year of something I added by name (owner 2026-12-08); empty byline or year clears it. */
export async function editShelfItemDetails(itemId: string, d: { title: string; byline: string; year: string }): Promise<ShelfEntry> {
  const byline = d.byline.trim();
  const year = d.year.trim() ? Number(d.year) : undefined;
  return entryFrom(
    ok(await api.PUT('/v1/shelf/{itemId}/details', { params: { path: { itemId } }, body: { title: d.title.trim(), ...(byline ? { byline } : {}), ...(year ? { year } : {}) } })),
  );
}

export async function removeShelfItem(itemId: string): Promise<void> {
  ok(await api.DELETE('/v1/shelf/{itemId}', { params: { path: { itemId } } }));
}

// ---------- bookmarks (owner 2026-12-09) ----------

/** A bookmark's preview, as the server read the page: its title (the site's name when `found` is false), its line about itself and its picture. */
export type BookmarkPreview = { title: string; description: string | null; image: string | null; found: boolean };

export async function fetchBookmarkPreview(url: string): Promise<BookmarkPreview> {
  const r = ok(await api.GET('/v1/shelf/bookmarks/preview', { params: { query: { url } } }));
  return { title: r.title, description: r.description ?? null, image: coverUri(r.image), found: r.found };
}

/**
 * The link in what was typed or pasted ("tweakcn.com" is https://tweakcn.com/), or null when it isn't one: a web
 * address with a dotted host, http or https only. Pure.
 */
export function bookmarkAddress(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.') || u.hostname.startsWith('.') || u.hostname.endsWith('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Most tags on a bookmark, and longest tag, as the server allows. */
export const MAX_TAGS = 20;
export const MAX_TAG = 40;

/** One tag tidied as the server keeps it: trimmed, spaces made one, without a leading #; empty is null. Pure. */
export function cleanTag(text: string): string | null {
  const t = text.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();
  return t ? [...t].slice(0, MAX_TAG).join('') : null;
}

/** `tags` with `tag` added (unless it's there already, whatever its case, or there are MAX_TAGS). Pure. */
export function withTag(tags: string[], tag: string): string[] {
  const t = cleanTag(tag);
  if (!t || tags.length >= MAX_TAGS || tags.some((x) => x.toLowerCase() === t.toLowerCase())) return tags;
  return [...tags, t];
}

/** Whether an entry has this tag (whatever its case). Pure. */
export function hasTag(e: Pick<ShelfEntry, 'tags'>, tag: string): boolean {
  const t = tag.toLowerCase();
  return !!e.tags?.some((x) => x.toLowerCase() === t);
}

/** Every tag on my bookmarks, once each, A to Z: the Bookmarks tab's lists and the suggestions when tagging. Pure. */
export function shelfTags(entries: ShelfEntry[]): string[] {
  const seen = new Map<string, string>();
  for (const e of entries) for (const t of e.tags ?? []) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

// ---------- facts (owner 2026-12-02: age ratings, how much people liked it) ----------

/** What the catalogues say about an entry; any part null when they don't. */
export type ShelfFacts = {
  ageRating: string | null;
  /** Whose rating it is: mine, or the US one when my country has none. */
  ratingCountry: string | null;
  /** A book's readers' rating (Open Library), or a film's TMDB rating, shown only when there's no IMDb one. */
  score: ShelfScore | null;
  /** Whether music is explicit; null since 2026-12-12 (Deezer, which said so, went with MusicBrainz). */
  explicit: boolean | null;
  /** Scores (owner 2026-12-12, from Wikidata): IMDb and Rotten Tomatoes (else TVmaze's users') for films and series, Metacritic for games. */
  scores?: ShelfScore[];
};

/** A rating out of `outOf` from `votes` people or reviews (0 when the catalogue doesn't say). */
export type ShelfScore = { value: number; outOf: number; votes: number; source: 'openlibrary' | 'tmdb' | 'imdb' | 'rottentomatoes' | 'tvmaze' | 'metacritic' };

/** One badge under an entry: the words shown, and what a screen reader says. Scores are plain text, the rest boxed. */
export type FactBadge = { key: 'rating' | 'explicit' | `score-${string}`; text: string; label: string; star?: boolean };

/** Where each score comes from, and who gave it. */
const SCORE_FROM: Record<ShelfScore['source'], { where: string; who: string }> = {
  openlibrary: { where: 'Open Library', who: 'readers' },
  tmdb: { where: 'TMDB', who: 'ratings' },
  imdb: { where: 'IMDb', who: 'ratings' },
  rottentomatoes: { where: 'Rotten Tomatoes', who: 'reviews' },
  tvmaze: { where: 'TVmaze', who: 'ratings' },
  metacritic: { where: 'Metacritic', who: 'reviews' },
};

/**
 * "8.8/10 · 2.8M ratings on IMDb", "94% · 441 reviews on Rotten Tomatoes" (the share of critics' reviews that are
 * positive), "96/100 · 93 reviews on Metacritic" (critics' average). Critics' scores have no star.
 */
function scoreBadge({ value, outOf, votes, source }: ShelfScore): FactBadge | null {
  const from = SCORE_FROM[source];
  if (!from) return null; // a catalogue this app doesn't know: said nothing rather than wrongly
  const percent = source === 'rottentomatoes';
  const critics = percent || source === 'metacritic';
  const shown = percent ? `${Math.round(value)}%` : outOf === 100 ? `${Math.round(value)}/100` : `${value.toFixed(1)}/${outOf}`;
  const many = votes > 0 ? ` · ${compactCount(votes)} ${from.who}` : '';
  const n = votes > 0 ? `${votes} ` : '';
  return {
    key: `score-${source}`,
    star: !critics,
    text: `${shown}${many} on ${from.where}`,
    label: percent
      ? `${Math.round(value)}% of ${n}critics’ reviews positive on Rotten Tomatoes`
      : critics
        ? `${Math.round(value)} out of 100 from ${n}critics’ reviews on ${from.where}`
        : `${value.toFixed(1)} out of ${outOf}${votes > 0 ? ` from ${votes} ${from.who}` : ''} on ${from.where}`,
  };
}

/** 1200 → "1.2k", 2_400_000 → "2.4M" (pure). */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/**
 * The badges for an entry's facts (pure): its age rating ("PG-13", with "(US)" when it isn't my country's), how much
 * people liked it ("★ 8.8/10 · 2.8M ratings on IMDb", "94% · 441 reviews on Rotten Tomatoes"), and "Explicit". Nothing
 * is said about a clean album: only explicit is marked.
 */
export function factBadges(f: ShelfFacts | null | undefined, myCountry: string | null): FactBadge[] {
  if (!f) return [];
  const out: FactBadge[] = [];
  if (f.ageRating) {
    const elsewhere = f.ratingCountry && f.ratingCountry !== myCountry?.toUpperCase() ? f.ratingCountry : null;
    out.push({
      key: 'rating',
      text: elsewhere ? `${f.ageRating} (${elsewhere})` : f.ageRating,
      label: `Rated ${f.ageRating}${elsewhere ? ` in ${elsewhere === 'US' ? 'the US' : elsewhere}` : ''}`,
    });
  }
  const scores = f.scores ?? [];
  const score = f.score?.source === 'tmdb' && scores.some((s) => s.source === 'imdb') ? null : f.score;
  for (const s of [...(score ? [score] : []), ...scores]) {
    const badge = scoreBadge(s);
    if (badge && !out.some((b) => b.key === badge.key)) out.push(badge);
  }
  if (f.explicit) out.push({ key: 'explicit', text: 'Explicit', label: 'Explicit' });
  return out;
}

/** This device's country (its region setting), for age ratings; null when it has none. */
export function myCountry(): string | null {
  try {
    const region = getLocales()[0]?.regionCode;
    return region && /^[A-Za-z]{2}$/.test(region) ? region.toUpperCase() : null;
  } catch {
    return null;
  }
}

/** Only kinds the catalogues have facts for: films, series and games (rating, scores) and books (readers). */
const HAS_FACTS: ShelfKind[] = ['film', 'series', 'game', 'book'];
const knownFacts = new Map<string, ShelfFacts>();

/** What the catalogues say about an entry (asked once per entry while the app runs); null for a typed or other entry. */
export type FactsFor = { kind: ShelfKind; source?: ShelfSource | null; sourceId?: string | null; title: string; byline?: string | null };

export async function fetchShelfFacts(entry: FactsFor): Promise<ShelfFacts | null> {
  if (!entry.source || !entry.sourceId || !HAS_FACTS.includes(entry.kind)) return null;
  const key = `${entry.source}:${entry.sourceId}`;
  const known = knownFacts.get(key);
  if (known) return known;
  const country = myCountry();
  const r = ok(
    await api.GET('/v1/shelf/facts', {
      params: {
        query: {
          source: entry.source,
          sourceId: entry.sourceId,
          ...(country ? { country } : {}),
        },
      },
    }),
  );
  const facts: ShelfFacts = { ageRating: r.ageRating ?? null, ratingCountry: r.ratingCountry ?? null, score: r.score ?? null, explicit: r.explicit ?? null, scores: r.scores ?? [] };
  knownFacts.set(key, facts);
  return facts;
}
