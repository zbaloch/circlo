import { useRef, type ComponentRef } from 'react';
import { Pressable } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { useSidebar } from '@/lib/web-layout';
import { usePalette } from '@/theme/use-palette';

/** Where the share button is on screen, so the menu can open beside it (wide web). */
export type Anchor = { x: number; y: number; width: number; height: number };

/** The share icon at the end of a post's actions (X style); it reports where it is when pressed. */
export function ShareButton({ onPress }: { onPress: (anchor?: Anchor) => void }) {
  const palette = usePalette();
  // Only the menu on a computer opens beside the button; phones use a sheet and needn't know where it is.
  const wide = useSidebar() !== 'none';
  const ref = useRef<ComponentRef<typeof Pressable>>(null);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel="Share post"
      hitSlop={8}
      onPress={() => {
        const node = ref.current;
        if (!wide || !node?.measureInWindow) return onPress();
        node.measureInWindow((x, y, width, height) => onPress({ x, y, width, height }));
      }}
      className="flex-row items-center active:opacity-60">
      <Icon name="share-outline" size={18} color={palette.muted} />
    </Pressable>
  );
}
