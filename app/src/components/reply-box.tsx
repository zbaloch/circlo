import type { RefObject } from 'react';
import { Pressable, View, type TextInputInstance } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text, TextInput } from '@/components/ui/text';
import { textDirection, usesSystemFont } from '@/lib/script';
import { MAX_REPLY_CHARS, validateReply } from '@/lib/thread';
import { usePalette } from '@/theme/use-palette';

type Props = {
  me: { userId: string; name: string; avatarUrl?: string };
  text: string;
  onChangeText: (text: string) => void;
  /** The reply being answered, by its author's name; null when answering the post. */
  answering: string | null;
  onStopAnswering: () => void;
  /** Changing the words of one of my replies (owner 2026-12-08): the box holds them and the button saves. */
  editing?: boolean;
  onStopEditing?: () => void;
  sending: boolean;
  onSend: () => void;
  autoFocus?: boolean;
  inputRef: RefObject<TextInputInstance | null>;
};

/**
 * The reply box under a post (owner 2026-12-05: Facebook style, replacing X's reply screen): my photo, a field, and
 * the Reply button. Answering a reply says whom, with a way to go back to answering the post.
 */
export function ReplyBox({ me, text, onChangeText, answering, onStopAnswering, editing, onStopEditing, sending, onSend, autoFocus, inputRef }: Props) {
  const palette = usePalette();
  const blocked = !!validateReply(text) || sending;
  return (
    <View className="gap-1 border-t border-border px-3 py-2 dark:border-border-dark">
      {editing ? (
        <View className="flex-row items-center gap-2 pl-11">
          <Text numberOfLines={1} className="shrink text-sm text-muted dark:text-muted-dark">
            Editing your reply
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Stop editing" hitSlop={8} onPress={onStopEditing} className="active:opacity-60">
            <Icon name="close" size={16} color={palette.muted} />
          </Pressable>
        </View>
      ) : answering ? (
        <View className="flex-row items-center gap-2 pl-11">
          <Text numberOfLines={1} className="shrink text-sm text-muted dark:text-muted-dark">
            Replying to <Text className="font-semibold text-ink dark:text-ink-dark">{answering}</Text>
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Stop replying to ${answering}`} hitSlop={8} onPress={onStopAnswering} className="active:opacity-60">
            <Icon name="close" size={16} color={palette.muted} />
          </Pressable>
        </View>
      ) : null}
      <View className="flex-row items-end gap-2">
        <View className="pb-1">
          <Avatar size="sm" id={me.userId} name={me.name} uri={me.avatarUrl} />
        </View>
        <TextInput
          ref={inputRef}
          accessibilityLabel="Write a reply"
          autoFocus={autoFocus}
          multiline
          placeholder="Write a reply…"
          placeholderTextColor={palette.muted}
          value={text}
          onChangeText={onChangeText}
          maxLength={MAX_REPLY_CHARS}
          // Typing in Sindhi, Urdu, Persian or Arabic: right-aligned; any script Inter hasn't got, in the phone's font.
          system={usesSystemFont(text)}
          className={`max-h-28 flex-1 rounded-2xl bg-surface-raised px-4 py-2 text-base text-ink dark:bg-surface-raised-dark dark:text-ink-dark ${textDirection(text) === 'rtl' ? 'text-right' : ''}`}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={editing ? 'Save reply' : 'Reply'}
          accessibilityState={{ disabled: blocked }}
          disabled={blocked}
          onPress={onSend}
          // Nothing to send yet: solid grey, not a faded blue that looks like it's loading (impeccable audit 2026-12-11).
          className={`h-10 justify-center rounded-full px-4 ${
            blocked && !sending
              ? 'bg-border dark:bg-border-dark'
              : 'bg-primary active:bg-primary-pressed dark:bg-primary-dark dark:active:bg-primary-pressed-dark'
          }`}>
          {sending ? (
            <Spinner tone="onPrimary" />
          ) : (
            <Text className={`text-[15px] font-bold ${blocked ? 'text-muted dark:text-muted-dark' : 'text-on-primary dark:text-on-primary-dark'}`}>{editing ? 'Save' : 'Reply'}</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}
