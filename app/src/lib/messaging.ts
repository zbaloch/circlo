/**
 * Chats (PLAN.md Phase 9): 1:1 and group chats with friends, kept on the server so they're the same on every device
 * and in the web app. The inbox and open chats are refreshed by polling while the app is open (there is no remote
 * push). Read state is kept per person on the server.
 */
import { useSyncExternalStore } from 'react';

import { api, ApiError, ok } from '@/api/client';
import { applyEdits } from './edits';
import type { components } from '@/api/schema';

import { clearDelivered } from './delivered';
import type { StoredAccount } from './keystore';
import type { Attachment, NewAttachment } from './media';

/**
 * This app plays voice messages: every chat call asks for them (`?voice=1`). Without it the server sends older apps a
 * line of text instead, since they'd draw the audio as a broken photo.
 */
const VOICE = { voice: '1' } as const;

export type ChatMessage = {
  seq: number;
  messageId: string;
  senderUser: string;
  text: string;
  media: Attachment[];
  /** The message this one replies to, if it's a reply. */
  replyTo?: ChatQuote | null;
  /** A call's record ("Missed voice call", "Video call · 4:12"), drawn as a call row. */
  call?: ChatCall | null;
  createdAtMs: number;
  mine: boolean;
  /** When its sender last changed its words (owner 2026-12-08), shown as "Edited"; null if never. */
  editedAtMs?: number | null;
  /** The chat's edit count its last edit was given. */
  editSeq?: number | null;
};

/** The message a reply answers, as the server quotes it; `available` is false once it's deleted or from someone I blocked. */
export type ChatQuote = {
  messageId: string;
  available: boolean;
  senderUser?: string | null;
  text?: string | null;
  mediaType?: 'image' | 'video' | 'audio' | null;
};

/** How a call went: missed (not answered, cancelled, or busy), declined, or answered for `seconds`. */
export type ChatCall = { outcome: 'missed' | 'declined' | 'answered'; seconds?: number | null; video: boolean };

export type ChatPerson = { name: string; handle: string; avatarUrl?: string | null };

export type Conversation = {
  groupId: string;
  /** The group's name, if it has one. */
  name?: string | null;
  /** Other members' user ids (me excluded). */
  members: string[];
  /** Other members' names and photos. */
  people: Record<string, ChatPerson>;
  readSeq: number;
  /** Unread messages from others, as the server counts them. */
  unread: number;
  lastMessage?: ChatMessage;
  /** Loaded once the chat has been opened, oldest first: the latest page, and older pages as I scroll back. */
  messages: ChatMessage[];
  /** True once the latest page has come from the server (until then the chat shows placeholders, not "Say hello"). */
  loaded: boolean;
  /** True while the server may have messages older than the first one loaded. */
  hasOlder: boolean;
  /** False once I've left or been removed. */
  active: boolean;
  /**
   * A chat of two people no longer connected (unfriended or blocked either way, owner 2026-12-03): it keeps what was
   * said, but nobody can write or call in it until they connect again.
   */
  closed?: boolean;
  updatedAtMs: number;
  /** A group's owner: the only one who removes people or deletes it for everyone. */
  ownerId?: string | null;
  /** How many edits the chat's messages have had (server), and how many this device has caught up with. */
  editSeq?: number;
  editsSeen?: number;
};

type ChatRow = components['schemas']['Chat'];
type MessageRow = components['schemas']['Message'];

let conversations: Record<string, Conversation> = {};
let snapshot: Conversation[] = [];
const listeners = new Set<() => void>();

function notify() {
  snapshot = Object.values(conversations).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  listeners.forEach((l) => l());
}

/** The app's form of a message (pure; exported for tests). */
export function fromMessageRow(m: MessageRow, myId: string): ChatMessage {
  const q = m.replyTo;
  return {
    seq: m.seq,
    messageId: m.messageId,
    senderUser: m.senderId,
    text: m.text,
    media: m.media,
    replyTo: q ? { messageId: q.messageId, available: q.available, senderUser: q.senderId, text: q.text, mediaType: q.mediaType } : null,
    createdAtMs: Date.parse(m.createdAt),
    mine: m.senderId === myId,
    call: m.call ?? null,
    editedAtMs: m.editedAt ? Date.parse(m.editedAt) : null,
    editSeq: m.editSeq ?? null,
  };
}

