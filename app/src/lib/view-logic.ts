/** Pure display helpers for posts, threads and profiles (no React, no native modules; unit-tested). */
import type { Attachment } from './media';
import type { FeedPost } from './posts';
import type { ActivityItem } from './activity';
import { LIKES_ENABLED } from './features';

const URL = /(https?:\/\/[^\s]+)/g;

/** Splits text into plain and link parts. Only http(s) links are linkified; trailing punctuation stays text. */
export function linkParts(text: string): { text: string; url?: string }[] {
  return text
    .split(URL)
    .filter(Boolean)
    .map((part) => (/^https?:\/\//.test(part) ? { text: part, url: part.replace(/[.,!?)]+$/, '') } : { text: part }));
}

/** "Liked by Ana, Sam and 3 others": names only for people I know; everyone else is counted. */
export function likersLine(names: string[], others: number): string | null {
  const total = names.length + others;
  if (total === 0) return null;
  const shown = names.slice(0, 2);
  const rest = total - shown.length;
  if (shown.length === 0) return `Liked by ${total} ${total === 1 ? 'person' : 'people'}`;
  return `Liked by ${shown.join(rest ? ', ' : ' and ')}${rest ? ` and ${rest} ${rest === 1 ? 'other' : 'others'}` : ''}`;
}

export type ProfileTab = 'posts' | 'replies' | 'shelf' | 'media' | 'likes';

/**
 * Tabs for a profile, as on X: Posts, Replies, Shelf (what they're reading, watching… as their posts I can see show
 * it), Media, and Likes only on my own (PLAN.md 2A) while likes are shown.
 */
export function profileTabs(own: boolean, likes = LIKES_ENABLED): ProfileTab[] {
  return own && likes ? ['posts', 'replies', 'shelf', 'media', 'likes'] : ['posts', 'replies', 'shelf', 'media'];
}

/** Posts shown under each tab. Likes come from the timeline I've loaded (posts I can read and liked). */
export function postsForTab(tab: ProfileTab, authored: FeedPost[], timeline: FeedPost[]): FeedPost[] {
  if (tab === 'media') return authored.filter((p) => p.media.length > 0);
  if (tab === 'likes') return timeline.filter((p) => p.likedByMe);
  if (tab === 'replies' || tab === 'shelf') return [];
  return authored;
}

/** One square of a profile's Media grid (owner 2026-12-10): a photo or video, and the post it's from. */
export type GalleryTile = { key: string; media: Attachment; postId: string };

/** Every photo and video of these posts, in the posts' order, as the Media grid shows them. */
export function galleryTiles(posts: Pick<FeedPost, 'postId' | 'media'>[]): GalleryTile[] {
  return posts.flatMap((p) => p.media.map((m, i) => ({ key: `${p.postId}:${i}:${m.objectKey}`, media: m, postId: p.postId })));
}

/** The grid's rows, three squares to a row. */
export function galleryRows<T>(tiles: T[], perRow = 3): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < tiles.length; i += perRow) rows.push(tiles.slice(i, i + perRow));
  return rows;
}

/** The grid's photos for the viewer (videos play on their own), and where this one is among them. */
export function photoIndex(tiles: GalleryTile[], tile: GalleryTile): { photos: Attachment[]; index: number } {
  const photos = tiles.filter((t) => t.media.type === 'image');
  return { photos: photos.map((t) => t.media), index: Math.max(0, photos.indexOf(tile)) };
}

/** Chat title from member names: "Bob", "Bob and Carol", "Bob, Carol and 2 others". */
export function chatTitle(names: string[]): string {
  if (names.length === 0) return 'Just you';
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} ${names.length - 2 === 1 ? 'other' : 'others'}`;
}

/** Date separator label: "Today", "Yesterday", or a short date. */
export function dayLabel(ms: number, now = Date.now()): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(ms) === day(now)) return 'Today';
  if (day(ms) === day(now - 86_400_000)) return 'Yesterday';
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString('en', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** A message's time of day, under its bubble: "9:41 AM". */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });
}

/**
 * Pure: whether a chat message is the last of its run, so their photo shows beside it. A run is one person's
 * messages sent within 5 minutes of each other on the same day.
 */
export function endsRun(m: { senderUser: string; createdAtMs: number }, next?: { senderUser: string; createdAtMs: number }): boolean {
  if (!next) return true;
  return next.senderUser !== m.senderUser || next.createdAtMs - m.createdAtMs > 5 * 60_000
    || new Date(next.createdAtMs).toDateString() !== new Date(m.createdAtMs).toDateString();
}

/** "iPhone app", "Android app" or "Web browser"; older sign-ins didn't say. */
export function deviceLabel(d: { kind: 'ios' | 'android' | 'web' | null; current: boolean }): string {
  const kind = d.kind === 'ios' ? 'iPhone app' : d.kind === 'android' ? 'Android app' : d.kind === 'web' ? 'Web browser' : null;
  if (d.current) return kind ? `This device · ${kind}` : 'This device';
  return kind ?? 'Other device';
}

/** Pure: the items the Notifications tab shows (and its dot counts); likes only while they're shown. */
export function shownActivity<T extends Pick<ActivityItem, 'kind'>>(items: T[], likes = LIKES_ENABLED): T[] {
  return likes ? items : items.filter((i) => i.kind === 'reply' || i.kind === 'reply_reply' || i.kind === 'joined' || i.kind === 'accepted');
}
