import { Image } from 'expo-image';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { bylineLine, kindInfo, stateWords, type ShelfCard, type ShelfEntry } from '@/lib/shelf';
import { usePalette } from '@/theme/use-palette';

const SIZES = { sm: 'h-14 w-10 rounded-md', md: 'h-20 w-14 rounded-lg' };

/** A cover, or (without one, or until it loads) a tinted tile with the kind's icon. */
export function ShelfCover({ card, size = 'md' }: { card: Pick<ShelfCard, 'kind' | 'cover'>; size?: keyof typeof SIZES }) {
  const palette = usePalette();
  const info = kindInfo(card.kind);
  return (
    <View className={`items-center justify-center overflow-hidden bg-primary-soft dark:bg-primary-soft-dark ${SIZES[size]}`}>
      <Icon name={info.icon} size={size === 'sm' ? 18 : 24} color={palette.primary} />
      {card.cover ? (
        <Image
          source={{ uri: card.cover }}
          accessibilityIgnoresInvertColors
          contentFit="cover"
          className="absolute inset-0"
          recyclingKey={card.cover}
        />
      ) : null}
    </View>
  );
}

/** What a post is about, on its card: cover, "Reading", the title, byline · year. */
export function ShelfPostCard({ card, onPress }: { card: ShelfCard; onPress?: () => void }) {
  const line = bylineLine(card);
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${stateWords(card.kind, card.state)}: ${card.title}${line ? `, ${line}` : ''}`}
      disabled={!onPress}
      onPress={onPress}
      testID="shelf-post-card"
      className="flex-row items-center gap-3 rounded-2xl border border-border p-2.5 dark:border-border-dark">
      <ShelfCover card={card} />
      <View className="flex-1 gap-0.5">
        <Text className="text-sm font-semibold text-primary dark:text-primary-dark">{stateWords(card.kind, card.state)}</Text>
        <Text numberOfLines={2} className="text-base font-bold text-ink dark:text-ink-dark">
          {card.title}
        </Text>
        {line ? (
          <Text numberOfLines={1} className="text-sm text-muted dark:text-muted-dark">
            {line}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A row on a Shelf: cover, title, byline · year, and (on my own) "Only you" when it was never posted. */
export function ShelfRow({ entry, own, onPress }: { entry: ShelfEntry; own?: boolean; onPress?: () => void }) {
  const line = bylineLine(entry);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.title}${line ? `, ${line}` : ''}, ${stateWords(entry.kind, entry.state)}`}
      onPress={onPress}
      disabled={!onPress}
      className="flex-row items-center gap-3 px-4 py-2.5 active:bg-surface-raised dark:active:bg-surface-raised-dark">
      <ShelfCover card={entry} size="sm" />
      <View className="flex-1">
        <Text numberOfLines={1} className="text-base font-semibold text-ink dark:text-ink-dark">
          {entry.title}
        </Text>
        <Text numberOfLines={1} className="text-sm text-muted dark:text-muted-dark">
          {[kindInfo(entry.kind).label, line, own && !entry.postId ? 'Only you' : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </Pressable>
  );
}

/** A section heading on a Shelf: "Now", "Want to", "Finished". */
export function ShelfHeading({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" className="px-4 pb-1 pt-4 text-sm font-bold uppercase tracking-wide text-muted dark:text-muted-dark">
      {title}
    </Text>
  );
}
