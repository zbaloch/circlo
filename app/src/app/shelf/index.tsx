import { router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { Button } from '@/components/form';
import { IconButton } from '@/components/icon-button';
import { Screen } from '@/components/screen';
import { ChoiceChips, Sheet } from '@/components/sheet';
import { ShelfPicker } from '@/components/shelf-picker';
import { CoverCredit, ShelfFilterChips, ShelfGrid, ShelfPostCard } from '@/components/shelf-ui';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text } from '@/components/ui/text';
import { Toggle } from '@/components/ui/toggle';
import { showAlert } from '@/lib/dialog';
import { useSession } from '@/lib/session';
import {
  addToShelf,
  fetchShelf,
  moveShelfItem,
  pickFromEntry,
  removeShelfItem,
  setShelfItemOnlyMe,
  stateChoices,
  type ShelfEntry,
  type ShelfFilter,
  type ShelfKind,
  type ShelfPick,
  type ShelfState,
} from '@/lib/shelf';
import { showToast } from '@/lib/toast';
import { usePalette } from '@/theme/use-palette';

/** Opens the composer with this item attached ("Post about it"). */
function postAbout(pick: ShelfPick, state: ShelfState) {
  router.push({ pathname: '/compose', params: { shelf: JSON.stringify({ pick, state }) } });
}

/**
 * My Shelf (PLAN.md "Shelf"): what I'm reading, watching, listening to and playing, what I want to, and what I've
 * finished, as covers. My connections see it, except what I mark Only me (owner 2026-12-01). Add (＋) searches the
 * catalogues or takes a title; an entry's sheet moves it, keeps it to me, posts about it, opens its post, or removes it.
 */
export default function ShelfScreen() {
  const session = useSession();
  const account = session.status === 'signedIn' ? session.account : null;
  const navigation = useNavigation();
  const palette = usePalette();
  const [entries, setEntries] = useState<ShelfEntry[] | null>(null);
  const [filter, setFilter] = useState<ShelfFilter>('all');
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState<{ pick: ShelfPick; state: ShelfState; onlyMe: boolean } | null>(null);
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
      const entry = await addToShelf(adding.pick, adding.state, adding.onlyMe);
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

  const keepToMe = (e: ShelfEntry, onlyMe: boolean) => {
    if (!e.itemId) return;
    setOpen({ ...e, onlyMe });
    setEntries((all) => (all ?? []).map((x) => (x.itemId === e.itemId ? { ...x, onlyMe } : x)));
    setShelfItemOnlyMe(e.itemId, onlyMe).catch(() => {
      showToast('Couldn’t change it. Try again.');
      load();
    });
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

  // Add opens on the tab's kind; under All, on the kind added or changed last (the newest entry), else Book.
  const addKind: ShelfKind = filter !== 'all' ? filter : (entries?.[0]?.kind ?? 'book');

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
          body="Books, films, TV series, games, albums and songs you want to get to, are into now, or have finished. Your connections see your Shelf; mark anything Only me to keep it to yourself."
          actionLabel="Add something"
          onAction={() => setPicking(true)}
        />
      ) : (
        <ScrollView contentContainerClassName="pb-10">
          <ShelfFilterChips value={filter} onChange={setFilter} />
          <ShelfGrid entries={entries} filter={filter} own empty="Nothing here yet." onPress={(e) => () => setOpen(e)} />
        </ScrollView>
      )}

      <ShelfPicker
        visible={picking}
        initialKind={addKind}
        mine={entries ?? []}
        onExisting={(e) => {
          setPicking(false);
          setOpen(e);
        }}
        onClose={() => setPicking(false)}
        onPick={(pick) => {
          setPicking(false);
          setAdding({ pick, state: 'now', onlyMe: false });
        }}
      />

      <Sheet visible={!!adding} title="Add to Shelf" onClose={() => setAdding(null)}>
        {adding ? (
          <View className="gap-4 px-5 pb-2">
            <ShelfPostCard card={{ kind: adding.pick.kind, state: adding.state, title: adding.pick.title, byline: adding.pick.byline ?? null, year: adding.pick.year ?? null, cover: adding.pick.cover ?? null, coverCredit: adding.pick.coverCredit ?? null }} />
            <ChoiceChips label="State" options={stateChoices(adding.pick.kind)} selected={adding.state} onSelect={(state) => setAdding({ ...adding, state })} />
            <OnlyMeRow value={adding.onlyMe} onChange={(onlyMe) => setAdding({ ...adding, onlyMe })} />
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
            {open.coverCredit ? (
              <View className="pt-2">
                <CoverCredit credit={open.coverCredit} />
              </View>
            ) : null}
            <View className="h-3" />
            <OnlyMeRow value={!!open.onlyMe} onChange={(onlyMe) => keepToMe(open, onlyMe)} />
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

/** Only me: kept from my connections. Off by default, so my connections see what's on my Shelf. */
function OnlyMeRow({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View className="flex-row items-center gap-3 py-2">
      <View className="flex-1">
        <Text className="text-base font-semibold text-ink dark:text-ink-dark">Only me</Text>
        <Text className="text-sm text-muted dark:text-muted-dark">
          {value ? 'Kept from your connections.' : 'Your connections see this on your Shelf.'}
        </Text>
      </View>
      <Toggle accessibilityLabel="Only me" value={value} onValueChange={onChange} />
    </View>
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