/** A message as a reply would quote it, for the "Replying to" bar while writing one (pure; exported for tests). */
export function quoteOf(m: ChatMessage): ChatQuote {
  const first = m.media[0]?.type;
  return { messageId: m.messageId, available: true, senderUser: m.senderUser, text: m.text.trim(), mediaType: first ?? null };
}

/** What a message without words is: "Voice message", "Video", "Photo" (pure; exported for tests). */
export function mediaWord(type: string | null | undefined): string {
  return type === 'audio' ? 'Voice message' : type === 'video' ? 'Video' : type === 'image' ? 'Photo' : '';
}

/** Who wrote a quoted message and what it says, in a line each (pure; exported for tests). */
export function quoteLines(q: ChatQuote, nameOf: (userId: string) => string): { who: string | null; what: string } {
  if (!q.available || !q.senderUser) return { who: null, what: 'Message unavailable' };
  const what = q.text?.trim() || mediaWord(q.mediaType);
  return { who: nameOf(q.senderUser), what };
}

function fromChatRow(row: ChatRow, myId: string, previous?: Conversation): Conversation {
  const people: Record<string, ChatPerson> = {};
  for (const p of row.members) people[p.userId] = { name: p.name, handle: p.username, avatarUrl: p.avatarUrl };
  return {
    groupId: row.chatId,
    name: row.name,
    members: row.members.map((p) => p.userId),
    people,
    readSeq: row.readSeq,
    unread: row.unread,
    lastMessage: row.lastMessage ? fromMessageRow(row.lastMessage, myId) : undefined,
    messages: previous?.messages ?? [],
    loaded: previous?.loaded ?? false,
    hasOlder: previous?.hasOlder ?? false,
    active: true,
    closed: row.closed ?? false,
    updatedAtMs: Date.parse(row.updatedAt),
    ownerId: row.ownerId ?? null,
    editSeq: row.editSeq ?? 0,
    editsSeen: previous?.editsSeen,
  };
}

/** For tests. */
export const fromChatRowForTest = fromChatRow;

function put(c: Conversation) {
  conversations = { ...conversations, [c.groupId]: c };
}

/** Merges messages by sequence number (pure; exported for tests). */
export function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const bySeq = new Map(existing.map((m) => [m.seq, m]));
  for (const m of incoming) bySeq.set(m.seq, m);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/** Messages a chat opens with, and each older page loaded while scrolling back (owner 2026-12-02: "load the remaining messages" on scroll). */
export const PAGE = 50;
/** New messages fetched at once while a chat is open; a longer gap (back after days away) starts again from the latest page. */
const CATCH_UP = 200;

async function latestPage(chatId: string, myId: string, before?: number, limit = PAGE): Promise<ChatMessage[]> {
  const query = before === undefined ? { limit, ...VOICE } : { before, limit, ...VOICE };
  return ok(await api.GET('/v1/chats/{chatId}/messages', { params: { path: { chatId }, query } })).map((m) => fromMessageRow(m, myId));
}

/**
 * What an open chat holds after a refresh (pure; exported for tests). Opened for the first time: the latest page (with
 * anything I sent from elsewhere meanwhile). Already open: what's new after the last message, or, when more came than
 * one catch-up holds, the latest page alone, so there's never a gap in the middle.
 */
export function refreshed(
  conv: Pick<Conversation, 'messages' | 'loaded' | 'hasOlder'>,
  fetched: { latest: ChatMessage[] } | { after: ChatMessage[] },
): Pick<Conversation, 'messages' | 'loaded' | 'hasOlder'> {
  if ('latest' in fetched) {
    const first = fetched.latest[0]?.seq ?? Infinity;
    return { messages: mergeMessages(conv.messages.filter((m) => m.seq > first), fetched.latest), loaded: true, hasOlder: fetched.latest.length === PAGE };
  }
  return { messages: mergeMessages(conv.messages, fetched.after), loaded: true, hasOlder: conv.hasOlder };
}

