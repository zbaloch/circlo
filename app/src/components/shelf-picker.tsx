import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { Button } from '@/components/form';
import { ChoiceChips, Sheet } from '@/components/sheet';
import { CoverTile } from '@/components/shelf-ui';
import { Icon } from '@/components/ui/icon';
import { Text, TextInput } from '@/components/ui/text';
import {
  bookmarkAddress,
  bylineLine,
  fetchBookmarkPreview,
  findOnShelf,
  kindInfo,
  pickFromEntry,
  POSTABLE_KINDS,
  searchShelf,
  SHELF_KINDS,
  type BookmarkPreview,
  stateWords,
  type ShelfEntry,
  type ShelfKind,
  type ShelfPick,
  type ShelfResult,
  type ShelfState,
} from '@/lib/shelf';
import type { PickedMedia } from '@/lib/media';
import { pickPhoto } from '@/lib/pick-photo';
import { PasteImageButton, PasteListener } from '@/components/paste-image';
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
export function ShelfPicker({ visible, onClose, onPick, initialKind, mine = [], onExisting, bookmarks = false }: {
  visible: boolean;
  onClose: () => void;
  /** Something to add, or (from my Shelf, with its `itemId`) something already there, in its current state. */
  onPick: (pick: ShelfPick, state?: ShelfState) => void;
  /** The kind it opens on (the Shelf's tab, or what was added last). Without it, the kind used last time. */
  initialKind?: ShelfKind;
  /** My Shelf, so what's already there is marked ("On your Shelf · Reading") and not added again. */
  mine?: ShelfEntry[];
  /** What tapping something already on my Shelf does (the Shelf page opens it); otherwise it's picked as it is. */
  onExisting?: (entry: ShelfEntry) => void;
  /** Bookmarks too (the Shelf page); a post is never about one. */
  bookmarks?: boolean;
}) {
  const palette = usePalette();
  const kinds = bookmarks ? SHELF_KINDS : POSTABLE_KINDS;
  const [kind, setKind] = useState<ShelfKind>(initialKind ?? 'book');
  // Each time it opens, start on `initialKind` (set as it renders open, so the first frame is already right).
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible && initialKind) setKind(kinds.some((k) => k.kind === initialKind) ? initialKind : 'book');
  }
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [typing, setTyping] = useState<{ title: string; byline: string; year: string; photo: PickedMedia | null } | null>(null);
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
    // Already on my Shelf: open it (or pick it as it is) instead of adding it again (owner 2026-12-01).
    const have = findOnShelf(mine, pick.kind, pick);
    reset();
    if (!have) onPick(pick);
    else if (onExisting) onExisting(have);
    else onPick(pickFromEntry(have), have.state);
  };

  const q = query.trim();
  const searching = kind !== 'bookmark' && [...q].length >= 2;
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
  const pickResult = (r: ShelfResult) =>
    choose({ kind, source: r.source, sourceId: r.sourceId, title: r.title, byline: r.byline, year: r.year, cover: r.cover, coverCredit: r.coverCredit });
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
          {/* Optional: my own photo of it (owner 2026-12-01). */}
          {typing.photo ? (
            <View className="flex-row items-center gap-3">
              <Image source={{ uri: typing.photo.uri }} contentFit="cover" className="h-20 w-20 rounded-lg" accessibilityIgnoresInvertColors />
              <Pressable accessibilityRole="button" onPress={() => setTyping({ ...typing, photo: null })} className="py-2 active:opacity-60">
                <Text className="text-base font-semibold text-danger dark:text-danger-dark">Remove photo</Text>
              </Pressable>
            </View>
          ) : (
            // From the library, or pasted (a Paste button while the clipboard holds an image; Ctrl/Cmd+V on the web).
            <View className="flex-row items-center gap-3">
              <PasteListener onImages={(m) => m[0] && setTyping((t) => (t ? { ...t, photo: m[0] } : t))} />
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  pickPhoto().then(
                    (photo) => {
                      if (photo) setTyping((t) => (t ? { ...t, photo } : t));
                    },
                    () => {},
                  )
                }
                className="flex-row items-center gap-2 py-1 active:opacity-60">
                <Icon name="image-outline" size={20} color={palette.primary} />
                <Text className="text-base font-semibold text-primary dark:text-primary-dark">Add a photo (optional)</Text>
              </Pressable>
              <PasteImageButton
                onImages={(m) => m[0] && setTyping((t) => (t ? { ...t, photo: m[0] } : t))}
                className="h-9 w-9 items-center justify-center"
              />
            </View>
          )}
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button label="Back" variant="outline" onPress={() => setTyping(null)} />
            </View>
            <View className="flex-1">
              <Button
                label="Use this"
                disabled={!typing.title.trim() || !yearOk}
                onPress={() =>
                  choose({
                    kind,
                    title: typing.title.trim(),
                    byline: typing.byline.trim() || null,
                    year: typing.year.trim() ? year : null,
                    ...(typing.photo ? { photo: typing.photo } : {}),
                  })
                }
              />
            </View>
          </View>
        </ScrollView>
      ) : (
        <>
          {/* Pinned: the kinds and the search field never move. */}
          <View className="gap-3 px-5 pb-3">
            <ChoiceChips label="Kind" options={kinds.map((k) => ({ value: k.kind, label: k.label }))} selected={kind} onSelect={setKind} />
            {kind === 'bookmark' ? null : (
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
            )}
          </View>
          {kind === 'bookmark' ? (
            <BookmarkFinder mine={mine} onPick={choose} />
          ) : (
          /* Only this part scrolls, and it's what shrinks when the keyboard opens. */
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
            {/* Results as large covers, three across, like a Shelf (the same tile). */}
            <View className={`-mx-1.5 flex-row flex-wrap items-start ${loading ? 'opacity-50' : ''}`}>
              {(shown?.results ?? []).map((r) => (
                <ResultTile key={`${r.source}:${r.sourceId}`} result={r} kind={kind} have={findOnShelf(mine, kind, r)} onPress={() => pickResult(r)} />
              ))}
            </View>
            {/* Adding by name follows every finished search, below its results, since what they're after may not be
                among them; before a search it isn't offered (owner 2026-11-30). */}
            {fresh ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setTyping({ title: q, byline: '', year: '', photo: null })}
                className="flex-row items-center gap-2 py-2 active:opacity-60">
                <Icon name="add" size={18} color={palette.primary} />
                <Text className="text-base font-semibold text-primary dark:text-primary-dark">
                  {fresh.results.length ? `Not here? Add “${q}” by name` : `Add “${q}” by name`}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
          )}
        </>
      )}
    </Sheet>
  );
}

