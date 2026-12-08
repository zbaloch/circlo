/**
 * Posts (PLAN.md Phase 7): text up to 1,500 characters and up to 4 photos or 1 video, for Only me, Everyone, or one or
 * more of my circles. The server decides who may see each post and returns its audience only to me, its author.
 */
import { api, ok } from '@/api/client';
import type { components } from '@/api/schema';
import type { ImportedFrom } from '@/lib/imported-from';

import { loadAddressBook, type AddressBook, type Audience } from './addressbook';
import { apiAudience, fromApiAudience, validAudience } from './circles';
import type { StoredAccount } from './keystore';
import { discardPicked, discardPrepared, prepare, upload, uploadAvatar, type Attachment, type PickedMedia, type PreparedItem } from './media';
import { cardFrom, postShelfBody, type ShelfCard, type ShelfPick, type ShelfState } from './shelf';

export const MAX_POST_CHARS = 1500;

/** `shelf`: what the post is about (a Shelf item, in a state), if anything. */
export type Draft = { text: string; audience: Audience; media: PickedMedia[]; shelf?: { pick: ShelfPick; state: ShelfState } | null };

export type FeedPost = {
  postId: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar?: string | null;
  createdAtMs: number;
  text: string;
  media: Attachment[];
  mine: boolean;
  /** Author-only: who my own post went to. Never set for other people's posts. */
  audience?: Audience;
  replyCount: number;
  likeCount: number;
  likedByMe: boolean;
  /** What the post is about (a Shelf item as posted), if anything. */
  shelf?: ShelfCard | null;
  /** The network an imported post came from (v1.4), shown beside its date. */
  importedFrom?: ImportedFrom | null;
  /** When its author last changed its words (owner 2026-12-08), shown as "Edited"; null if never. */
  editedAtMs?: number | null;
};


type PostRow = components['schemas']['Post'];

/** The app's form of a post from the server (pure; exported for tests). */
export function fromRow(row: PostRow, myId: string): FeedPost {
  const mine = row.authorId === myId;
  return {
    postId: row.postId,
    authorId: row.authorId,
    authorName: row.author.name,
    authorHandle: row.author.username,
    authorAvatar: row.author.avatarUrl,
    createdAtMs: Date.parse(row.createdAt),
    text: row.text,
    media: row.media,
    mine,
    audience: mine ? fromApiAudience(row.audience) : undefined,
    replyCount: row.replyCount,
    likeCount: row.likeCount,
    likedByMe: row.likedByMe,
    shelf: row.shelf ? cardFrom(row.shelf) : null,
    importedFrom: row.importedFrom ?? null,
    editedAtMs: row.editedAt ? Date.parse(row.editedAt) : null,
  };
}

/** Changes the words of my post (owner 2026-12-08); its photos, date and audience stay. Returns it as it is now. */
export async function editPost(account: StoredAccount, post: Pick<FeedPost, 'postId'>, text: string): Promise<FeedPost> {
  const row = ok(await api.PUT('/v1/posts/{postId}/text', { params: { path: { postId: post.postId } }, body: { text: text.trim() } }));
  return fromRow(row, account.userId);
}

/** Pure validation shared by the composer and publish. Returns an error message or null. */
export function validateDraft(d: Draft, book: Pick<AddressBook, 'circleDefs'>): string | null {
  const chars = [...d.text.trim()].length;
  const images = d.media.filter((m) => m.type === 'image').length;
  const videos = d.media.filter((m) => m.type === 'video').length;
  if (chars === 0 && d.media.length === 0 && !d.shelf) return 'Write something or add a photo or video.';
  if (chars > MAX_POST_CHARS) return `Posts can be up to ${MAX_POST_CHARS} characters.`;
  if (videos > 1 || (videos === 1 && images > 0)) return 'Add up to 4 photos or 1 video.';
  if (images > 4) return 'Add up to 4 photos or 1 video.';
  if (!validAudience(book, d.audience)) return 'Choose who can see this.';
  return null;
}

/** Prepares and uploads media (metadata removed), then creates the post. Returns the new post. */
export async function publishPost(account: StoredAccount, draft: Draft, onProgress?: (fraction: number) => void): Promise<FeedPost> {
  const problem = validateDraft(draft, await loadAddressBook(account));
  if (problem) throw new Error(problem);
  const prepared: PreparedItem[] = [];
  try {
    for (const m of draft.media) prepared.push(await prepare(m));
    const media = await upload(prepared, (f) => onProgress?.(f * 0.95));
    // My own photo for what it's about (something without a cover) goes up first, metadata removed.
    const shelfPhoto = draft.shelf?.pick.photo ? await uploadAvatar(draft.shelf.pick.photo) : undefined;
    const shelf = draft.shelf ? postShelfBody(draft.shelf.pick, draft.shelf.state, shelfPhoto) : undefined;
    const row = ok(await api.POST('/v1/posts', { body: { text: draft.text.trim(), audience: apiAudience(draft.audience), media, shelf } }));
    onProgress?.(1);
    discardPicked(draft.media); // kept until success so a failed upload can be retried
    return fromRow(row, account.userId);
  } finally {
    discardPrepared(prepared);
  }
}