/** Refreshes the inbox, and the messages of `openChat` if one is on screen. */
export async function syncMessaging(account: StoredAccount, openChat?: string): Promise<void> {
  const rows = ok(await api.GET('/v1/chats', { params: { query: VOICE } }));
  const live = new Set(rows.map((r) => r.chatId));
  for (const r of rows) put(fromChatRow(r, account.userId, conversations[r.chatId]));
  // Gone from the server (left, removed, deleted, or its group deleted by its owner): out of the inbox. The chat on
  // screen stays, as no longer mine, so it can say so.
  for (const c of Object.values(conversations)) {
    if (live.has(c.groupId)) continue;
    if (c.groupId === openChat) {
      if (c.active) put({ ...c, active: false });
    } else forget(c.groupId);
  }
  if (openChat && live.has(openChat)) {
    const conv = conversations[openChat];
    const last = conv.messages[conv.messages.length - 1]?.seq;
    let next: Pick<Conversation, 'messages' | 'loaded' | 'hasOlder'>;
    if (!conv.loaded || last === undefined) {
      next = refreshed(conv, { latest: await latestPage(openChat, account.userId) });
    } else {
      // Messages edited since I last looked (an edit keeps its place, so "what's new" wouldn't bring it).
      const seen = conv.editsSeen ?? 0;
      if ((conv.editSeq ?? 0) > seen) {
        const edited = ok(
          await api.GET('/v1/chats/{chatId}/messages', { params: { path: { chatId: openChat }, query: { edited: seen, limit: CATCH_UP, ...VOICE } } }),
        ).map((m) => fromMessageRow(m, account.userId));
        put({ ...conversations[openChat], messages: applyEdits(conversations[openChat].messages, edited) });
      }
      const after = ok(
        await api.GET('/v1/chats/{chatId}/messages', { params: { path: { chatId: openChat }, query: { after: last, limit: CATCH_UP, ...VOICE } } }),
      ).map((m) => fromMessageRow(m, account.userId));
      next =
        after.length === CATCH_UP
          ? refreshed({ messages: [], loaded: false, hasOlder: false }, { latest: await latestPage(openChat, account.userId) })
          : refreshed(conv, { after });
    }
    // Freshly loaded or caught up: every edit so far is in what's shown.
    put({ ...conversations[openChat], ...next, editsSeen: conversations[openChat].editSeq ?? 0 });
  }
  notify();
}

const loadingOlder = new Set<string>();

/** The page before the oldest message loaded, as I scroll back. Resolves false when there's nothing older. */
export async function loadOlder(account: StoredAccount, groupId: string): Promise<boolean> {
  const conv = conversations[groupId];
  const first = conv?.messages[0]?.seq;
  if (!conv?.hasOlder || first === undefined || loadingOlder.has(groupId)) return false;
  loadingOlder.add(groupId);
  try {
    const page = await latestPage(groupId, account.userId, first);
    const current = conversations[groupId];
    if (current) put({ ...current, messages: mergeMessages(current.messages, page), hasOlder: page.length === PAGE });
    notify();
    return page.length > 0;
  } finally {
    loadingOlder.delete(groupId);
  }
}

/**
 * Loads back to a message, so a chat can be opened at one found in Search: pages of 200, joined to what's loaded, so
 * scrolling on from there has no gaps. Resolves whether the message is there (false once it's deleted). `wanted` stops
 * it when the chat is closed meanwhile.
 */
export async function loadBackTo(account: StoredAccount, groupId: string, seq: number, wanted: () => boolean): Promise<boolean> {
  for (;;) {
    const conv = conversations[groupId];
    if (!conv || !wanted()) return false;
    if (conv.messages.some((m) => m.seq === seq)) return true;
    const first = conv.messages[0]?.seq;
    if (!conv.hasOlder || first === undefined || first < seq) return false;
    const page = await latestPage(groupId, account.userId, first, CATCH_UP);
    const current = conversations[groupId];
    if (!current) return false;
    put({ ...current, messages: mergeMessages(current.messages, page), hasOlder: page.length === CATCH_UP });
    notify();
  }
}

/** Starts a chat with friends (a 1:1 chat with someone reopens the one we have). Returns its id. */
export async function startChat(account: StoredAccount, userIds: string[], name?: string): Promise<string> {
  const row = ok(await api.POST('/v1/chats', { params: { query: VOICE }, body: { userIds, ...(name?.trim() ? { name: name.trim() } : {}) } }));
  put(fromChatRow(row, account.userId, conversations[row.chatId]));
  notify();
  return row.chatId;
}

