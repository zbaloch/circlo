import { useState } from 'react';
import { Pressable, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { clock, rateLabel } from '@/lib/podcast-player';
import { nextVoiceRate, playVoice, seekVoice, setVoiceRate, toggleVoice, useVoicePlayer } from '@/lib/voice-player';
import { usePalette } from '@/theme/use-palette';

/**
 * A voice message in a chat bubble (PLAN.md "Voice messages"): play/pause, a bar to tap or drag to a point, the time
 * left (its length before it starts), and a speed chip (1×, 1.5×, 2×). One plays at a time, across the app.
 */
export function VoiceMessage({ messageId, url, durationMs, mine }: { messageId: string; url: string; durationMs: number; mine: boolean }) {
  const palette = usePalette();
  const voice = useVoicePlayer();
  const [width, setWidth] = useState(0);
  const current = voice.messageId === messageId;
  const playing = current && voice.playing;
  const length = current && voice.duration > 0 ? voice.duration : durationMs / 1000;
  const position = current ? voice.position : 0;
  const progress = length > 0 ? Math.min(1, position / length) : 0;
  const started = current && (playing || position > 0);

  // Tapping or dragging along the bar goes to that point (starting it, if it isn't the one playing).
  const goTo = (e: GestureResponderEvent) => {
    if (width <= 0) return;
    const at = Math.max(0, Math.min(1, e.nativeEvent.locationX / width)) * length;
    if (current) seekVoice(at);
    else void playVoice(messageId, url, durationMs, at);
  };

  const ink = mine ? 'text-on-primary dark:text-on-primary-dark' : 'text-ink dark:text-ink-dark';
  return (
    <View
      testID="voice-message"
      className={`w-64 flex-row items-center gap-2.5 rounded-2xl px-3 py-2 ${mine ? 'rounded-br-md bg-primary dark:bg-primary-dark' : 'rounded-bl-md bg-surface-raised dark:bg-surface-raised-dark'}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause voice message' : 'Play voice message'}
        onPress={() => toggleVoice(messageId, url, durationMs)}
        hitSlop={6}
        className={`h-9 w-9 items-center justify-center rounded-full ${mine ? 'bg-on-primary dark:bg-on-primary-dark' : 'bg-primary dark:bg-primary-dark'}`}>
        <Icon name={playing ? 'pause' : 'play'} size={16} color={mine ? palette.primary : palette.onPrimary} />
      </Pressable>
      <View className="flex-1 gap-1">
        <View
          testID="voice-progress"
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Position"
          accessibilityValue={{ text: `${clock(position)} of ${clock(length)}` }}
          onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={goTo}
          onResponderMove={goTo}
          className="justify-center py-2">
          <View className={`h-1 w-full overflow-hidden rounded-full ${mine ? 'bg-on-primary/30 dark:bg-on-primary-dark/30' : 'bg-border dark:bg-border-dark'}`}>
            <View className={`h-full rounded-full ${mine ? 'bg-on-primary dark:bg-on-primary-dark' : 'bg-primary dark:bg-primary-dark'}`} style={{ width: `${progress * 100}%` }} />
          </View>
        </View>
        <Text className={`text-xs tabular-nums ${ink}`}>{clock(started ? Math.max(0, length - position) : length)}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Speed ${rateLabel(voice.rate)}`}
        onPress={() => setVoiceRate(nextVoiceRate(voice.rate))}
        hitSlop={6}
        className={`min-w-[40px] items-center rounded-full px-2 py-1 ${mine ? 'bg-on-primary/20 dark:bg-on-primary-dark/20' : 'bg-surface dark:bg-surface-dark'}`}>
        <Text className={`text-xs font-bold ${ink}`}>{rateLabel(voice.rate)}</Text>
      </Pressable>
    </View>
  );
}
