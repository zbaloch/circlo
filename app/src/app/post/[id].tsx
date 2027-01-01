import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ContentText } from '@/components/content-text';
import { Avatar } from '@/components/avatar';
import { EmptyState } from '@/components/empty-state';
import { authorName, openProfile, usePostActions } from '@/components/post-actions';
import { KeyboardSpacer } from '@/components/keyboard-spacer';
import { ReplyBox } from '@/components/reply-box';
import { Icon } from '@/components/ui/icon';
import { PostDetail } from '@/components/post-card';
import { loadAddressBook, type AddressBook } from '@/lib/addressbook';
import { copyAction } from '@/lib/copy';
import { putPost, usePost } from '@/lib/feed-store';
import { fetchPost } from '@/lib/posts';
import { useSession } from '@/lib/session';
import { deleteReply, editReply, fetchLikers, fetchReplies, sendReply, setReplyLiked, toggledReplyLike, type Liker, type Reply } from '@/lib/thread';
import { useMe } from '@/lib/me';
import { relativeTime } from '@/lib/time';
import { useNow } from '@/lib/use-now';
import { likersLine } from '@/lib/view-logic';
import { Text } from '@/components/ui/text';
import { showAlert } from '@/lib/dialog';
import { Spinner } from '@/components/ui/spinner';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { LoadFailed } from '@/components/load-failed';
import { LIKES_ENABLED } from '@/lib/features';
import { onLiveChange } from '@/lib/live';
import { clearDelivered } from '@/lib/delivered';
import { usePalette } from '@/theme/use-palette';

/**
 * Thread view (PLAN.md 2A): the post in detail (author row, full-width text and media, full time, actions), its
 * replies in order, and the reply box under them (owner 2026-12-05: Facebook style, a field and the Reply button,
 * replacing X's reply screen and the 2026-10-31 "no docked reply bar"). The post's reply icon, and a reply's, go to the
 * box; `write` opens it ready to type. Opened from a reply notification (`reply` param), or after replying here, it
 * scrolls to that reply and highlights it. Every reply has a like button and a visible "…" menu (delete, report,
 * block); long-press opens the same menu.
 */
/** How long the replies wait before their second try. */
const RETRY_REPLIES_MS = 1000;

