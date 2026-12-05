/**
 * My people and circles as the server knows them: everyone I'm connected with (friends and pending requests either
 * way) with the circles I put them in, and my circle names. Circle names and memberships are mine only; the server
 * never shows them to anyone else. Cached in memory; mutations in circles.ts and friends.ts reload it.
 */
import { api, ok } from '@/api/client';

import type { StoredAccount } from './keystore';

/** Who a post is for: only me, all my friends, or one or more of my circles. */
export type Audience = { kind: 'onlyMe' } | { kind: 'everyone' } | { kind: 'circles'; ids: number[] };

/** One of my circles: an id 1–10, the name only I see, and whether its people see each other (without its name). */
export type CircleDef = { id: number; name: string; membersVisible?: boolean };

export type Contact = {
  status: 'accepted' | 'incoming' | 'outgoing';
  displayName: string;
  handle: string;
  /** As on their profile; empty when they haven't written one (or an older server didn't send it). */
  bio?: string;
  avatarUrl?: string | null;
  /** Mine to know: the circles (ids) I put them in. Never shown to them. */
  circles: number[];
};

export type AddressBook = {
  contacts: Record<string, Contact>;
  circleDefs: CircleDef[];
};

/** Starter circles of a new account (the server creates them; owner decision 2026-11-03). */
export const STARTER_CIRCLES: CircleDef[] = [
  { id: 1, name: 'Family', membersVisible: true },
  { id: 2, name: 'Close Friends', membersVisible: true },
  { id: 3, name: 'School', membersVisible: false },
  { id: 4, name: 'Work', membersVisible: false },
  { id: 5, name: 'Acquaintances', membersVisible: false },
];
export const MAX_CIRCLES = 10;

let cache: { owner: string; book: AddressBook } | null = null;
let loading: Promise<AddressBook> | null = null;

export function resetAddressBookCache() {
  cache = null;
  loading = null;
}

/** Pure: the book from the server's lists. Exported for tests. */
export function bookFrom(
  friends: { userId: string; status: Contact['status']; name: string; username: string; bio?: string; avatarUrl?: string | null; circles: number[] }[],
  circles: { id: number; name: string; membersVisible?: boolean }[],
): AddressBook {
  const contacts: Record<string, Contact> = {};
  for (const f of friends) {
    contacts[f.userId] = { status: f.status, displayName: f.name, handle: f.username, bio: f.bio ?? '', avatarUrl: f.avatarUrl, circles: f.circles };
  }
  return { contacts, circleDefs: circles.map((c) => ({ id: c.id, name: c.name, membersVisible: c.membersVisible ?? false })) };
}

/** Fetches my connections and circles again. */
export function refreshAddressBook(account: StoredAccount): Promise<AddressBook> {
  loading ??= Promise.all([api.GET('/v1/friends').then(ok), api.GET('/v1/circles').then(ok)])
    .then(([friends, circles]) => {
      const book = bookFrom(friends, circles);
      cache = { owner: account.userId, book };
      return book;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

export async function loadAddressBook(account: StoredAccount): Promise<AddressBook> {
  if (cache && cache.owner === account.userId) return cache.book;
  return refreshAddressBook(account);
}
