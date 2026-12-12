import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { ContentText } from '@/components/content-text';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { StoredAccount } from '@/lib/keystore';
import { knownSharedPost, loadSharedPost, type SharedPost } from '@/lib/shared-posts';
import { usePalette } from '@/theme/use-palette';

/**
 * A post sent in a chat (Send via Chat): its author, first lines and first photo, opening the post. Fetched with my
 * own access, so someone outside its audience sees only that it isn't available: sharing never widens who sees a post.
 */
export function SharedPostCard({ account, postId, mine }: { account: StoredAccount; postId: string; mine: boolean }) {
  const palette = usePalette();
  const [post, setPost] = useState<SharedPost | null>(() => knownSharedPost(postId) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    loadSharedPost(account, postId).then(
      (p) => live && setPost(p),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [account, postId]);

  const frame = `w-64 overflow-hidden rounded-2xl border border-border bg-surface dark:border-border-dark dark:bg-surface-dark ${mine ? 'self-end' : 'self-start'}`;
  if (post === 'gone' || (!post && failed)) {
    return (
      <View className={`${frame} flex-row items-center gap-2 px-3 py-3`}>
        <Icon name="lock-closed-outline" size={16} color={palette.muted} />
        <Text className="shrink text-[15px] text-muted dark:text-muted-dark">
          {post === 'gone' ? 'This post isn’t available' : 'Couldn’t load this post'}
        </Text>
      </View>
    );
  }
  if (!post) {
    return (
      <View className={`${frame} gap-2 px-3 py-3`}>
        <View className="h-4 w-32 rounded bg-surface-raised dark:bg-surface-raised-dark" />
        <View className="h-4 w-48 rounded bg-surface-raised dark:bg-surface-raised-dark" />
      </View>
    );
  }
  const thumb = post.media.find((m) => m.type !== 'audio');
  const words = post.text.trim() || post.shelf?.title || '';
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Post by ${post.authorName}${words ? `: ${words}` : ''}`}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.postId } })}
      className={`${frame} active:opacity-80`}>
      {thumb?.previewUrl ? (
        <Image source={{ uri: thumb.previewUrl, cacheKey: thumb.previewUrl.split('?')[0] }} contentFit="cover" className="h-36 w-full bg-surface-raised dark:bg-surface-raised-dark" />
      ) : null}
      <View className="gap-1 px-3 py-2">
        <View className="flex-row items-center gap-2">
          <Avatar size="sm" id={post.authorId} name={post.authorName} uri={post.authorAvatar} />
          <Text numberOfLines={1} className="shrink text-[15px] font-bold text-ink dark:text-ink-dark">{post.authorName}</Text>
          {post.authorHandle ? <Text numberOfLines={1} className="shrink text-[15px] text-muted dark:text-muted-dark">@{post.authorHandle}</Text> : null}
        </View>
        {words ? <ContentText text={words} links={false} numberOfLines={4} className="text-[15px] leading-5 text-ink dark:text-ink-dark" /> : null}
      </View>
    </Pressable>
  );
}