export async function addPeople(account: StoredAccount, groupId: string, userIds: string[]): Promise<void> {
  const row = ok(await api.POST('/v1/chats/{chatId}/members', { params: { path: { chatId: groupId }, query: VOICE }, body: { userIds } }));
  put(fromChatRow(row, account.userId, conversations[groupId]));
  notify();
}

/** Removes someone (they can't read anything sent afterwards), or leaves the chat when it's me. */
export async function removePerson(account: StoredAccount, groupId: string, userId: string): Promise<void> {
  ok(await api.DELETE('/v1/chats/{chatId}/members/{userId}', { params: { path: { chatId: groupId, userId } } }));
  await syncMessaging(account, userId === account.userId ? undefined : groupId);
}

/** Why a closed chat sends nothing (see Conversation.closed). */
export const NOT_CONNECTED = 'You’re no longer connected, so you can’t message each other here.';

/** Sends a message; `replyTo` is the id of a message in this chat it answers. */
export async function sendMessage(account: StoredAccount, groupId: string, text: string, media: NewAttachment[] = [], replyTo?: string): Promise<void> {
  const conv = conversations[groupId];
  if (conv && !conv.active) throw new Error('You’re no longer in this chat.');
  if (conv?.closed) throw new Error(NOT_CONNECTED);
  let row;
  try {
    row = ok(
      await api.POST('/v1/chats/{chatId}/messages', { params: { path: { chatId: groupId }, query: VOICE }, body: { text: text.trim(), media, ...(replyTo ? { replyTo } : {}) } }),
    );
  } catch (e) {
    if (!(e instanceof ApiError && e.code === 'not_connected')) throw e;
    // We stopped being connected since the chat was loaded: it's closed now.
    const current = conversations[groupId];
    if (current) put({ ...current, closed: true });
    notify();
    throw new Error(NOT_CONNECTED);
  }
  const msg = fromMessageRow(row, account.userId);
  const current = conversations[groupId];
  if (current) put({ ...current, messages: mergeMessages(current.messages, [msg]), lastMessage: msg, readSeq: msg.seq, updatedAtMs: msg.createdAtMs });
  notify();
}

/** What I can do with a whole chat (pure; owner 2026-12-03). */
export type ChatAction = 'delete' | 'clear' | 'leave' | 'deleteGroup';

/**
 * A 1:1 chat: delete it (for me only). A group: clear it (for me) or leave, and, for its owner, delete it for everyone.
 * Nothing for a chat I'm no longer in.
 */
export function chatActions(c: Pick<Conversation, 'members' | 'ownerId' | 'active'>, myId: string): ChatAction[] {
  if (!c.active) return [];
  if (c.members.length <= 1) return ['delete'];
  return c.ownerId === myId ? ['clear', 'leave', 'deleteGroup'] : ['clear', 'leave'];
}

/** Whether I own this group (and so may remove people from it). */
export function ownsGroup(c: Pick<Conversation, 'members' | 'ownerId'>, myId: string): boolean {
  return c.members.length > 1 && c.ownerId === myId;
}

/** Deletes a chat: a 1:1 chat for me only, a group I own for everyone. It leaves the inbox at once. */
export async function deleteChat(groupId: string): Promise<void> {
  ok(await api.DELETE('/v1/chats/{chatId}', { params: { path: { chatId: groupId } } }));
  forget(groupId);
  notify();
}

/** Clears a chat for me: its messages so far are gone for me; it stays in the inbox, read. */
export async function clearChat(groupId: string): Promise<void> {
  ok(await api.POST('/v1/chats/{chatId}/clear', { params: { path: { chatId: groupId } } }));
  const conv = conversations[groupId];
  if (conv) put({ ...conv, messages: [], lastMessage: undefined, unread: 0, loaded: true, hasOlder: false });
  notify();
}

function forget(groupId: string) {
  const rest = { ...conversations };
  delete rest[groupId];
  conversations = rest;
}

