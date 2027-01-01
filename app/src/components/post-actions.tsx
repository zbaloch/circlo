import { router, type Href } from 'expo-router';
import { useState } from 'react';

import { ChangeAudienceSheet } from '@/components/change-audience-sheet';
import { EditPostSheet } from '@/components/edit-post-sheet';
import { copyPostLink, SharePostSheet, ShareMenu, type Anchor } from '@/components/share-post';
import { showToast } from '@/lib/toast';
import { CHAT_ENABLED } from '@/lib/features';

import { type AddressBook } from '@/lib/addressbook';
import { copyAction } from '@/lib/copy';
import { audienceLabel } from '@/lib/circles';
import { getPost, openViewer, putPost, removePost } from '@/lib/feed-store';
import type { StoredAccount } from '@/lib/keystore';
import { getMyName } from '@/lib/me';
import { deletePost, type FeedPost } from '@/lib/posts';
import { setLiked, toggledLike } from '@/lib/thread';
import { showAlert } from '@/lib/dialog';

/** Display name for someone: me, a connection's name, or a neutral fallback. Pure. */
export function authorName(account: Pick<StoredAccount, 'userId' | 'handle'>, book: Pick<AddressBook, 'contacts'> | null, authorId: string) {
  if (authorId === account.userId) return { name: getMyName() ?? account.handle, handle: account.handle };
  const c = book?.contacts[authorId];
  return { name: c?.displayName || (c?.handle ? `@${c.handle}` : 'Someone'), handle: c?.handle };
}

/** An author's profile: mine, or a friend's page with their posts. */
export function openProfile(account: { userId: string } | null, userId: string) {
  if (account && userId === account.userId) router.push('/profile');
  else router.push({ pathname: '/friend/[id]', params: { id: userId } });
}

/** The author-only audience badge ("Everyone", "Family, Kids"). Only ever computed for my own posts. Pure. */
export function audienceBadge(book: Pick<AddressBook, 'circleDefs'> | null, post: Pick<FeedPost, 'mine' | 'audience'>): string | undefined {
  if (!post.mine || !post.audience || !book) return undefined;
  return audienceLabel(book, post.audience);
}

/**
 * Where a post's reply icon goes in a list: the post, whose reply box is under it (owner 2026-12-05, Facebook style).
 * A post without replies opens ready to type (`write`); one with replies opens with them to read first. In the thread
 * itself the icon goes to the box (`opts.onReply`). Pure.
 */
export function replyTarget(post: Pick<FeedPost, 'postId' | 'replyCount'>): Href {
  if (post.replyCount > 0) return { pathname: '/post/[id]', params: { id: post.postId } };
  return { pathname: '/post/[id]', params: { id: post.postId, write: '1' } };
}

/** Everything a post card needs, shared by Home, the thread view and profiles. */
export function usePostActions(account: StoredAccount | null, book: AddressBook | null, opts: { inThread?: boolean; onChange?: () => void; onReply?: () => void } = {}) {
  // My post whose audience I'm changing, if any.
  const [editing, setEditing] = useState<FeedPost | null>(null);
  // My post whose words I'm changing, if any.
  const [rewriting, setRewriting] = useState<FeedPost | null>(null);
  // The post whose share menu is open (and where its icon is), and the post being sent in a chat.
  const [sharing, setSharing] = useState<{ post: FeedPost; anchor?: Anchor } | null>(null);
  const [sendingInChat, setSendingInChat] = useState<FeedPost | null>(null);
  const like = async (post: FeedPost) => {
    const next = toggledLike(post);
    putPost(next);
    try {
      await setLiked(post, next.likedByMe);
    } catch {
      putPost(getPost(post.postId) === next ? post : (getPost(post.postId) ?? post)); // roll back
    }
  };

  const more = (post: FeedPost) => {
    if (!account) return;
    if (!post.mine) {
      // Blocking lives on the person's profile; a post offers copying and reporting.
      showAlert('Post options', undefined, [
        ...copyAction(post.text),
        { text: 'Report post', style: 'destructive', onPress: () => router.push({ pathname: '/report/[id]', params: { id: post.postId } }) },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    // My post: the options first, then a confirmation before anything is deleted.
    const confirmDelete = () =>
      showAlert('Delete post?', 'It will be removed for everyone who could see it, with its replies and likes. This can’t be undone.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () =>
            deletePost(post.postId).then(() => {
              removePost(post.postId);
              opts.onChange?.();
              if (opts.inThread) router.back();
            }, () => showAlert('Couldn’t delete', 'Check your connection and try again.')),
        },
      ]);
    showAlert('Your post', undefined, [
      ...copyAction(post.text),
      { text: 'Edit post', onPress: () => setRewriting(post) },
      ...(book ? [{ text: 'Change who can see this', onPress: () => setEditing(post) }] : []),
      { text: 'Delete post', style: 'destructive' as const, onPress: confirmDelete },
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const editSheet = rewriting && account ? (
    <EditPostSheet
      account={account}
      post={getPost(rewriting.postId) ?? rewriting}
      onClose={() => setRewriting(null)}
      onSaved={(updated) => {
        putPost(updated);
        setRewriting(null);
        opts.onChange?.();
        showToast('Post updated');
      }}
    />
  ) :
    editing && book ? (
      <ChangeAudienceSheet
        visible
        book={book}
        post={editing}
        onClose={() => setEditing(null)}
        onSaved={(updated) => {
          putPost(updated);
          setEditing(null);
          opts.onChange?.();
          showToast('Updated who can see this');
        }}
      />
    ) : null;

  const sheet = (
    <>
      {editSheet}
      {account ? (
        <>
          <ShareMenu
            open={!!sharing}
            anchor={sharing?.anchor}
            onClose={() => setSharing(null)}
            onChat={() => sharing && setSendingInChat(sharing.post)}
            onCopy={() => sharing && void copyPostLink(sharing.post.postId)}
          />
          <SharePostSheet account={account} post={sendingInChat} onClose={() => setSendingInChat(null)} />
        </>
      ) : null}
    </>
  );

  const cardProps = (post: FeedPost) => {
    const open = () => router.push({ pathname: '/post/[id]', params: { id: post.postId } });
    return {
      name: post.mine ? (getMyName() ?? post.authorName) : post.authorName,
      handle: post.authorHandle,
      avatarUrl: post.authorAvatar,
      audience: audienceBadge(book, post),
      onOpen: opts.inThread ? undefined : open,
      onReply: () => (opts.onReply ? opts.onReply() : router.push(replyTarget(post))),
      onAuthor: () => openProfile(account, post.authorId),
      onLike: () => like(post),
      onMore: () => more(post),
      // On a computer a menu beside the icon (it knows where the icon is); on phones the Share sheet straight away, as X.
      onShare: (anchor?: Anchor) => (anchor || !CHAT_ENABLED ? setSharing({ post, anchor }) : setSendingInChat(post)),
      onMediaPress: (index: number) => {
        openViewer(post.media.filter((m) => m.type === 'image'), index);
        router.push('/viewer');
      },
    };
  };

  return { cardProps, sheet };
}
