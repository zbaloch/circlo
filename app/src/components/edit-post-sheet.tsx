import { useState } from 'react';
import { View } from 'react-native';

import { Sheet } from '@/components/audience-sheet';
import { Button, ErrorText } from '@/components/form';
import { Text, TextInput } from '@/components/ui/text';
import { validatePostEdit } from '@/lib/edits';
import type { StoredAccount } from '@/lib/keystore';
import { editPost, type FeedPost } from '@/lib/posts';
import { textDirection, usesSystemFont } from '@/lib/script';
import { usePalette } from '@/theme/use-palette';

/**
 * "Edit post" for my own post (owner 2026-12-08): its words only. Its photos, date and audience stay ("Change who can
 * see this" is beside it); afterwards it shows "Edited", and the old words aren't kept anywhere.
 */
export function EditPostSheet({ account, post, onClose, onSaved }: {
  account: StoredAccount;
  post: FeedPost;
  onClose: () => void;
  onSaved: (post: FeedPost) => void;
}) {
  const palette = usePalette();
  // Mounted fresh each time it opens (usePostActions), so it always starts from the post's words.
  const [text, setText] = useState(post.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const problem = validatePostEdit(post, text);
  const unchanged = text.trim() === post.text.trim();

  const save = async () => {
    if (problem || unchanged) return;
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await editPost(account, post, text));
    } catch {
      setError('Couldn’t save it. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible onClose={onClose} title="Edit post">
      <View className="gap-3 px-5 pb-2">
        <TextInput
          accessibilityLabel="Post text"
          autoFocus
          multiline
          value={text}
          onChangeText={setText}
          placeholder="What’s new with you?"
          placeholderTextColor={palette.muted}
          system={usesSystemFont(text)}
          className={`max-h-72 min-h-28 rounded-2xl bg-surface-raised px-4 py-3 text-[17px] leading-6 text-ink dark:bg-surface-raised-dark dark:text-ink-dark ${textDirection(text) === 'rtl' ? 'text-right' : ''}`}
        />
        <Text className="text-sm text-muted dark:text-muted-dark">
          Photos, date and who can see it stay the same. It will show as edited.
        </Text>
        <ErrorText>{error ?? (text.trim() ? problem ?? undefined : undefined)}</ErrorText>
      </View>
      <View className="border-t border-border px-5 pt-3 dark:border-border-dark">
        <Button label="Save" loading={busy} disabled={!!problem || unchanged} onPress={save} />
      </View>
    </Sheet>
  );
}
