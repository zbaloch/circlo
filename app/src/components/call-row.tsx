import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { callClock } from '@/lib/calls';
import type { ChatCall } from '@/lib/messaging';
import { usePalette } from '@/theme/use-palette';

/** "Missed voice call", "Declined video call", "Voice call · 4:12": what the row says (`mine`: I made the call). Pure. */
export function callLine(call: ChatCall, mine: boolean): string {
  const kind = call.video ? 'video call' : 'voice call';
  if (call.outcome === 'answered') return `${call.video ? 'Video' : 'Voice'} call · ${callClock((call.seconds ?? 0) * 1000)}`;
  if (call.outcome === 'declined') return `Declined ${kind}`;
  return mine ? `No answer · ${kind}` : `Missed ${kind}`;
}

/** A call in the chat: its icon and line (a missed call to me in red), and Call back. */
export function CallRow({ call, mine, onCallBack }: { call: ChatCall; mine: boolean; onCallBack?: () => void }) {
  const palette = usePalette();
  const missed = !mine && call.outcome !== 'answered';
  return (
    <View
      testID="call-row"
      className={`flex-row items-center gap-3 rounded-2xl px-4 py-2.5 ${mine ? 'rounded-br-md bg-primary dark:bg-primary-dark' : 'rounded-bl-md bg-surface-raised dark:bg-surface-raised-dark'}`}>
      <Icon name={call.video ? 'videocam' : 'call'} size={20} color={mine ? palette.onPrimary : missed ? palette.danger : palette.ink} />
      <View className="shrink gap-0.5">
        <Text
          className={`text-base ${mine ? 'text-on-primary dark:text-on-primary-dark' : missed ? 'font-semibold text-danger dark:text-danger-dark' : 'text-ink dark:text-ink-dark'}`}>
          {callLine(call, mine)}
        </Text>
        {onCallBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Call back" hitSlop={8} onPress={onCallBack} className="self-start active:opacity-60">
            <Text className={`text-sm font-bold ${mine ? 'text-on-primary dark:text-on-primary-dark' : 'text-primary dark:text-primary-dark'}`}>Call back</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
