import { useState } from 'react';
import { View } from 'react-native';

import { ApiError } from '@/api/client';
import { Sheet } from '@/components/sheet';
import { Button, ErrorText } from '@/components/form';
import { Text, TextInput } from '@/components/ui/text';
import { detailsProblem, editShelfItemDetails, kindInfo, type ShelfEntry } from '@/lib/shelf';
import { usePalette } from '@/theme/use-palette';

const FIELD = 'rounded-xl border border-border px-3 py-2.5 text-base text-ink dark:border-border-dark dark:text-ink-dark';

/**
 * "Edit details" for something I added to my Shelf by name (owner 2026-12-08): its title, byline and year, as typed
 * when adding it. Catalogue entries don't offer it. Posts about it keep what they said when posted.
 */
export function EditShelfDetailsSheet({ entry, onClose, onSaved }: { entry: ShelfEntry; onClose: () => void; onSaved: (e: ShelfEntry) => void }) {
  const palette = usePalette();
  const info = kindInfo(entry.kind);
  // A bookmark has only its title (its page's, or mine).
  const bookmark = entry.kind === 'bookmark';
  // Mounted fresh each time it opens, so it starts from the item's details.
  const [d, setD] = useState({ title: entry.title, byline: entry.byline ?? '', year: entry.year ? String(entry.year) : '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const problem = detailsProblem(d);
  const unchanged = d.title.trim() === entry.title && d.byline.trim() === (entry.byline ?? '') && d.year.trim() === (entry.year ? String(entry.year) : '');

  const save = async () => {
    if (problem || unchanged || !entry.itemId) return;
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await editShelfItemDetails(entry.itemId, d));
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'already_on_shelf'
          ? `There’s already ${info.a} called ${d.title.trim()} on your Shelf.`
          : 'Couldn’t save it. Check your connection and try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible onClose={onClose} title="Edit details">
      <View className="gap-3 px-5 pb-2">
        <TextInput accessibilityLabel="Title" autoFocus placeholder="Title" placeholderTextColor={palette.muted} value={d.title} onChangeText={(title) => setD({ ...d, title })} className={FIELD} />
        {bookmark ? null : (
          <>
        <TextInput
          accessibilityLabel={info.byline}
          placeholder={`${info.byline} (optional)`}
          placeholderTextColor={palette.muted}
          value={d.byline}
          onChangeText={(byline) => setD({ ...d, byline })}
          className={FIELD}
        />
        <TextInput
          accessibilityLabel="Year"
          placeholder="Year (optional)"
          placeholderTextColor={palette.muted}
          keyboardType="number-pad"
          maxLength={4}
          value={d.year}
          onChangeText={(y) => setD({ ...d, year: y.replace(/\D/g, '') })}
          className={FIELD}
        />
          </>
        )}
        {entry.postId ? <Text className="text-sm text-muted dark:text-muted-dark">Posts about it keep what they said when you posted them.</Text> : null}
        <ErrorText>{error ?? (d.title.trim() || d.year ? (problem ?? undefined) : undefined)}</ErrorText>
        <Button label="Save" loading={busy} disabled={!!problem || unchanged} onPress={save} />
      </View>
    </Sheet>
  );
}
