import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/form';
import { Sheet } from '@/components/sheet';
import { ShelfAudienceRow, ShelfFactsRow, ShelfPostCard, StateChips } from '@/components/shelf-ui';
import type { AddressBook } from '@/lib/addressbook';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { copyToShelf, defaultState, findOnShelf, SHELF_EVERYONE, stateWords, type ShelfAudience, type ShelfEntry, type ShelfState } from '@/lib/shelf';
import { showToast } from '@/lib/toast';
import { usePalette } from '@/theme/use-palette';

/**
 * Something on someone else's Shelf (owner 2026-12-01): what it is and where they are with it, their post about it, and
 * whether it's on my Shelf too. If it isn't, I can add it to mine (a copy of their item, its cover too) in the state
 * I choose, Only me if I like.
 */
export function TheirShelfSheet({ entry, owner, mine, book, onClose, onAdded }: {
  entry: ShelfEntry | null;
  /** Whose Shelf it is, for "See Sara's post". */
  owner: string;
  /** My own Shelf, to say whether I have it already. */
  mine: ShelfEntry[];
  /** My circles, for who sees it on my Shelf. */
  book: AddressBook | null;
  onClose: () => void;
  onAdded: (mine: ShelfEntry) => void;
}) {
  const palette = usePalette();
  const [state, setState] = useState<ShelfState>('want');
  const [audience, setAudience] = useState<ShelfAudience>(SHELF_EVERYONE);
  const [busy, setBusy] = useState(false);
  // Each opening starts on Want to, shown to my connections.
  const [shown, setShown] = useState<ShelfEntry | null>(null);
  if (entry !== shown) {
    setShown(entry);
    setState(entry ? defaultState(entry.kind, 'want') : 'want');
    setAudience(SHELF_EVERYONE);
  }
  const have = entry ? findOnShelf(mine, entry.kind, entry) : undefined;

  const add = async () => {
    if (!entry) return;
    setBusy(true);
    try {
      onAdded(await copyToShelf(entry, state, audience));
      showToast('Added to your Shelf');
    } catch {
      showToast('Couldn’t add it. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={!!entry} title={entry?.title ?? ''} onClose={onClose}>
      {entry ? (
        <View className="gap-3 px-5 pb-2">
          <ShelfPostCard card={entry} />
          <ShelfFactsRow entry={entry} />
          {entry.postId ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                router.push(`/post/${entry.postId}`);
              }}
              className="flex-row items-center gap-3 py-1 active:opacity-60">
              <Icon name="chatbubble-outline" size={20} color={palette.ink} />
              <Text className="text-base text-ink dark:text-ink-dark">{`See ${owner}’s post`}</Text>
            </Pressable>
          ) : null}
          {have ? (
            <View testID="on-my-shelf" className="flex-row items-center gap-2 rounded-xl bg-surface-raised px-3 py-2.5 dark:bg-surface-raised-dark">
              <Icon name="checkmark-circle" size={18} color={palette.primary} />
              <Text className="flex-1 text-base text-ink dark:text-ink-dark">{`On your Shelf · ${stateWords(have.kind, have.state)}`}</Text>
            </View>
          ) : (
            <>
              <Text className="pt-1 text-base font-semibold text-ink dark:text-ink-dark">Add to your Shelf</Text>
              <StateChips kind={entry.kind} selected={state} onSelect={setState} />
              <ShelfAudienceRow book={book} value={audience} onChange={setAudience} />
              <Button label="Add to my Shelf" loading={busy} onPress={add} />
            </>
          )}
        </View>
      ) : null}
    </Sheet>
  );
}
