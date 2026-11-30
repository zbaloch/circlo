import { router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { Button } from '@/components/form';
import { IconButton } from '@/components/icon-button';
import { Screen } from '@/components/screen';
import { ChoiceChips, Sheet } from '@/components/sheet';
import { ShelfPicker } from '@/components/shelf-picker';
import { ShelfHeading, ShelfPostCard, ShelfRow } from '@/components/shelf-ui';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text } from '@/components/ui/text';
import { showAlert } from '@/lib/dialog';
import { useSession } from '@/lib/session';
import {
  addToShelf,
  fetchShelf,
  moveShelfItem,
  pickFromEntry,
  removeShelfItem,
  SHELF_FILTERS,
  shelfSections,
  stateChoices,
  type ShelfEntry,
  type ShelfFilter,
  type ShelfKind,
  type ShelfPick,
  type ShelfState,
} from '@/lib/shelf';
import { showToast } from '@/lib/toast';
import { usePalette } from '@/theme/use-palette';

type Row = { key: string; heading?: string; entry?: ShelfEntry };

/** Opens the composer with this item attached ("Post about it"). */
function postAbout(pick: ShelfPick, state: ShelfState) {
  router.push({ pathname: '/compose', params: { shelf: JSON.stringify({ pick, state }) } });
}

/**
 * My Shelf (PLAN.md "Shelf"): what I'm reading, watching, listening to and playing, what I want to, and what I've
 * finished. Only I see it; friends see an item when I post about it, through that post's audience. Add (＋) searches
 * the catalogues or takes a title; an entry's sheet moves it, posts about it, opens its post, or removes it.
 */
