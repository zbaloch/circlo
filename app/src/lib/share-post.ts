/**
 * Sharing a post (owner request 2026-12-12, X style): "Send via Chat" to people on Circlo, or "Copy link". What's sent
 * is the post's web app link, https://app.hellocirclo.com/post/<id>, as if pasted: it opens the post in the app when
 * it's installed and in the web app otherwise, and the server decides whether the person opening it may see it (a
 * post's audience isn't widened by sharing it). Chats draw a message that is only a post link as the post's card,
 * fetched with the reader's own access.
 *
 * Who can't open it is shown only to the post's author, who knows its audience anyway. For anyone else's post every
 * chat looks the same: marking people would tell the sharer who the post was shared with.
 */
import type { AddressBook, Audience } from './addressbook';
import type { Conversation } from './messaging';

/** The web app: every page there is also an app screen (app-links test). */
export const WEB_APP_URL = 'https://app.hellocirclo.com';

/** A post's link. Pure. */
export function postLink(postId: string): string {
  return `${WEB_APP_URL}/post/${encodeURIComponent(postId)}`;
}

const WEB_APP_LINK = /^https:\/\/app\.hellocirclo\.com(\/[^\s#]*)?(#\S*)?$/i;

/** The app screen a web app link points at ("/post/abc"), or null for any other link. Pure. */
export function appPath(url: string): string | null {
  const m = WEB_APP_LINK.exec(url.trim());
  if (!m) return null;
  return m[1] || '/';
}

/** The post a message is about, when the message is only a post's link (as Send via Chat sends it). Pure. */
export function sharedPostId(text: string): string | null {
  const path = appPath(text);
  const m = path ? /^\/post\/([A-Za-z0-9_-]+)\/?(\?.*)?$/.exec(path) : null;
  return m ? m[1] : null;
}

/**
 * Whether one of my connections can see a post of mine with this audience: Everyone is my current friends, circles
 * the friends in any of them now (as the server's PostAccess decides), Only me nobody. Pure.
 */
export function canSeeMine(book: Pick<AddressBook, 'contacts'>, audience: Audience, userId: string): boolean {
  const c = book.contacts[userId];
  if (!c || c.status !== 'accepted') return false;
  if (audience.kind === 'everyone') return true;
  if (audience.kind === 'circles') return c.circles.some((id) => audience.ids.includes(id));
  return false;
}

/** One row in the Share sheet: a chat I'm in, or a connection I've no chat with yet. */
export type ShareTarget = {
  key: string;
  /** The chat to send to; absent for a connection without one (it's started on sending). */
  chatId?: string;
  /** The person, for a 1:1 chat or a connection. */
  userId?: string;
  title: string;
  handle?: string;
  avatarId: string;
  avatarUrl?: string | null;
  /** A group's other people (their photos stack on its row, their usernames under its name). */
  others?: { id: string; name: string; handle?: string; avatarUrl?: string | null }[];
  /** Only on my own posts: someone here can't see it. */
  cantSee: boolean;
};

type Post = { mine: boolean; audience?: Audience };

/**
 * The Share sheet's rows, X style: my chats newest first (closed ones, which take no messages, left out), then my
 * other connections by name; narrowed by `query` (a name or @username, or anyone's name in a group). Blocked people
 * are already gone from `chats` (lib/blocks) and are left out of connections. Pure.
 */
export function shareTargets(opts: {
  chats: Conversation[];
  book: Pick<AddressBook, 'contacts'> | null;
  myId: string;
  blocked: ReadonlySet<string>;
  post: Post;
  query?: string;
  titleOf: (c: Conversation) => string;
}): ShareTarget[] {
  const { chats, book, myId, blocked, post, titleOf } = opts;
  const mine = post.mine && !!post.audience && !!book;
  const sees = (userId: string) => !mine || canSeeMine(book!, post.audience!, userId);
  const q = (opts.query ?? '').trim().replace(/^@/, '').toLowerCase();
  const matches = (...words: (string | undefined)[]) => !q || words.some((w) => w?.toLowerCase().includes(q));

  const out: ShareTarget[] = [];
  const withChat = new Set<string>();
  for (const c of chats) {
    if (!c.active || c.closed) continue;
    const others = c.members.filter((u) => u !== myId);
    if (others.length === 0) continue;
    const one = others.length === 1 && !c.name ? others[0] : undefined;
    if (one) withChat.add(one);
    const title = titleOf(c);
    if (!matches(title, ...others.flatMap((u) => [c.people[u]?.name, c.people[u]?.handle]))) continue;
    out.push({
      key: `chat:${c.groupId}`,
      chatId: c.groupId,
      userId: one,
      title,
      handle: one ? c.people[one]?.handle : undefined,
      avatarId: one ?? c.groupId,
      avatarUrl: one ? c.people[one]?.avatarUrl : undefined,
      others: one ? undefined : others.map((u) => ({ id: u, name: c.people[u]?.name ?? '', handle: c.people[u]?.handle, avatarUrl: c.people[u]?.avatarUrl })),
      cantSee: !others.every(sees),
    });
  }

  const people = Object.entries(book?.contacts ?? {})
    .filter(([id, c]) => c.status === 'accepted' && id !== myId && !withChat.has(id) && !blocked.has(id))
    .map(([id, c]) => ({ id, name: c.displayName || `@${c.handle}`, handle: c.handle, avatarUrl: c.avatarUrl }))
    .filter((p) => matches(p.name, p.handle))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const p of people) {
    out.push({ key: `person:${p.id}`, userId: p.id, title: p.name, handle: p.handle || undefined, avatarId: p.id, avatarUrl: p.avatarUrl, cantSee: !sees(p.id) });
  }
  return out;
}

/** The grey line under a row's name: why it can't be picked, the person's @username, or a group's usernames. Pure. */
export function targetSubtitle(t: Pick<ShareTarget, 'cantSee' | 'handle' | 'others'>): string | null {
  if (t.cantSee) return 'Can’t see this post';
  if (t.handle) return `@${t.handle}`;
  const handles = (t.others ?? []).flatMap((o) => (o.handle ? [`@${o.handle}`] : []));
  return handles.length ? handles.join(', ') : null;
}

/** The toast after sending: "Sent to Ana", "Sent to 3 chats", or what failed. Pure. */
export function sentToast(sent: string[], failed: number): string {
  if (failed && !sent.length) return 'Couldn’t send it. Try again.';
  if (failed) return `Sent to ${sent.length}. Couldn’t send to ${failed}; try again.`;
  return sent.length === 1 ? `Sent to ${sent[0]}` : `Sent to ${sent.length} chats`;
}

/**
 * Sends the post to each chosen chat or person (starting a 1:1 chat where there's none): its link, then my note if I
 * wrote one, as two messages. Chats are sent to at the same time; returns the ones that worked and how many failed.
 */
export async function sendPost(
  targets: ShareTarget[],
  postId: string,
  note: string,
  io: { startChat: (userIds: string[]) => Promise<string>; send: (chatId: string, text: string) => Promise<void> },
): Promise<{ sent: ShareTarget[]; failed: number }> {
  const results = await Promise.allSettled(
    targets.map(async (t) => {
      const chatId = t.chatId ?? (await io.startChat([t.userId!]));
      await io.send(chatId, postLink(postId));
      if (note.trim()) await io.send(chatId, note.trim());
      return t;
    }),
  );
  const sent = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  return { sent, failed: results.length - sent.length };
}