export default function ThreadScreen() {
  const now = useNow();
  const { id, reply: replyParam, write } = useLocalSearchParams<{ id: string; reply?: string; write?: string }>();
  // The reply to bring into view and highlight: the notification's, or one I just sent from here.
  const [sentId, setSentId] = useState<string | null>(null);
  const focusReply = sentId ?? replyParam;
  const list = useRef<FlatList<Reply>>(null);
  const scrolledTo = useRef<string | null>(null);
  const session = useSession();
  const account = session.status === 'signedIn' ? session.account : null;
  const post = usePost(id);
  const [book, setBook] = useState<AddressBook | null>(null);
  // Null until the server answers (placeholders show); a failed load says so rather than "No replies yet" (owner
  // 2026-12-02). Once replies are in, a failed refresh keeps them.
  const [replies, setReplies] = useState<Reply[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [likers, setLikers] = useState<Liker[]>([]);
  const [missing, setMissing] = useState(false);
  const myProfile = useMe();
  // The reply box: what I'm writing, and the reply it answers (null: the post).
  const input = useRef<TextInputInstance>(null);
  const [draft, setDraft] = useState('');
  const [answering, setAnswering] = useState<Reply | null>(null);
  // My reply whose words are in the box to change (owner 2026-12-08), and what I was writing before, kept for after.
  const [editing, setEditing] = useState<Reply | null>(null);
  const [keptDraft, setKeptDraft] = useState('');
  const [sending, setSending] = useState(false);
  const focusBox = () => input.current?.focus();
  const actions = usePostActions(account, book, { inThread: true, onReply: () => {
    setAnswering(null);
    focusBox();
  } });
  const palette = usePalette();

  // The replies to this post are in front of me: their notifications leave the phone.
  useEffect(() => {
    void clearDelivered({ kind: 'post', postId: id });
  }, [id]);

  // Opened from a notification or a link: the post may not be in the timeline yet.
  useEffect(() => {
    if (account && !post) fetchPost(account, id).then(putPost, () => setMissing(true));
  }, [account, post, id]);

  const load = useCallback(() => {
    if (!account || !post) return;
    let open = true;
    loadAddressBook(account).then(setBook, () => {});
    // A failed load is tried once more before saying so (owner 2026-12-10): opened from a notification, the phone
    // has only just woken the app and its first requests often fail.
    const attempt = (triesLeft: number) =>
      fetchReplies(account, post).then(
        (r) => {
          setReplies(r);
          setFailed(false);
          if (r.length !== post.replyCount) putPost({ ...post, replyCount: r.length });
        },
        () => {
          if (triesLeft > 0) setTimeout(() => open && attempt(triesLeft - 1), RETRY_REPLIES_MS);
          else setFailed(true);
        },
      );
    attempt(1);
    if (LIKES_ENABLED) fetchLikers(post).then(setLikers, () => setLikers([]));
    return () => {
      open = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the post changes identity, not on like toggles
  }, [account, post?.postId]);
  useFocusEffect(load);
  // New replies and likes show up while the thread is open.
  useFocusEffect(useCallback(() => onLiveChange(load), [load]));

  // Once the replies are in, bring the one from the notification into view (once per notification).
  useEffect(() => {
    if (!focusReply || !replies || scrolledTo.current === focusReply) return;
    const index = replies.findIndex((r) => r.replyId === focusReply);
    if (index < 0) return;
    scrolledTo.current = focusReply;
    requestAnimationFrame(() => list.current?.scrollToIndex({ index, viewPosition: 0.3 }));
  }, [focusReply, replies]);

  if (!account) return null;
  if (!post) {
    if (!missing)
      return (
        <View className="flex-1 bg-surface dark:bg-surface-dark">
          <Spinner className="py-10" />
        </View>
      );
    return (
      <View className="flex-1 bg-surface dark:bg-surface-dark">
        <EmptyState title="Post not available" body="It may have been deleted, or it isn’t shared with you." />
      </View>
    );
  }

  // Keep my own entry in sync with the like button (the list is fetched once per visit).
  const others = likers.filter((l) => l.userId !== account.userId);
  const line = LIKES_ENABLED && likersLine([...(post.likedByMe ? ['you'] : []), ...others.map((l) => l.name)], 0);

  const removeReply = (r: Reply) =>
    showAlert('Delete reply?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          deleteReply(post, r.replyId).then(() => {
            setReplies((prev) => (prev ?? []).filter((x) => x.replyId !== r.replyId));
            putPost({ ...post, replyCount: Math.max(0, post.replyCount - 1) });
          }, () => showAlert('Couldn’t delete', 'Check your connection and try again.')),
      },
    ]);

  const replace = (r: Reply) => setReplies((prev) => (prev ?? []).map((x) => (x.replyId === r.replyId ? r : x)));
  const startEditing = (r: Reply) => {
    if (!editing) setKeptDraft(draft);
    setEditing(r);
    setAnswering(null);
    setDraft(r.text);
    focusBox();
  };
  const stopEditing = () => {
    setEditing(null);
    setDraft(keptDraft);
    setKeptDraft('');
  };

  const send = async () => {
    if (sending) return;
    setSending(true);
    if (editing) {
      try {
        if (draft.trim() !== editing.text.trim()) replace(await editReply(account, post, editing.replyId, draft));
        stopEditing();
      } catch {
        showAlert('Couldn’t save reply', 'Check your connection and try again.');
      } finally {
        setSending(false);
      }
      return;
    }
    try {
      const sent = await sendReply(account, post, draft, answering?.replyId);
      // Shown at once (the next reload confirms it), brought into view and highlighted.
      setReplies((prev) => (prev && !prev.some((r) => r.replyId === sent.replyId) ? [...prev, sent] : [...(prev ?? []), sent]));
      setSentId(sent.replyId);
      putPost({ ...post, replyCount: post.replyCount + 1 });
      setDraft('');
      setAnswering(null);
    } catch {
      showAlert('Couldn’t send reply', 'Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  const likeReply = (r: Reply) => {
    const next = toggledReplyLike(r);
    replace(next);
    setReplyLiked(post, r.replyId, next.likedByMe).catch(() => replace(r));
  };

  // What I may do with a reply: edit my own; delete my own or any on my post; report someone else's. Blocking lives
  // on their profile.
  const replyMenu = (r: Reply) => {
    const name = r.authorName;
    const options = [
      ...copyAction(r.text),
      ...(r.mine ? [{ text: 'Edit reply', onPress: () => startEditing(r) }] : []),
      ...(r.mine || post.mine ? [{ text: 'Delete reply', style: 'destructive' as const, onPress: () => removeReply(r) }] : []),
      ...(!r.mine
        ? [{ text: 'Report reply', style: 'destructive' as const, onPress: () => router.push({ pathname: '/report/[id]', params: { id: r.replyId, kind: 'reply', author: r.authorId, name } }) }]
        : []),
      { text: 'Cancel', style: 'cancel' as const },
    ];
    showAlert(r.mine ? 'Your reply' : `Reply from ${name}`, undefined, options);
  };

  return (
    <SafeAreaView edges={['bottom']} className="flex-1 bg-surface dark:bg-surface-dark">
      <View className="flex-1">
        <FlatList
          ref={list}
          data={replies ?? []}
          // Rows aren't measured until rendered: jump near the reply, then try again once it has a size.
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            list.current?.scrollToOffset({ offset: index * averageItemLength });
            setTimeout(() => list.current?.scrollToIndex({ index, viewPosition: 0.3 }), 100);
          }}
          keyExtractor={(r) => r.replyId}
          ListHeaderComponent={
            <>
              <PostDetail post={post} {...actions.cardProps(post)} />
              {line ? <Text className="border-b border-border px-4 py-2 text-sm text-muted dark:border-border-dark dark:text-muted-dark">{line}</Text> : null}
              {replies === null ? (
                failed ? (
                  <LoadFailed
                    message="Couldn’t load the replies."
                    onRetry={() => {
                      setFailed(false);
                      load();
                    }}
                  />
                ) : (
                  <RowsSkeleton rows={Math.min(Math.max(post.replyCount, 1), 3)} label="Loading replies" />
                )
              ) : null}
            </>
          }
          ListEmptyComponent={replies ? <Text className="px-4 py-6 text-center text-muted dark:text-muted-dark">No replies yet.</Text> : undefined}
          renderItem={({ item }) => {
            const name = item.authorName;
            const known = item.mine || !!book?.contacts[item.authorId];
            return (
              <Pressable
                onLongPress={() => replyMenu(item)}
                className={`flex-row gap-3 border-b border-border px-4 py-3 dark:border-border-dark ${item.replyId === focusReply ? 'bg-primary-soft dark:bg-primary-soft-dark' : ''}`}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${name}'s profile`}
                  disabled={!known}
                  onPress={() => openProfile(account, item.authorId)}
                  className="self-start active:opacity-70">
                  <Avatar size="sm" id={item.authorId} name={name} uri={item.authorAvatar} />
                </Pressable>
                <View className="flex-1 gap-1">
                  <View className="flex-row items-start gap-2">
                    <Text numberOfLines={1} className="flex-1 text-sm text-muted dark:text-muted-dark">
                      <Text className="font-bold text-ink dark:text-ink-dark">{name}</Text>
                      {item.mine ? <Text accessibilityLabel="Your reply"> (you)</Text> : ` @${item.authorHandle}`} · {relativeTime(item.createdAtMs, now)}
                      {item.editedAtMs ? ' · Edited' : ''}
                    </Text>
                    <Pressable accessibilityRole="button" accessibilityLabel="Reply options" hitSlop={10} onPress={() => replyMenu(item)} className="-mt-0.5 active:opacity-60">
                      <Icon name="ellipsis-horizontal" size={18} color={palette.muted} />
                    </Pressable>
                  </View>
                  {item.replyingTo ? (
                    <Text className="text-sm text-muted dark:text-muted-dark">
                      Replying to <Text className="text-primary dark:text-primary-dark">@{item.replyingTo.handle}</Text>
                    </Text>
                  ) : null}
                  <ContentText text={item.text} className="text-base text-ink dark:text-ink-dark" />
                  <View className="mt-1 flex-row items-center gap-6">
                    {/* Answer this reply: the answer is seen only by those who can see this reply (the server decides). */}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Reply to ${name}`}
                      hitSlop={8}
                      onPress={() => {
                        if (editing) stopEditing();
                        setAnswering(item);
                        focusBox();
                      }}
                      className="self-start active:opacity-60">
                      {/* A word, not a lone icon under every reply (impeccable audit 2026-12-11). */}
                      <Text className="text-[13px] font-semibold text-muted dark:text-muted-dark">Reply</Text>
                    </Pressable>
                    {LIKES_ENABLED ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={item.likedByMe ? 'Unlike reply' : 'Like reply'}
                        accessibilityState={{ selected: item.likedByMe }}
                        hitSlop={8}
                        onPress={() => likeReply(item)}
                        className="flex-row items-center gap-1 self-start active:opacity-60">
                        <Icon name={item.likedByMe ? 'heart' : 'heart-outline'} size={16} color={item.likedByMe ? palette.danger : palette.muted} />
                        {item.likeCount ? (
                          <Text className={`text-sm ${item.likedByMe ? 'text-danger dark:text-danger-dark' : 'text-muted dark:text-muted-dark'}`}>{item.likeCount}</Text>
                        ) : null}
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      </View>
      <ReplyBox
        me={{ userId: account.userId, name: authorName(account, book, account.userId).name, avatarUrl: myProfile?.avatarUrl ?? undefined }}
        text={draft}
        onChangeText={setDraft}
        answering={answering?.authorName ?? null}
        onStopAnswering={() => setAnswering(null)}
        editing={!!editing}
        onStopEditing={stopEditing}
        sending={sending}
        onSend={() => void send()}
        autoFocus={write === '1'}
        inputRef={input}
      />
      <KeyboardSpacer />
      {actions.sheet}
    </SafeAreaView>
  );
}