export async function deletePost(postId: string): Promise<void> {
  ok(await api.DELETE('/v1/posts/{postId}', { params: { path: { postId } } }));
}

/** Changes who can see my post, at once; nobody is told. Returns the post with its new audience. */
export async function changeAudience(post: FeedPost, audience: Audience): Promise<FeedPost> {
  const row = ok(await api.PUT('/v1/posts/{postId}/audience', { params: { path: { postId: post.postId } }, body: apiAudience(audience) }));
  return fromRow(row, post.authorId);
}

/** True when two audiences are the same choice (circles in any order). Pure. */
export function sameAudience(a: Audience | null | undefined, b: Audience | null | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind !== 'circles' || b.kind !== 'circles') return true;
  const x = [...a.ids].sort((m, n) => m - n);
  const y = [...b.ids].sort((m, n) => m - n);
  return x.length === y.length && x.every((id, i) => id === y[i]);
}

export type Page = { posts: FeedPost[]; cursor?: string; hasMore: boolean };

function page(rows: PostRow[], myId: string, limit: number): Page {
  return { posts: rows.map((r) => fromRow(r, myId)), cursor: rows.length ? rows[rows.length - 1].createdAt : undefined, hasMore: rows.length === limit };
}

/** One page of the timeline (me + friends), newest first. */
export async function fetchFeedPage(account: StoredAccount, before?: string, limit = 30): Promise<Page> {
  return page(ok(await api.GET('/v1/feed', { params: { query: { before, limit } } })), account.userId, limit);
}

/** Which of my own posts my profile shows: those shared with Only me, Everyone or one of my circles (by id). */
export type PostFilter = 'onlyMe' | 'everyone' | number;

/** One page of a single person's posts that I may see. `audience` works only on my own posts. */
export async function fetchAuthorPosts(
  account: StoredAccount,
  authorId: string,
  opts: { before?: string; limit?: number; audience?: PostFilter; order?: PostOrder; year?: number } = {},
): Promise<Page> {
  const limit = opts.limit ?? 30;
  const audience = opts.audience === undefined ? undefined : String(opts.audience);
  const oldest = opts.order === 'oldest';
  const range = opts.year === undefined ? {} : yearRange(opts.year);
  const rows = ok(
    await api.GET('/v1/users/{userId}/posts', {
      params: {
        path: { userId: authorId },
        // `before` is the page's cursor either way: oldest first, the next page comes after it.
        query: { ...(oldest ? { after: opts.before, order: 'oldest' as const } : { before: opts.before }), ...range, limit, audience },
      },
    }),
  );
  return page(rows, account.userId, limit);
}

/** Newest first (the default) or oldest first (owner 2026-12-08: "so people can see people's older posts"). */
export type PostOrder = 'newest' | 'oldest';
export type YearCount = { year: number; count: number };

/** A year in this device's own time, as the server's `since` and `until`. Pure. */
export function yearRange(year: number): { since: string; until: string } {
  return { since: new Date(year, 0, 1).toISOString(), until: new Date(year + 1, 0, 1).toISOString() };
}

/** The years someone has posts in that I may see, newest first, counted in this device's time. */
export async function fetchPostYears(authorId: string, audience?: PostFilter): Promise<YearCount[]> {
  const offset = -new Date().getTimezoneOffset();
  return ok(
    await api.GET('/v1/users/{userId}/posts/years', {
      params: { path: { userId: authorId }, query: { offset, audience: audience === undefined ? undefined : String(audience) } },
    }),
  );
}

export async function fetchPost(account: StoredAccount, postId: string): Promise<FeedPost> {
  return fromRow(ok(await api.GET('/v1/posts/{postId}', { params: { path: { postId } } })), account.userId);
}

/** "See what they can see": my posts exactly as `friendId` sees them (no audience badges). */
export async function previewAs(account: StoredAccount, friendId: string, before?: string, limit = 30): Promise<Page> {
  const rows = ok(await api.GET('/v1/me/preview/{friendId}', { params: { path: { friendId }, query: { before, limit } } }));
  const p = page(rows, account.userId, limit);
  return { ...p, posts: p.posts.map((x) => ({ ...x, mine: false, audience: undefined })) };
}
