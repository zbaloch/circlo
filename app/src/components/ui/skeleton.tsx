import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, View } from 'react-native';

/**
 * Placeholders in the shape of what's loading (owner 2026-12-02: "some loading or skeleton type of ui and then show
 * either there are messages or no messages"). A group pulses gently as one; with Reduce Motion on it stays still.
 */
export function Pulse({ children, className = '', label = 'Loading' }: { children: ReactNode; className?: string; label?: string }) {
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    let loop: Animated.CompositeAnimation | undefined;
    let gone = false;
    AccessibilityInfo.isReduceMotionEnabled().then(
      (still) => {
        if (still || gone) return;
        loop = Animated.loop(
          Animated.sequence([
            Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver: true }),
            Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
          ]),
        );
        loop.start();
      },
      () => undefined,
    );
    return () => {
      gone = true;
      loop?.stop();
    };
  }, [opacity]);
  return (
    <Animated.View accessibilityRole="progressbar" accessibilityLabel={label} className={className} style={{ opacity }}>
      {children}
    </Animated.View>
  );
}

/** One grey shape; size and roundness come from `className`. */
export function Bone({ className = '' }: { className?: string }) {
  return <View className={`bg-border dark:bg-border-dark ${className}`} />;
}

// Bubble widths and sides for a chat that's loading: theirs on the left, mine on the right, like a real conversation.
const BUBBLES: { mine: boolean; width: string; tall?: boolean }[] = [
  { mine: false, width: 'w-40' },
  { mine: false, width: 'w-56', tall: true },
  { mine: true, width: 'w-32' },
  { mine: false, width: 'w-48' },
  { mine: true, width: 'w-60', tall: true },
  { mine: true, width: 'w-24' },
  { mine: false, width: 'w-36' },
];

/** A chat while its messages load. */
export function ChatSkeleton() {
  return (
    <Pulse className="gap-2 px-3 py-3" label="Loading messages">
      {BUBBLES.map((b, i) => (
        <View key={i} className={`flex-row items-end gap-2 ${b.mine ? 'self-end' : 'self-start'}`}>
          {!b.mine ? <Bone className="h-8 w-8 rounded-full" /> : null}
          <Bone className={`${b.width} ${b.tall ? 'h-16' : 'h-10'} rounded-2xl`} />
        </View>
      ))}
    </Pulse>
  );
}

/** A list of people's things while it loads (replies under a post, the chats in Messages): a photo and a few lines each. */
export function RowsSkeleton({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <Pulse label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} className="flex-row gap-3 border-b border-border px-4 py-3 dark:border-border-dark">
          <Bone className="h-8 w-8 rounded-full" />
          <View className="flex-1 gap-2 pt-1">
            <Bone className="h-3 w-1/3 rounded-full" />
            <Bone className="h-3 w-11/12 rounded-full" />
            {i % 2 === 0 ? <Bone className="h-3 w-2/3 rounded-full" /> : null}
          </View>
        </View>
      ))}
    </Pulse>
  );
}
