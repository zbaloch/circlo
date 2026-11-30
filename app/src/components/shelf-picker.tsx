import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Button } from '@/components/form';
import { ChoiceChips, Sheet } from '@/components/sheet';
import { ShelfCover } from '@/components/shelf-ui';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text, TextInput } from '@/components/ui/text';
import { bylineLine, kindInfo, searchShelf, SHELF_KINDS, type ShelfKind, type ShelfPick, type ShelfResult } from '@/lib/shelf';
import { usePalette } from '@/theme/use-palette';

/** How long typing pauses before Circlo searches. */
export const SEARCH_AFTER_MS = 400;

type Found = { query: string; searchable: boolean; results: ShelfResult[]; failed?: boolean };

/**
 * Pick something for the Shelf: a kind, then search its catalogue (through Circlo's server) or add it by name. Used
 * by the Shelf page's Add and the composer's Shelf button.
 */
export function ShelfPicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (pick: ShelfPick) => void }) {
  const palette = usePalette();
  const [kind, setKind] = useState<ShelfKind>('book');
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

  // Results are shown only for the words they answer (found.query === q), so short or changed words need no clearing.
  const q = query.trim();
  useEffect(() => {
    if ([...q].length < 2) return;
    const id = ++latest.current;
    const timer = setTimeout(() => {
      searchShelf(kind, q).then(
        (r) => {
          if (id === latest.current) setFound({ query: q, ...r });
        },
        () => {
          if (id === latest.current) setFound({ query: q, searchable: false, results: [], failed: true });
        },
      );
    }, SEARCH_AFTER_MS);
    return () => clearTimeout(timer);
  }, [kind, q]);

  const info = kindInfo(kind);
  const pickResult = (r: ShelfResult) => choose({ kind, source: r.source, sourceId: r.sourceId, title: r.title, byline: r.byline, year: r.year, cover: r.cover });
  const year = typing ? Number(typing.year) : NaN;
  const yearOk = !typing?.year.trim() || (Number.isInteger(year) && year >= 1 && year <= 2100);

  return (
    <Sheet visible={visible} title={typing ? `Add ${info.a} by name` : 'Add to Shelf'} onClose={close}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-3 px-5 pb-2">
        {typing ? (
          <View className="gap-3">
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
                  onPress={() =>
                    choose({ kind, title: typing.title.trim(), byline: typing.byline.trim() || null, year: typing.year.trim() ? year : null })
                  }
                />
              </View>
            </View>
          </View>
        ) : (
          <>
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
            </View>
            {[...q].length >= 2 && (!found || found.query !== q) ? <Spinner className="py-4" /> : null}
            {found && found.query === q && !found.searchable ? (
              <Text className="text-sm text-muted dark:text-muted-dark">
                {found.failed ? 'Couldn’t search right now.' : `Search isn’t available for ${info.plural} yet.`} You can add it by name.
              </Text>
            ) : null}
            {found && found.query === q
              ? found.results.map((r) => (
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
                      {bylineLine(r) ? <Text numberOfLines={1} className="text-sm text-muted dark:text-muted-dark">{bylineLine(r)}</Text> : null}
                    </View>
                  </Pressable>
                ))
              : null}
            {found && found.query === q && found.searchable && found.results.length === 0 ? (
              <Text className="text-sm text-muted dark:text-muted-dark">Nothing found.</Text>
            ) : null}
            {/* Adding by name follows every finished search, below its results, since what they're after may not be
                among them; before a search it isn't offered (owner 2026-11-30). */}
            {found && found.query === q ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setTyping({ title: q, byline: '', year: '' })}
                className="flex-row items-center gap-2 py-2 active:opacity-60">
                <Icon name="add" size={18} color={palette.primary} />
                <Text className="text-base font-semibold text-primary dark:text-primary-dark">
                  {found.results.length ? `Not here? Add “${q}” by name` : `Add “${q}” by name`}
                </Text>
              </Pressable>
            ) : null}
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}
