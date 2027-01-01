/**
 * Search (owner 2026-12-31): what I may already see in Circlo. The server decides what that is; this only asks and
 * lays out the answers. The words go in a POST body, never in an address, and my recent searches stay on this device.
 */
import type { Href } from 'expo-router';

import { api, ok } from '@/api/client';
import type { components } from '@/api/schema';

import { ALL_SHELF_KINDS, kindInfo, type ShelfKind } from './shelf';
import { deleteItem, getItem, setItem } from './storage';
import { relativeTime } from './time';

export type SearchTab = components['schemas']['SearchTab'];
export type SearchHit = components['schemas']['SearchHit'];
export type SearchSection = components['schemas']['SearchSection'];

/** In the owner's order; `null` is All. */
export const SEARCH_TABS: { value: SearchTab | null; label: string }[] = [
  { value: null, label: 'All' },
  { value: 'posts', label: 'Posts' },
  { value: 'people', label: 'People' },
  { value: 'messages', label: 'Messages' },
  { value: 'shelf', label: 'Shelf' },
  { value: 'rolodex', label: 'Rolodex' },
  { value: 'todos', label: 'Todos' },
  { value: 'feeds', label: 'Feeds' },
];

const FILTERS: Record<string, string> = {
  posts: 'Posts',
  replies: 'Replies',
  people: 'People',
  circles: 'Circles',
  chats: 'Chats',
  messages: 'Messages',
  lists: 'Lists',
  open: 'Open',
  completed: 'Completed',
  sources: 'Sources',
  articles: 'Articles',
  ...Object.fromEntries(ALL_SHELF_KINDS.map((k) => [k.kind, k.filter])),
};

/** A tab's chips: only when there's more than one kind of thing to choose between. */
export function filterChips(filters: readonly string[] | null | undefined): { value: string; label: string }[] {
  const known = Object.keys(FILTERS).filter((f) => filters?.includes(f));
  return known.length > 1 ? known.map((value) => ({ value, label: FILTERS[value] })) : [];
}

export const MIN_QUERY = 2;
export const MAX_QUERY = 100;
const MAX_WORDS = 8;

/** What's typed as the server takes it, or null when it's too short to search. */
export function searchable(typed: string): string | null {
  const q = typed.trim().split(/\s+/).slice(0, MAX_WORDS).join(' ');
  return [...q].length >= MIN_QUERY ? [...q].slice(0, MAX_QUERY).join('').trim() : null;
}

export async function search(q: string, tab: SearchTab | null, filter: string | null = null, cursor: string | null = null): Promise<SearchSection[]> {
  const body = { q, ...(tab ? { tab } : {}), ...(filter ? { filter } : {}), ...(cursor ? { cursor } : {}) };
  return ok(await api.POST('/v1/search', { body })).sections;
}

export function countLabel(s: Pick<SearchSection, 'count' | 'countMore'>): string | null {
  if (!s.count) return null;
  return s.countMore ? `${s.count}+ results` : s.count === 1 ? '1 result' : `${s.count} results`;
}

/** More of the same tab, without anything already there (something new can move the pages along). */
export function addPage(shown: SearchHit[], more: SearchHit[]): SearchHit[] {
  const have = new Set(shown.map(hitKey));
  return [...shown, ...more.filter((h) => !have.has(hitKey(h)))];
}

export function hitKey(h: SearchHit): string {
  return `${h.type}:${h.id}`;
}

/** The page a result opens. */
export function hitHref(h: SearchHit): Href {
  switch (h.type) {
    case 'post':
      return { pathname: '/post/[id]', params: { id: h.id } };
    case 'reply':
      return { pathname: '/post/[id]', params: { id: h.parentId ?? '', reply: h.id } };
    case 'person':
      return { pathname: '/friend/[id]', params: { id: h.id } };
    case 'circle':
      return { pathname: '/circle/[n]', params: { n: h.id } };
    case 'chat':
      return { pathname: '/chat/[id]', params: { id: h.id } };
    case 'message':
      return { pathname: '/chat/[id]', params: { id: h.parentId ?? '', message: String(h.seq ?? '') } };
    case 'shelf':
      return { pathname: '/shelf', params: { item: h.id } };
    case 'contact':
      return { pathname: '/rolodex/[id]', params: { id: h.id } };
    case 'list':
      return { pathname: '/todos', params: { list: h.id } };
    case 'todo':
      return { pathname: '/todos/[id]', params: { id: h.id } };
    case 'source':
      return { pathname: '/feeds', params: { source: h.id } };
    case 'article':
      return { pathname: '/feeds/[id]', params: { id: h.id } };
  }
}

