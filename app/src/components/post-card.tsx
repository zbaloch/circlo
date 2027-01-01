import { Icon, type IconName } from '@/components/ui/icon';
import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { audienceIcon } from '@/components/audience-icon';
import { Avatar } from '@/components/avatar';
import { MediaGrid } from '@/components/post-media';
import { ShareButton, type Anchor } from '@/components/share-button';
import { ShelfPostCard } from '@/components/shelf-ui';
import type { OutboxItem } from '@/lib/outbox';
import { IMPORTED_FROM, type ImportedFrom } from '@/lib/imported-from';
import type { FeedPost } from '@/lib/posts';
import { fullTime, relativeTime } from '@/lib/time';
import { useNow } from '@/lib/use-now';
import { usePalette } from '@/theme/use-palette';
import { ContentText } from '@/components/content-text';
import { Text } from '@/components/ui/text';
import { LIKES_ENABLED } from '@/lib/features';

export { audienceIcon };

type Props = {
  post: FeedPost;
  name: string;
  handle?: string;
  avatarUrl?: string | null;
  /** Author-only audience label for my own posts, e.g. "Closest friends+". Never passed for other people's posts. */
  audience?: string;
  /** Opens the thread. Omitted inside the thread itself. */
  onOpen?: () => void;
  onReply?: () => void;
  onLike?: () => void;
  onMore?: () => void;
  /** Send via Chat or Copy link (X's share icon); `anchor` is where the icon is, for the menu on a computer. */
  onShare?: (anchor?: Anchor) => void;
  onMediaPress?: (index: number) => void;
  /** Opens the author's profile (avatar or name). */
  onAuthor?: () => void;
  /** Leaves out "You" on my own posts where every post is mine (my profile). */
  hideYou?: boolean;
};

/**
 * "(you)" after my name on my own posts and replies, so I can tell them apart at a glance. In one-line rows it takes
 * the place of my handle (owner feedback 2026-11-07: "Zaheer · You @zaheer" read oddly, and my own handle tells me
 * nothing).
 */
export function YouTag({ className = 'text-[15px]' }: { className?: string }) {
  return (
    <Text accessibilityLabel="Your post" className={`shrink-0 text-muted dark:text-muted-dark ${className}`}>
      (you)
    </Text>
  );
}

/**
 * An imported post (v1.4) keeps its original date; after it, the logo of the network it was first posted on (owner
 * 2026-12-05: the logo, not its name), grey like the date. Screen readers say "From Facebook".
 */
function ImportedFromMark({ from }: { from: ImportedFrom }) {
  const palette = usePalette();
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`From ${IMPORTED_FROM[from]}`} className="shrink-0 flex-row items-center gap-1">
      <Text className="text-[15px] text-muted dark:text-muted-dark">·</Text>
      <Icon name={from} size={14} color={palette.muted} />
    </View>
  );
}

function Action({ icon, label, count, active, onPress }: { icon: IconName; label: string; count?: number; active?: boolean; onPress?: () => void }) {
  const palette = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }} onPress={onPress} hitSlop={8} className="flex-row items-center gap-1">
      <Icon name={icon} size={18} color={active ? palette.danger : palette.muted} />
      {count ? <Text className={active ? 'text-sm text-danger dark:text-danger-dark' : 'text-sm text-muted dark:text-muted-dark'}>{count}</Text> : null}
    </Pressable>
  );
}

/** Post card (PLAN.md 2A). No repost action, deliberately: resharing would leak a post beyond its circle. */
/** Post text: each paragraph in its own direction and its script's font (ContentText), with tappable links. */
export function PostText({ text, className, selectable }: { text: string; className: string; selectable?: boolean }) {
  return <ContentText text={text} className={className} selectable={selectable} />;
}

