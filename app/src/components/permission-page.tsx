import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/form';
import { Icon, type IconName } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { usePalette } from '@/theme/use-palette';

/**
 * Circlo's own page before a system permission popup, which iPhone and Android show only once (owner 2026-12-01: as for
 * notifications): what it's for and what Circlo does with it. The popup follows only the "Allow" button; "Not now"
 * (or leaving the page) leaves it unused, so the next time asks here again.
 */
export function PermissionPage({ icon, title, body, points, allowLabel, onAnswer, onLeave }: {
  icon: IconName;
  title: string;
  body: string;
  points: { icon: IconName; text: string }[];
  allowLabel: string;
  /** Asks the system on a "yes"; settles the waiting request either way. */
  onAnswer: (allow: boolean) => Promise<unknown>;
  /** The page went away without an answer. */
  onLeave: () => void;
}) {
  const palette = usePalette();
  const [busy, setBusy] = useState(false);
  // Leaving the page without answering counts as "Not now".
  useEffect(() => onLeave, [onLeave]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const allow = async () => {
    setBusy(true);
    await onAnswer(true);
    close();
  };
  const notNow = () => {
    void onAnswer(false);
    close();
  };

  return (
    <SafeAreaView className="flex-1 bg-surface dark:bg-surface-dark">
      <ScrollView contentContainerClassName="flex-grow justify-center gap-8 px-6 py-6" showsVerticalScrollIndicator={false}>
        <View accessible={false} importantForAccessibility="no-hide-descendants" className="items-center">
          <View className="h-28 w-28 items-center justify-center rounded-full bg-primary-soft dark:bg-primary-soft-dark">
            <Icon name={icon} size={56} color={palette.primary} />
          </View>
        </View>
        <View className="gap-3">
          <Text className="text-center text-3xl font-extrabold text-ink dark:text-ink-dark">{title}</Text>
          <Text className="text-center text-base text-muted dark:text-muted-dark">{body}</Text>
        </View>
        <View className="gap-3 rounded-2xl bg-surface-raised p-4 dark:bg-surface-raised-dark">
          {points.map((p) => (
            <View key={p.text} className="flex-row gap-3">
              <Icon name={p.icon} size={20} color={palette.primary} />
              <Text className="flex-1 text-sm text-muted dark:text-muted-dark">{p.text}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
      <View className="gap-1 px-6 pb-6 pt-3">
        <Button size="lg" label={allowLabel} loading={busy} onPress={allow} />
        <Pressable accessibilityRole="button" onPress={notNow} disabled={busy} className="items-center rounded-full py-3 active:bg-surface-raised dark:active:bg-surface-raised-dark">
          <Text className="text-[15px] font-bold text-ink dark:text-ink-dark">Not now</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