/** Changes the words of one of my messages for everyone in the chat (owner 2026-12-08). */
export async function editMessage(account: StoredAccount, groupId: string, message: ChatMessage, text: string): Promise<void> {
  const conv = conversations[groupId];
  if (conv?.closed) throw new Error(NOT_CONNECTED);
  let row;
  try {
    row = ok(
      await api.PUT('/v1/chats/{chatId}/messages/{messageId}/text', {
        params: { path: { chatId: groupId, messageId: message.messageId }, query: VOICE },
        body: { text: text.trim() },
      }),
    );
  } catch (e) {
    if (!(e instanceof ApiError && e.code === 'not_connected')) throw e;
    const current = conversations[groupId];
    if (current) put({ ...current, closed: true });
    notify();
    throw new Error(NOT_CONNECTED);
  }
  const msg = fromMessageRow(row, account.userId);
  const current = conversations[groupId];
  if (current) {
    put({
      ...current,
      messages: applyEdits(current.messages, [msg]),
      lastMessage: current.lastMessage?.messageId === msg.messageId ? msg : current.lastMessage,
      // My own edit is the next one: no need to fetch it back.
      editsSeen: msg.editSeq && (current.editsSeen ?? 0) === msg.editSeq - 1 ? msg.editSeq : current.editsSeen,
    });
  }
  notify();
}

/** Renames a group I own (owner 2026-12-08); an empty name goes back to the people's names. */
export async function renameGroup(groupId: string, name: string): Promise<void> {
  ok(await api.PUT('/v1/chats/{chatId}/name', { params: { path: { chatId: groupId } }, body: { name: name.trim() } }));
  const conv = conversations[groupId];
  if (conv) put({ ...conv, name: name.trim() || null });
  notify();
}

/** Deletes one of my messages for everyone in the chat. */
export async function deleteMessage(groupId: string, message: ChatMessage): Promise<void> {
  ok(await api.DELETE('/v1/chats/{chatId}/messages/{messageId}', { params: { path: { chatId: groupId, messageId: message.messageId } } }));
  const conv = conversations[groupId];
  if (conv) put({ ...conv, messages: conv.messages.filter((m) => m.seq !== message.seq) });
  notify();
}

/**
 * Deletes a message for me only, mine or anyone's (owner 2026-12-11): gone for me on every device; the others keep it.
 */
export async function deleteForMe(groupId: string, message: ChatMessage): Promise<void> {
  ok(await api.POST('/v1/chats/{chatId}/messages/{messageId}/delete-for-me', { params: { path: { chatId: groupId, messageId: message.messageId } } }));
  const conv = conversations[groupId];
  if (conv) put({ ...conv, messages: conv.messages.filter((m) => m.seq !== message.seq) });
  notify();
}

/** Marks the chat read up to its newest message (on every device). */
export async function markRead(groupId: string): Promise<void> {
  const conv = conversations[groupId];
  if (!conv) return;
  const last = conv.messages[conv.messages.length - 1]?.seq ?? conv.lastMessage?.seq ?? 0;
  // This chat's notifications on the phone go (and every message one, once no chat has anything unread).
  void clearDelivered({ kind: 'chat', chatId: groupId });
  if (last <= conv.readSeq && conv.unread === 0) return;
  put({ ...conv, readSeq: Math.max(conv.readSeq, last), unread: 0 });
  notify();
  if (Object.values(conversations).every((c) => c.unread === 0)) void clearDelivered({ kind: 'allMessages' });
  await api.POST('/v1/chats/{chatId}/read', { params: { path: { chatId: groupId } }, body: { seq: last } }).catch(() => undefined);
}

/** Pure: unread messages from others in a conversation. */
export function unreadCount(c: Pick<Conversation, 'unread'>): number {
  return c.unread;
}

/** A member's display name in a chat (pure). */
export function memberName(c: Pick<Conversation, 'people'>, userId: string, account: Pick<StoredAccount, 'userId'>, me?: string | null): string {
  if (userId === account.userId) return me || 'You';
  return c.people[userId]?.name || 'Someone';
}

export function conversationsSnapshot(): Conversation[] {
  return snapshot;
}

export function useConversations(): Conversation[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => snapshot,
  );
}

/** Sign-out: forget the chats. */
export function clearMessaging() {
  conversations = {};
  notify();
}