/** A result's row: a bold title, a quiet line, and its words around the match. */
export type HitRow = { title: string; line: string; text: string };

export function hitRow(h: SearchHit, myId: string | undefined, now = Date.now()): HitRow {
  const when = h.at ? relativeTime(Date.parse(h.at), now) : '';
  const who = h.person ? (h.person.userId === myId ? 'You' : h.person.name) : '';
  const line = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');
  const title = h.title ?? '';
  const text = h.text ?? '';
  switch (h.type) {
    case 'post':
      return { title: who, line: line('Post', when), text };
    case 'reply':
      return { title: who, line: line('Reply', when), text };
    case 'person':
      return { title, line: h.detail ?? '', text: '' };
    case 'circle':
      return { title, line: 'Your circle', text: '' };
    case 'chat':
      return { title: title || 'Chat', line: 'Chat', text: '' };
    case 'message':
      // In a chat of two, the title already says who wrote it.
      return { title: h.detail || 'Chat', line: line(who === h.detail ? '' : who, when), text };
    case 'shelf':
      return { title, line: line(kindInfo(h.kind as ShelfKind).label, h.detail), text };
    case 'contact':
      return { title, line: line('Rolodex', h.detail), text };
    case 'list':
      return { title, line: 'List', text: '' };
    case 'todo':
      return { title, line: line(h.detail, h.done ? 'Completed' : null), text };
    case 'source':
      return { title, line: 'Source', text: '' };
    case 'article':
      return { title, line: line(h.detail, when), text };
  }
}

/** One character without its capitals or accents. */
function plain(c: string): string {
  return c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** `text` in parts, those with one of the words marked, ignoring capitals and accents as the server does. */
export function highlight(text: string, q: string): { text: string; match: boolean }[] {
  const chars = [...text];
  let folded = '';
  // Which character each letter of `folded` came from.
  const from: number[] = [];
  chars.forEach((c, i) => {
    for (const f of plain(c)) {
      folded += f;
      for (let n = 0; n < f.length; n++) from.push(i);
    }
  });
  const on = new Array<boolean>(chars.length).fill(false);
  for (const typed of q.split(/\s+/)) {
    const word = [...typed].map(plain).join('');
    if (!word) continue;
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length)) {
      for (let i = from[at]; i <= from[at + word.length - 1]; i++) on[i] = true;
    }
  }
  const parts: { text: string; match: boolean }[] = [];
  chars.forEach((c, i) => {
    const last = parts[parts.length - 1];
    if (last && last.match === on[i]) last.text += c;
    else parts.push({ text: c, match: on[i] });
  });
  return parts;
}

// ---------- recent searches: on this device only ----------

export const MAX_RECENT = 10;
/** Phones keep small values only (the Keychain and Keystore: about 2 KB). */
const MAX_RECENT_CHARS = 600;

const recentKey = (userId: string) => `circlo.searches.${userId}`;

/** `q` first, each once, at most ten and not too long together. */
export function withRecent(recent: string[], q: string): string[] {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  let room = MAX_RECENT_CHARS;
  return [q, ...recent.filter((r) => !same(r, q))].slice(0, MAX_RECENT).filter((r) => (room -= r.length) >= 0);
}

export async function recentSearches(userId: string): Promise<string[]> {
  try {
    const kept: unknown = JSON.parse((await getItem(recentKey(userId))) ?? '[]');
    return Array.isArray(kept) ? kept.filter((r): r is string => typeof r === 'string') : [];
  } catch {
    return [];
  }
}

export async function keepSearches(userId: string, recent: string[]): Promise<void> {
  if (recent.length) await setItem(recentKey(userId), JSON.stringify(recent)).catch(() => undefined);
  else await forgetSearches(userId);
}

/** Clear all, and logging out. */
export async function forgetSearches(userId: string): Promise<void> {
  await deleteItem(recentKey(userId));
}
