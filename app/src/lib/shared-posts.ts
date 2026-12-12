/**
 * Posts sent in chats (Send via Chat), looked up once per session with my own access: the timeline's copy when it has
 * one, else the server's answer. 'gone' when the server says I can't see it, or it was deleted.
 */
import { ApiError } from '@/api/client';

import { getPost } from './feed-store';
import type { StoredAccount } from './keystore';
import { fetchPost, type FeedPost } from './posts';

export type SharedPost = FeedPost | 'gone';

const seen = new Map<string, SharedPost>();
const asking = new Map<string, Promise<SharedPost>>();

/** What's already known about a shared post, without asking. */
export function knownSharedPost(postId: string): SharedPost | undefined {
  return seen.get(postId) ?? getPost(postId);
}

/** A shared post as I may see it, asked from the server at most once at a time. */
export function loadSharedPost(account: StoredAccount, postId: string): Promise<SharedPost> {
  const known = knownSharedPost(postId);
  if (known) return Promise.resolve(known);
  let p = asking.get(postId);
  if (!p) {
    p = fetchPost(account, postId).then(
      (post): SharedPost => post,
      (e) => {
        // Not mine to see, or gone: say so. Anything else (offline) is asked again next time.
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return 'gone';
        throw e;
      },
    );
    p.then((r) => seen.set(postId, r), () => undefined).finally(() => asking.delete(postId));
    asking.set(postId, p);
  }
  return p;
}

/** Forgets them (signing out). */
export function clearSharedPosts() {
  seen.clear();
  asking.clear();
}