export default function ShelfScreen() {
  const session = useSession();
  const account = session.status === 'signedIn' ? session.account : null;
  const navigation = useNavigation();
  const palette = usePalette();
  const [entries, setEntries] = useState<ShelfEntry[] | null>(null);
  const [filter, setFilter] = useState<ShelfFilter>('all');
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState<{ pick: ShelfPick; state: ShelfState } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<ShelfEntry | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    if (!account) return;
    fetchShelf(account, account.userId).then(
      (e) => {
        setEntries(e);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, [account]);
  useFocusEffect(load);

  useEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <IconButton accessibilityLabel="Add to Shelf" className="mr-2" onPress={() => setPicking(true)}>
          <Icon name="add" size={24} color={palette.ink} />
        </IconButton>
      ),
    });
  }, [navigation, palette.ink]);

  const replace = (e: ShelfEntry) => setEntries((all) => [e, ...(all ?? []).filter((x) => x.itemId !== e.itemId)]);

  const add = async (thenPost: boolean) => {
    if (!adding) return;
    setBusy(true);
    try {
      const entry = await addToShelf(adding.pick, adding.state);
      replace(entry);
      setAdding(null);
      if (thenPost) postAbout(pickFromEntry(entry), entry.state);
      else showToast('Added to your Shelf');
    } catch {
      showToast('Couldn’t add it. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const move = (e: ShelfEntry, state: ShelfState) => {
    if (!e.itemId || state === e.state) return;
    setOpen({ ...e, state });
    moveShelfItem(e.itemId, state).then(replace, () => showToast('Couldn’t move it. Try again.'));
  };

  const remove = (e: ShelfEntry) =>
    showAlert(`Remove ${e.title}?`, e.postId ? 'Posts about it stay.' : undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          setOpen(null);
          const itemId = e.itemId;
          if (!itemId) return;
          setEntries((all) => (all ?? []).filter((x) => x.itemId !== itemId));
          removeShelfItem(itemId).catch(() => {
            showToast('Couldn’t remove it. Try again.');
            load();
          });
        },
      },
    ]);

  const sections = shelfSections(entries ?? [], filter);
  // Add opens on the tab's kind; under All, on the kind added or changed last (the newest entry), else Book.
  const addKind: ShelfKind = filter !== 'all' ? filter : (entries?.[0]?.kind ?? 'book');
  const rows: Row[] = sections.flatMap((s) => [
    { key: `h-${s.state}`, heading: s.title },
    ...s.entries.map((e) => ({ key: e.itemId ?? e.title, entry: e })),
  ]);

  if (!entries) {
    return (
      <Screen>
        {failed ? (
          <EmptyState icon="library" title="Couldn’t load your Shelf" actionLabel="Try again" onAction={load} />
        ) : (
          <Spinner className="py-10" />
        )}
      </Screen>
    );
  }

  return (
    <Screen>
      {entries.length === 0 ? (
        <EmptyState
          icon="library"
          title="Your Shelf"
          body="Books, films, series, albums and games you want to get to, are into now, or have finished. Only you see them until you post about one."
          actionLabel="Add something"
          onAction={() => setPicking(true)}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerClassName="pb-10"
          ListHeaderComponent={
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="px-4 pt-3">
              <ChoiceChips label="Show" options={SHELF_FILTERS} selected={filter} onSelect={setFilter} />
            </ScrollView>
          }
          ListEmptyComponent={<Text className="px-6 py-10 text-center text-muted dark:text-muted-dark">Nothing here yet.</Text>}
          renderItem={({ item }) =>
            item.heading ? <ShelfHeading title={item.heading} /> : item.entry ? <ShelfRow entry={item.entry} own onPress={() => setOpen(item.entry ?? null)} /> : null
          }
        />
      )}

      <ShelfPicker
        visible={picking}
        initialKind={addKind}
        onClose={() => setPicking(false)}
        onPick={(pick) => {
          setPicking(false);
          setAdding({ pick, state: 'now' });
        }}
      />

      <Sheet visible={!!adding} title="Add to Shelf" onClose={() => setAdding(null)}>
        {adding ? (
          <View className="gap-4 px-5 pb-2">
            <ShelfPostCard card={{ kind: adding.pick.kind, state: adding.state, title: adding.pick.title, byline: adding.pick.byline ?? null, year: adding.pick.year ?? null, cover: adding.pick.cover ?? null }} />
            <ChoiceChips label="State" options={stateChoices(adding.pick.kind)} selected={adding.state} onSelect={(state) => setAdding({ ...adding, state })} />
            <Text className="text-sm text-muted dark:text-muted-dark">Only you see your Shelf. Friends see something when you post about it.</Text>
            <View className="flex-row gap-3">
              <View className="flex-1">
                <Button label="Add and post" variant="outline" loading={busy} onPress={() => add(true)} />
              </View>
              <View className="flex-1">
                <Button label="Add to Shelf" loading={busy} onPress={() => add(false)} />
              </View>
            </View>
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={!!open} title={open?.title ?? ''} onClose={() => setOpen(null)}>
        {open ? (
          <View className="gap-1 px-5 pb-2">
            <ChoiceChips label="State" options={stateChoices(open.kind)} selected={open.state} onSelect={(state) => move(open, state)} />
            <View className="h-3" />
            <SheetRow
              icon="pencil-outline"
              label="Post about it"
              onPress={() => {
                setOpen(null);
                postAbout(pickFromEntry(open), open.state);
              }}
            />
            {open.postId ? (
              <SheetRow
                icon="chatbubble-outline"
                label="See post"
                onPress={() => {
                  setOpen(null);
                  router.push(`/post/${open.postId}`);
                }}
              />
            ) : null}
            <SheetRow icon="trash-outline" label="Remove from Shelf" danger onPress={() => remove(open)} />
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}

function SheetRow({ icon, label, danger, onPress }: { icon: 'pencil-outline' | 'chatbubble-outline' | 'trash-outline'; label: string; danger?: boolean; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="flex-row items-center gap-3 py-3 active:opacity-60">
      <Icon name={icon} size={22} color={danger ? palette.danger : palette.ink} />
      <Text className={`text-base ${danger ? 'text-danger dark:text-danger-dark' : 'text-ink dark:text-ink-dark'}`}>{label}</Text>
    </Pressable>
  );
}