/** A search result as a cover; one already on my Shelf says so on the cover, with its state. */
function ResultTile({ result, kind, have, onPress }: { result: ShelfResult; kind: ShelfKind; have?: ShelfEntry; onPress: () => void }) {
  const line = bylineLine(result);
  const on = have ? `On your Shelf · ${stateWords(have.kind, have.state)}` : undefined;
  return (
    <CoverTile
      card={{ ...result, kind }}
      label={`${result.title}${line ? `, ${line}` : ''}${on ? `, ${on}` : ''}`}
      badge={on}
      onPress={onPress}
    />
  );
}

/**
 * A bookmark to save (owner 2026-12-09): a link typed or pasted, and its page's preview (title, picture, its line
 * about itself) as the server reads it. Tapping the preview picks it; one already on my Shelf says so.
 */
function BookmarkFinder({ mine, onPick }: { mine: ShelfEntry[]; onPick: (pick: ShelfPick) => void }) {
  const palette = usePalette();
  const [text, setText] = useState('');
  const [got, setGot] = useState<{ url: string; preview: BookmarkPreview | null } | null>(null);
  const url = bookmarkAddress(text);
  const latest = useRef(0);
  useEffect(() => {
    if (!url) return;
    const id = ++latest.current;
    const timer = setTimeout(() => {
      fetchBookmarkPreview(url).then(
        (preview) => {
          if (id === latest.current) setGot({ url, preview });
        },
        () => {
          if (id === latest.current) setGot({ url, preview: null });
        },
      );
    }, SEARCH_AFTER_MS);
    return () => clearTimeout(timer);
  }, [url]);
  const shown = url && got?.url === url ? got : null;
  const preview = shown?.preview ?? null;
  const have = url ? findOnShelf(mine, 'bookmark', { title: '', url }) : undefined;
  const pick = () => {
    if (url && preview) onPick({ kind: 'bookmark', title: preview.title, url, description: preview.description, cover: preview.image });
  };
  return (
    <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-3 px-5 pb-4">
      <View className="flex-row items-center gap-2 rounded-xl border border-border px-3 dark:border-border-dark">
        <Icon name="link-outline" size={18} color={palette.muted} />
        <TextInput
          accessibilityLabel="Link"
          autoFocus
          placeholder="Paste or type a link"
          placeholderTextColor={palette.muted}
          value={text}
          onChangeText={setText}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
          className="flex-1 py-2.5 text-base text-ink dark:text-ink-dark"
        />
        {url && !shown ? <ActivityIndicator testID="bookmark-loading" size="small" color={palette.muted} /> : null}
      </View>
      {text.trim() && !url ? <Text className="text-sm text-muted dark:text-muted-dark">That doesn’t look like a link.</Text> : null}
      {shown && !preview ? <Text className="text-sm text-muted dark:text-muted-dark">Couldn’t look at that link right now. Try again.</Text> : null}
      {preview ? (
        <>
          <View className="-mx-1.5 flex-row">
            <CoverTile
              card={{ kind: 'bookmark', cover: preview.image, title: preview.title, byline: null, year: null }}
              line={preview.description ?? ''}
              label={`${preview.title}${have ? ', already on your Shelf' : ''}`}
              badge={have ? 'On your Shelf' : undefined}
              onPress={pick}
            />
          </View>
          <Button label={have ? 'Open it' : 'Use this'} onPress={pick} />
        </>
      ) : null}
    </ScrollView>
  );
}
