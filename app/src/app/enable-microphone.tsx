import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/form';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { answerMicrophone, settleMicrophone } from '@/lib/microphone';
import { usePalette } from '@/theme/use-palette';

/**
 * Asks about the microphone before the system popup, which iPhone and Android show only once (owner 2026-12-01: as for
 * notifications). The popup follows only "Allow microphone" here; "Not now" leaves it unused, so the next tap on the
 * microphone asks here again.
 */
export default function EnableMicrophoneScreen() {
  const palette = usePalette();
  const [busy, setBusy] = useState(false);
  // Leaving the page without answering counts as "Not now".
  useEffect(() => () => settleMicrophone(false), []);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const allow = async () => {
    setBusy(true);
    await answerMicrophone(true);
    close();
  };
  const notNow = () => {
    settleMicrophone(false);
    close();
  };

  return (
    <SafeAreaView className="flex-1 bg-surface dark:bg-surface-dark">
      <ScrollView contentContainerClassName="flex-grow justify-center gap-8 px-6 py-6" showsVerticalScrollIndicator={false}>
        <View accessible={false} importantForAccessibility="no-hide-descendants" className="items-center">
          <View className="h-28 w-28 items-center justify-center rounded-full bg-primary-soft dark:bg-primary-soft-dark">
            <Icon name="mic" size={56} color={palette.primary} />
          </View>
        </View>
        <View className="gap-3">
          <Text className="text-center text-3xl font-extrabold text-ink dark:text-ink-dark">Send voice messages</Text>
          <Text className="text-center text-base text-muted dark:text-muted-dark">
            Circlo needs your microphone to record a voice message. Next, your phone asks whether that’s OK.
          </Text>
        </View>
        <View className="gap-3 rounded-2xl bg-surface-raised p-4 dark:bg-surface-raised-dark">
          <Point icon="radio-button-on-outline" text="Circlo only listens while you’re recording: from the moment you tap the microphone until you send or bin it." />
          <Point icon="people-outline" text="A voice message goes only to the people in the chat, like everything else you send there." />
          <Point icon="lock-closed-outline" text="You can turn the microphone off for Circlo at any time in your phone’s settings." />
        </View>
      </ScrollView>
      <View className="gap-1 px-6 pb-6 pt-3">
        <Button size="lg" label="Allow microphone" loading={busy} onPress={allow} />
        <Pressable accessibilityRole="button" onPress={notNow} disabled={busy} className="items-center rounded-full py-3 active:bg-surface-raised dark:active:bg-surface-raised-dark">
          <Text className="text-[15px] font-bold text-ink dark:text-ink-dark">Not now</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function Point({ icon, text }: { icon: 'radio-button-on-outline' | 'people-outline' | 'lock-closed-outline'; text: string }) {
  const palette = usePalette();
  return (
    <View className="flex-row gap-3">
      <Icon name={icon} size={20} color={palette.primary} />
      <Text className="flex-1 text-sm text-muted dark:text-muted-dark">{text}</Text>
    </View>
  );
}
