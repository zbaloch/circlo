import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { callClock } from '@/lib/calls';
import type { ChatCall } from '@/lib/messaging';
import { usePalette } from '@/theme/use-palette';

/**
 * "Missed voice call", "Declined video call", "Voice call · 4:12", "Group voice call · 12:04": what the row says
 * (`mine`: I made the call; `group`: in a group chat, so a group call). Pure.
 */
export function callLine(call: ChatCall, mine: boolean, group = false): string {
  const kind = `${group ? 'group ' : ''}${call.video ? 'video call' : 'voice call'}`;
  if (call.outcome === 'answered') return `${kind.charAt(0).toUpperCase()}${kind.slice(1)} · ${callClock((call.seconds ?? 0) * 1000)}`;
  if (call.outcome === 'declined') return `Declined ${kind}`;
  if (mine) return group ? `No one joined · ${kind}` : `No answer · ${kind}`;
  return `Missed ${kind}`;
}

/** A call in the chat: its icon and line (a missed call to me in red), and Call back. */
export function CallRow({ call, mine, group = false, onCallBack }: { call: ChatCall; mine: boolean; group?: boolean; onCallBack?: () => void }) {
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
          {callLine(call, mine, group)}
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
