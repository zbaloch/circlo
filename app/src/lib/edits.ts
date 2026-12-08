/**
 * Editing what I wrote (owner 2026-12-08): the words of my posts, replies and chat messages. Pure rules shared by the
 * screens; the calls live with each kind (lib/posts, lib/thread, lib/messaging).
 */
import type { ChatMessage } from './messaging';
import type { FeedPost } from './posts';

/** The server's limits: a post 1,500 characters, an imported one 5,000 (PostController, ImportController). */
const POST_CHARS = 1500;
const IMPORTED_CHARS = 5000;

/** A post's new words, as the server checks them: not empty unless it has photos or a Shelf item, not too long. */
export function validatePostEdit(post: Pick<FeedPost, 'media' | 'shelf' | 'importedFrom'>, text: string): string | null {
  const chars = [...text.trim()].length;
  const max = post.importedFrom ? IMPORTED_CHARS : POST_CHARS;
  if (chars > max) return `A post can be up to ${max.toLocaleString('en-US')} characters.`;
  if (!chars && !post.media.length && !post.shelf) return 'Write something, or delete the post.';
  return null;
}

/** My own message with words or photos; never a voice message or a call's record. */
export function canEditMessage(m: ChatMessage): boolean {
  return m.mine && !m.call && !m.media.some((a) => a.type === 'audio');
}

/** The edited messages put in place of the ones loaded; ones not loaded (further back) are left for when they are. */
export function applyEdits(loaded: ChatMessage[], edited: ChatMessage[]): ChatMessage[] {
  const byId = new Map(edited.map((m) => [m.messageId, m]));
  return loaded.map((m) => byId.get(m.messageId) ?? m);
}