/** The thread's main post, X style: author row, full-width text and media, the full time, then actions. */
export function PostDetail({ post, name, handle, avatarUrl, audience, onReply, onLike, onMore, onShare, onMediaPress, onAuthor }: Props) {
  const palette = usePalette();
  return (
    <View className="gap-3 border-b border-border px-4 pt-3 dark:border-border-dark">
      <View className="flex-row items-center gap-3">
        <Pressable accessibilityRole="button" accessibilityLabel={`${name}'s profile`} onPress={onAuthor} disabled={!onAuthor} className="flex-1 flex-row items-center gap-3 active:opacity-70">
          <Avatar size="post" id={post.authorId} name={name} uri={avatarUrl} />
          <View className="flex-1">
            <View className="flex-row items-center gap-1">
              <Text numberOfLines={1} className="shrink text-base font-bold text-ink dark:text-ink-dark">{name}</Text>
              {post.mine ? <YouTag className="text-base" /> : null}
            </View>
            {handle ? <Text numberOfLines={1} className="text-[15px] text-muted dark:text-muted-dark">@{handle}</Text> : null}
          </View>
        </Pressable>
        {onMore ? (
          <Pressable accessibilityRole="button" accessibilityLabel="More options" onPress={onMore} hitSlop={8}>
            <Icon name="ellipsis-horizontal" size={18} color={palette.muted} />
          </Pressable>
        ) : null}
      </View>
      {post.text ? <PostText text={post.text} selectable className="text-[17px] leading-6 text-ink dark:text-ink-dark" /> : null}
      {post.shelf ? <ShelfPostCard card={post.shelf} /> : null}
      {post.media.length ? <MediaGrid media={post.media} onPress={onMediaPress} /> : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <View className="flex-row items-center gap-1">
          <Text className="text-[15px] text-muted dark:text-muted-dark">{fullTime(post.createdAtMs)}</Text>
          {post.editedAtMs ? <Text className="text-[15px] text-muted dark:text-muted-dark">· Edited</Text> : null}
          {post.importedFrom ? <ImportedFromMark from={post.importedFrom} /> : null}
        </View>
        {audience ? (
          <View className="flex-row items-center gap-1">
            <Icon name={audienceIcon(post.audience?.kind)} size={12} color={palette.muted} />
            <Text className="shrink text-[15px] text-muted dark:text-muted-dark">{audience}</Text>
          </View>
        ) : null}
      </View>
      {LIKES_ENABLED ? (
        <View className="flex-row items-center gap-10 border-t border-border py-3 dark:border-border-dark">
          <Action icon="chatbubble-outline" label={`Reply, ${post.replyCount} replies`} count={post.replyCount} onPress={onReply} />
          <Action icon={post.likedByMe ? 'heart' : 'heart-outline'} label={post.likedByMe ? 'Unlike' : 'Like'} count={post.likeCount} active={post.likedByMe} onPress={onLike} />
          <View className="flex-1" />
          {onShare ? <ShareButton onPress={onShare} /> : null}
        </View>
      ) : post.replyCount || onShare ? (
        // The reply box is right under the replies, so no lone reply icon here; the count says how many there are.
        <View className="flex-row items-center border-t border-border py-3 dark:border-border-dark">
          <Text className="flex-1 text-[15px] text-muted dark:text-muted-dark">
            {post.replyCount ? (
              <>
                <Text className="font-bold text-ink dark:text-ink-dark">{post.replyCount}</Text> {post.replyCount === 1 ? 'reply' : 'replies'}
              </>
            ) : null}
          </Text>
          {onShare ? <ShareButton onPress={onShare} /> : null}
        </View>
      ) : (
        <View className="pb-0.5" />
      )}
    </View>
  );
}

export function PostCard({ post, name, handle, avatarUrl, audience, onOpen, onReply, onLike, onMore, onShare, onMediaPress, onAuthor, hideYou }: Props) {
  const now = useNow();
  const palette = usePalette();
  return (
    <Pressable onPress={onOpen} disabled={!onOpen} className="flex-row gap-3 border-b border-border px-4 py-3 active:bg-surface-raised dark:border-border-dark dark:active:bg-surface-raised-dark">
      <Pressable accessibilityRole="button" accessibilityLabel={`${name}'s profile`} onPress={onAuthor} disabled={!onAuthor} className="self-start active:opacity-70">
        <Avatar size="post" id={post.authorId} name={name} uri={avatarUrl} />
      </Pressable>
      <View className="flex-1 gap-2">
        {/* The name line and the text sit close together; photos and actions get more room. */}
        <View className="gap-0.5">
          <View className="flex-row items-center gap-1">
            {/* With an audience after the time, my name keeps its room (up to 60%) and the audience is what's shortened. */}
            <Text numberOfLines={1} onPress={onAuthor} className={`text-[15px] font-bold text-ink dark:text-ink-dark ${audience ? 'max-w-[60%] shrink-0' : 'shrink'}`}>
              {name}
            </Text>
            {post.mine ? (
              // My own handle tells me nothing: "(you)" instead, or nothing where every post is mine.
              hideYou ? null : <YouTag />
            ) : handle ? (
              <Text numberOfLines={1} className="shrink text-[15px] text-muted dark:text-muted-dark">
                @{handle}
              </Text>
            ) : null}
            <Text className="shrink-0 text-[15px] text-muted dark:text-muted-dark">· {relativeTime(post.createdAtMs, now)}</Text>
            {post.editedAtMs ? <Text className="shrink-0 text-[15px] text-muted dark:text-muted-dark">· Edited</Text> : null}
            {post.importedFrom ? <ImportedFromMark from={post.importedFrom} /> : null}
            {audience ? (
              // Who it's for, after the time (only ever on my own posts), so it doesn't take a line of its own. My own
              // handle is left out for it, and it's the one to shorten when the line is full, not my name.
              <View className="min-w-0 shrink flex-row items-center gap-1">
                <Text className="text-[15px] text-muted dark:text-muted-dark">·</Text>
                <Icon name={audienceIcon(post.audience?.kind)} size={12} color={palette.muted} />
                <Text numberOfLines={1} className="shrink text-[15px] text-muted dark:text-muted-dark">
                  {audience}
                </Text>
              </View>
            ) : null}
            <View className="flex-1" />
            {onMore ? (
              <Pressable accessibilityRole="button" accessibilityLabel="More options" onPress={onMore} hitSlop={8}>
                <Icon name="ellipsis-horizontal" size={18} color={palette.muted} />
              </Pressable>
            ) : null}
          </View>
          {post.text ? <PostText text={post.text} className="text-[15px] leading-5 text-ink dark:text-ink-dark" /> : null}
        </View>
        {post.shelf ? <ShelfPostCard card={post.shelf} /> : null}
        {post.media.length ? <MediaGrid media={post.media} onPress={onMediaPress} /> : null}
        {/* The reply icon on every post, with the count once someone replies; it opens the post with its reply box
            (owner 2026-12-12: "bring it back like before"). A like button only when likes are on, and the share icon
            at the end (owner 2026-12-12, X style). */}
        {onReply || (LIKES_ENABLED && onLike) || onShare ? (
          <View className="flex-row items-center gap-10 pt-1">
            {onReply ? (
              <Action
                icon="chatbubble-outline"
                label={post.replyCount > 0 ? `Reply, ${post.replyCount} replies` : 'Reply'}
                count={post.replyCount}
                onPress={onReply}
              />
            ) : null}
            {LIKES_ENABLED ? (
              <Action icon={post.likedByMe ? 'heart' : 'heart-outline'} label={post.likedByMe ? 'Unlike' : 'Like'} count={post.likeCount} active={post.likedByMe} onPress={onLike} />
            ) : null}
            <View className="flex-1" />
            {onShare ? <ShareButton onPress={onShare} /> : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function ProgressFill({ fraction }: { fraction: number }) {
  const width = useSharedValue(0);
  useEffect(() => {
    width.value = withTiming(fraction, { duration: 250 });
  }, [fraction, width]);
  const animated = useAnimatedStyle(() => ({ width: `${width.value * 100}%` }));
  return (
    <Animated.View style={animated}>
      <View className="h-1 w-full bg-primary dark:bg-primary-dark" />
    </Animated.View>
  );
}

/** The inline "uploading…" card for a post still being uploaded. */
export function OutboxCard({ item, onRetry, onDismiss }: { item: OutboxItem; onRetry: () => void; onDismiss: () => void }) {
  const pct = Math.round(item.progress * 100);
  return (
    <View className="gap-2 border-b border-border bg-surface-raised px-4 py-3 dark:border-border-dark dark:bg-surface-raised-dark">
      <Text numberOfLines={2} className="text-base text-ink dark:text-ink-dark">
        {item.draft.text || item.draft.shelf?.pick.title || `${item.draft.media.length} ${item.draft.media.length === 1 ? 'attachment' : 'attachments'}`}
      </Text>
      {item.status === 'failed' ? (
        <View className="flex-row items-center gap-4">
          <Text className="flex-1 text-sm text-danger dark:text-danger-dark">{item.error ?? 'Upload failed'}</Text>
          <Pressable accessibilityRole="button" onPress={onRetry}>
            <Text className="font-bold text-primary dark:text-primary-dark">Retry</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onDismiss}>
            <Text className="text-muted dark:text-muted-dark">Discard</Text>
          </Pressable>
        </View>
      ) : (
        <View className="gap-1">
          <Text className="text-sm text-muted dark:text-muted-dark">Uploading… {pct}%</Text>
          <View className="h-1 overflow-hidden rounded-full bg-border dark:bg-border-dark">
            <ProgressFill fraction={item.progress} />
          </View>
        </View>
      )}
    </View>
  );
}
