import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { usePalette } from '@/theme/use-palette';

/**
 * Something didn't load: says so and offers to try again, in place of an empty list that would wrongly say there's
 * nothing there (owner 2026-12-02: "at times the chat is empty maybe server didnt respond").
 */
export function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const palette = usePalette();
  return (
    <View className="items-center gap-2 px-6 py-6">
      <View className="flex-row items-center gap-2">
        <Icon name="warning-outline" size={18} color={palette.muted} />
        <Text className="text-center text-base text-muted dark:text-muted-dark">{message}</Text>
      </View>
      <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8} className="rounded-full border border-primary px-4 py-1.5 active:opacity-60 dark:border-primary-dark">
        <Text className="font-semibold text-primary dark:text-primary-dark">Try again</Text>
      </Pressable>
    </View>
  );
}
