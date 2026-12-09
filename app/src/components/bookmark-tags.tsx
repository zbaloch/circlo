import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text, TextInput } from '@/components/ui/text';
import { cleanTag, MAX_TAG, MAX_TAGS, withTag } from '@/lib/shelf';
import { usePalette } from '@/theme/use-palette';

/**
 * A bookmark's tags (owner 2026-12-09: "UI/UX", so I can keep lists of links): each as a chip to take off, a field
 * that adds what's typed on Enter or a comma, and my other tags to add with a tap. What's typed and not yet added is
 * the parent's (`typed`), so saving keeps it too ({@link tagsWithTyped}).
 */
export function BookmarkTagsField({ tags, onChange, suggestions, typed, onTyped: setTyped }: {
  tags: string[];
  onChange: (tags: string[]) => void;
  suggestions: string[];
  typed: string;
  onTyped: (text: string) => void;
}) {
  const palette = usePalette();
  const add = (t: string) => {
    const next = withTag(tags, t);
    if (next !== tags) onChange(next);
    setTyped('');
  };
  const others = suggestions.filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()));
  const full = tags.length >= MAX_TAGS;
  return (
    <View className="gap-2 py-2">
      <Text className="text-base font-semibold text-ink dark:text-ink-dark">Tags</Text>
      {tags.length ? (
        <View className="flex-row flex-wrap gap-2">
          {tags.map((t) => (
            <Pressable
              key={t}
              accessibilityRole="button"
              accessibilityLabel={`Remove tag ${t}`}
              onPress={() => onChange(tags.filter((x) => x !== t))}
              className="flex-row items-center gap-1 rounded-full bg-primary-soft px-3 py-1.5 active:opacity-70 dark:bg-primary-soft-dark">
              <Text className="text-sm font-semibold text-primary dark:text-primary-dark">{t}</Text>
              <Icon name="close" size={14} color={palette.primary} />
            </Pressable>
          ))}
        </View>
      ) : null}
      {full ? null : (
        <TextInput
          accessibilityLabel="Add a tag"
          placeholder={tags.length ? 'Add another tag' : 'Add a tag, like UI/UX'}
          placeholderTextColor={palette.muted}
          value={typed}
          maxLength={MAX_TAG + 2}
          onChangeText={(v) => {
            // A comma ends a tag, so a few can be typed in one go.
            if (v.includes(',')) {
              const parts = v.split(',');
              let next = tags;
              for (const p of parts.slice(0, -1)) next = withTag(next, p);
              if (next !== tags) onChange(next);
              setTyped(parts[parts.length - 1]);
            } else setTyped(v);
          }}
          onSubmitEditing={() => cleanTag(typed) && add(typed)}
          blurOnSubmit={false}
          returnKeyType="done"
          autoCapitalize="none"
          className="rounded-xl border border-border px-3 py-2.5 text-base text-ink dark:border-border-dark dark:text-ink-dark"
        />
      )}
      {others.length && !full ? (
        <View className="flex-row flex-wrap gap-2">
          {others.map((t) => (
            <Pressable
              key={t}
              accessibilityRole="button"
              accessibilityLabel={`Add tag ${t}`}
              onPress={() => add(t)}
              className="flex-row items-center gap-1 rounded-full border border-border px-3 py-1.5 active:opacity-70 dark:border-border-dark">
              <Icon name="add" size={14} color={palette.muted} />
              <Text className="text-sm text-muted dark:text-muted-dark">{t}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** The tags with what's typed but not yet added, as Save keeps them. Pure. */
export function tagsWithTyped(tags: string[], typed: string): string[] {
  return typed.trim() ? withTag(tags, typed) : tags;
}
