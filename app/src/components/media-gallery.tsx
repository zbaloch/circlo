import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { MediaImage } from '@/components/post-media';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { openViewer } from '@/lib/feed-store';
import { formatTime, openVideo } from '@/lib/video';
import { photoIndex, type GalleryTile } from '@/lib/view-logic';
import { usePalette } from '@/theme/use-palette';

export type MediaLayout = 'list' | 'grid';

/**
 * The Media tab's choice (owner 2026-12-10): a list of the posts (the normal view) or a grid of every photo and video.
 */
export function MediaLayoutBar({ value, onChange }: { value: MediaLayout; onChange: (layout: MediaLayout) => void }) {
  const palette = usePalette();
  const option = (layout: MediaLayout, label: string, icon: 'list-outline' | 'grid-outline') => {
    const selected = value === layout;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        onPress={() => onChange(layout)}
        hitSlop={6}
        className={`h-9 w-9 items-center justify-center rounded-full ${selected ? 'bg-surface-raised dark:bg-surface-raised-dark' : ''}`}>
        <Icon name={icon} size={20} color={selected ? palette.ink : palette.muted} />
      </Pressable>
    );
  };
  return (
    <View className="flex-row justify-end gap-1 px-3 py-1">
      {option('list', 'List', 'list-outline')}
      {option('grid', 'Grid', 'grid-outline')}
    </View>
  );
}

/**
 * One row of the Media grid: up to three squares, each a photo's or video's small preview. A photo opens the viewer
 * on all the grid's photos, to slide through them; a video plays full screen, as in a post.
 */
export function GalleryRow({ row, tiles }: { row: GalleryTile[]; tiles: GalleryTile[] }) {
  const photoCount = tiles.filter((t) => t.media.type === 'image').length;
  return (
    <View className="flex-row gap-0.5 pb-0.5">
      {row.map((tile) => {
        const m = tile.media;
        const video = m.type === 'video';
        const { photos, index } = photoIndex(tiles, tile);
        return (
          <Pressable
            key={tile.key}
            accessibilityRole={video ? 'button' : 'imagebutton'}
            accessibilityLabel={video ? `Play video, ${formatTime(m.durationMs / 1000)}` : `Photo ${index + 1} of ${photoCount}`}
            onPress={() => {
              if (video) {
                openVideo(m);
                router.push('/video');
              } else {
                openViewer(photos, index);
                router.push('/viewer');
              }
            }}
            className="aspect-square flex-1 active:opacity-80">
            <MediaImage objectKey={m.previewKey ?? m.objectKey} url={m.previewUrl ?? m.url} className="h-full w-full" />
            {video ? (
              <View className="absolute bottom-1.5 left-1.5 flex-row items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5">
                <Icon name="play" size={12} color="#FFFFFF" />
                {m.durationMs > 0 ? <Text className="text-xs font-semibold text-white">{formatTime(m.durationMs / 1000)}</Text> : null}
              </View>
            ) : null}
          </Pressable>
        );
      })}
      {/* A short last row keeps its squares the same size as the rows above. */}
      {Array.from({ length: 3 - row.length }, (_, i) => (
        <View key={`gap-${i}`} className="flex-1" />
      ))}
    </View>
  );
}
