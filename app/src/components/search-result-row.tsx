import { Image } from 'expo-image';
import { Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { ShelfCover } from '@/components/shelf-ui';
import { Icon, type IconName } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { highlight, hitRow, type SearchHit } from '@/lib/search';
import { coverUri, type ShelfKind } from '@/lib/shelf';
import { usePalette } from '@/theme/use-palette';

const ICONS: Partial<Record<SearchHit['type'], IconName>> = {
  circle: 'people-outline',
  chat: 'mail-outline',
  message: 'mail-outline',
  contact: 'book-user',
  list: 'list-todo',
  todo: 'ellipse-outline',
  source: 'rss-outline',
  article: 'rss-outline',
};

/** Words with what was searched for in bold. */
function Marked({ text, q, className, lines }: { text: string; q: string; className: string; lines: number }) {
  return (
    <Text numberOfLines={lines} className={className}>
      {highlight(text, q).map((p, i) =>
        p.match ? (
          <Text key={i} className="font-bold text-ink dark:text-ink-dark">
            {p.text}
          </Text>
        ) : (
          p.text
        ),
      )}
    </Text>
  );
}

function Picture({ hit }: { hit: SearchHit }) {
  const palette = usePalette();
  if (hit.type === 'shelf') return <ShelfCover card={{ kind: hit.kind as ShelfKind, cover: coverUri(hit.image) }} size="sm" />;
  if (hit.person) return <Avatar id={hit.person.userId} name={hit.person.name} uri={hit.person.avatarUrl} />;
  const image = coverUri(hit.image);
  return (
    <View className="h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-surface-raised dark:bg-surface-raised-dark">
      <Icon name={hit.done ? 'checkmark-circle' : (ICONS[hit.type] ?? 'search')} size={20} color={palette.muted} />
      {image ? <Image source={{ uri: image }} accessibilityIgnoresInvertColors contentFit="cover" className="absolute inset-0" /> : null}
    </View>
  );
}

/** One result (owner's example, 2026-12-31): a picture, a bold title, a quiet line, and its words around the match. */
export function SearchResultRow({ hit, q, myId, onPress }: { hit: SearchHit; q: string; myId?: string; onPress: () => void }) {
  const row = hitRow(hit, myId);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[row.title, row.line, row.text].filter(Boolean).join(', ')}
      onPress={onPress}
      className="flex-row gap-3 px-4 py-3 active:bg-surface-raised dark:active:bg-surface-raised-dark">
      <View className="w-10 items-center">
        <Picture hit={hit} />
      </View>
      <View className="flex-1 gap-0.5">
        <Text numberOfLines={1} className="text-base font-bold text-ink dark:text-ink-dark">
          {row.title}
        </Text>
        {row.line ? (
          <Text numberOfLines={1} className="text-sm text-muted dark:text-muted-dark">
            {row.line}
          </Text>
        ) : null}
        {row.text ? <Marked text={row.text} q={q} lines={2} className="text-[15px] leading-5 text-muted dark:text-muted-dark" /> : null}
      </View>
    </Pressable>
  );
}
