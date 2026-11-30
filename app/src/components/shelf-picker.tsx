import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { Button } from '@/components/form';
import { ChoiceChips, Sheet } from '@/components/sheet';
import { ShelfCover } from '@/components/shelf-ui';
import { Icon } from '@/components/ui/icon';
import { Text, TextInput } from '@/components/ui/text';
import { bylineLine, kindInfo, searchShelf, SHELF_KINDS, type ShelfKind, type ShelfPick, type ShelfResult } from '@/lib/shelf';
import { usePalette } from '@/theme/use-palette';

/** How long typing pauses before Circlo searches. */
export const SEARCH_AFTER_MS = 400;

type Found = { kind: ShelfKind; query: string; searchable: boolean; results: ShelfResult[]; failed?: boolean };

/**
 * Pick something for the Shelf: a kind, then search its catalogue (through Circlo's server) or add it by name. Used
 * by the Shelf page's Add and the composer's Shelf button.
 *
 * Steady while searching (owner 2026-11-30: the field moved up and down as results loaded): the sheet has a fixed
 * height with the kinds and the search field pinned at its top, only the results scroll, and the last results stay
 * (faded) until the next ones arrive, with a small spinner inside the field instead of a block that changes height.
 */
export function ShelfPicker({ visible, onClose, onPick, initialKind }: {
  visible: boolean;
  onClose: () => void;
  onPick: (pick: ShelfPick) => void;
  /** The kind it opens on (the Shelf's tab, or what was added last). Without it, the kind used last time. */
  initialKind?: ShelfKind;
}) {
  const palette = usePalette();
  const [kind, setKind] = useState<ShelfKind>(initialKind ?? 'book');
  // Each time it opens, start on `initialKind` (set as it renders open, so the first frame is already right).
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible && initialKind) setKind(initialKind);
  }
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [typing, setTyping] = useState<{ title: string; byline: string; year: string } | null>(null);
  const latest = useRef(0);

  // Each opening starts afresh.
  const reset = () => {
    setQuery('');
    setFound(null);
    setTyping(null);
  };
  const close = () => {
    reset();
    onClose();
  };
  const choose = (pick: ShelfPick) => {
    reset();
    onPick(pick);
  };

  const q = query.trim();
  const searching = [...q].length >= 2;
  useEffect(() => {
    if (!searching) return;
    const id = ++latest.current;
    const timer = setTimeout(() => {
      searchShelf(kind, q).then(
        (r) => {
          if (id === latest.current) setFound({ kind, query: q, ...r });
        },
        () => {
          if (id === latest.current) setFound({ kind, query: q, searchable: false, results: [], failed: true });
        },
      );
    }, SEARCH_AFTER_MS);
    return () => clearTimeout(timer);
  }, [kind, q, searching]);

  // `fresh`: the answer to exactly these words. While the next one loads, the last answer for this kind stays, faded.
  const shown = searching && found?.kind === kind ? found : null;
  const fresh = shown?.query === q ? shown : null;
  const loading = searching && !fresh;

  const info = kindInfo(kind);
  const pickResult = (r: ShelfResult) => choose({ kind, source: r.source, sourceId: r.sourceId, title: r.title, byline: r.byline, year: r.year, cover: r.cover });
  const year = typing ? Number(typing.year) : NaN;
  const yearOk = !typing?.year.trim() || (Number.isInteger(year) && year >= 1 && year <= 2100);

  return (
    <Sheet visible={visible} tall title={typing ? `Add ${info.a} by name` : 'Add to Shelf'} onClose={close}>
      {typing ? (
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-3 px-5 pb-2">
          <TextInput
            accessibilityLabel="Title"
            autoFocus
            placeholder="Title"
            placeholderTextColor={palette.muted}
            value={typing.title}
            onChangeText={(title) => setTyping({ ...typing, title })}
            className="rounded-xl border border-border px-3 py-2.5 text-base text-ink dark:border-border-dark dark:text-ink-dark"
          />
          <TextInput
            accessibilityLabel={info.byline}
            placeholder={`${info.byline} (optional)`}
            placeholderTextColor={palette.muted}
            value={typing.byline}
            onChangeText={(byline) => setTyping({ ...typing, byline })}
            className="rounded-xl border border-border px-3 py-2.5 text-base text-ink dark:border-border-dark dark:text-ink-dark"
          />
          <TextInput
            accessibilityLabel="Year"
            placeholder="Year (optional)"
            placeholderTextColor={palette.muted}
            keyboardType="number-pad"
            maxLength={4}
            value={typing.year}
            onChangeText={(y) => setTyping({ ...typing, year: y.replace(/\D/g, '') })}
            className="rounded-xl border border-border px-3 py-2.5 text-base text-ink dark:border-border-dark dark:text-ink-dark"
          />
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button label="Back" variant="outline" onPress={() => setTyping(null)} />
            </View>
            <View className="flex-1">
              <Button
                label="Use this"
                disabled={!typing.title.trim() || !yearOk}
                onPress={() => choose({ kind, title: typing.title.trim(), byline: typing.byline.trim() || null, year: typing.year.trim() ? year : null })}
              />
            </View>
          </View>
        </ScrollView>
      ) : (
        <>
          {/* Pinned: the kinds and the search field never move. */}
          <View className="gap-3 px-5 pb-3">
            <ChoiceChips label="Kind" options={SHELF_KINDS.map((k) => ({ value: k.kind, label: k.label }))} selected={kind} onSelect={setKind} />
            <View className="flex-row items-center gap-2 rounded-xl border border-border px-3 dark:border-border-dark">
              <Icon name="search" size={18} color={palette.muted} />
              <TextInput
                accessibilityLabel={`Search for ${info.a}`}
                autoFocus
                placeholder={`Search for ${info.a}`}
                placeholderTextColor={palette.muted}
                value={query}
                onChangeText={setQuery}
                returnKeyType="search"
                className="flex-1 py-2.5 text-base text-ink dark:text-ink-dark"
              />
              {loading ? <ActivityIndicator testID="shelf-searching" size="small" color={palette.muted} /> : null}
            </View>
          </View>
          {/* Only this part scrolls, and it's what shrinks when the keyboard opens. */}
          <ScrollView
            className="flex-1 border-t border-border dark:border-border-dark"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerClassName="gap-1 px-5 pb-4 pt-2">
            {fresh && !fresh.searchable ? (
              <Text className="py-2 text-sm text-muted dark:text-muted-dark">
                {fresh.failed ? 'Couldn’t search right now.' : `Search isn’t available for ${info.plural} yet.`} You can add it by name.
              </Text>
            ) : null}
            {fresh && fresh.searchable && fresh.results.length === 0 ? (
              <Text className="py-2 text-sm text-muted dark:text-muted-dark">Nothing found.</Text>
            ) : null}
            <View className={loading ? 'opacity-50' : ''}>
              {(shown?.results ?? []).map((r) => (
                <Pressable
                  key={`${r.source}:${r.sourceId}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${r.title}${bylineLine(r) ? `, ${bylineLine(r)}` : ''}`}
                  onPress={() => pickResult(r)}
                  className="flex-row items-center gap-3 rounded-xl py-1.5 active:bg-surface-raised dark:active:bg-surface-raised-dark">
                  <ShelfCover card={{ kind, cover: r.cover }} size="sm" />
                  <View className="flex-1">
                    <Text numberOfLines={2} className="text-base font-semibold text-ink dark:text-ink-dark">
                      {r.title}
                    </Text>
                    {bylineLine(r) ? (
                      <Text numberOfLines={1} className="text-sm text-muted dark:text-muted-dark">
                        {bylineLine(r)}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
            {/* Adding by name follows every finished search, below its results, since what they're after may not be
                among them; before a search it isn't offered (owner 2026-11-30). */}
            {fresh ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setTyping({ title: q, byline: '', year: '' })}
                className="flex-row items-center gap-2 py-2 active:opacity-60">
                <Icon name="add" size={18} color={palette.primary} />
                <Text className="text-base font-semibold text-primary dark:text-primary-dark">
                  {fresh.results.length ? `Not here? Add “${q}” by name` : `Add “${q}” by name`}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </>
      )}
    </Sheet>
  );
}
