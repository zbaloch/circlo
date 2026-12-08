import { router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { Button } from '@/components/form';
import { IconButton } from '@/components/icon-button';
import { Screen } from '@/components/screen';
import { Sheet } from '@/components/sheet';
import { EditShelfDetailsSheet } from '@/components/edit-shelf-details-sheet';
import { ShelfPicker } from '@/components/shelf-picker';
import { CoverCredit, ShelfAudienceRow, ShelfFactsRow, ShelfFilterChips, ShelfGrid, ShelfPostCard, StateChips } from '@/components/shelf-ui';
import { loadAddressBook, type AddressBook } from '@/lib/addressbook';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text } from '@/components/ui/text';
import { showAlert } from '@/lib/dialog';
import { useSession } from '@/lib/session';
import {
  addToShelf,
  fetchShelf,
  canEditDetails,
  moveShelfItem,
  pickCard,
  pickFromEntry,
  removeShelfItem,
  audienceOf,
  setShelfItemAudience,
  SHELF_EVERYONE,
  type ShelfAudience,
  setShelfItemPhoto,
  defaultState,
  type ShelfEntry,
  type ShelfFilter,
  type ShelfStateFilter,
  type ShelfKind,
  type ShelfPick,
  type ShelfState,
} from '@/lib/shelf';
import { pickPhoto } from '@/lib/pick-photo';
import type { PickedMedia } from '@/lib/media';
import { PasteImageButton, PasteListener } from '@/components/paste-image';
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
  const [stateFilter, setStateFilter] = useState<ShelfStateFilter>('all');
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState<{ pick: ShelfPick; state: ShelfState; audience: ShelfAudience } | null>(null);
  // My circles, for who sees an item.
  const [book, setBook] = useState<AddressBook | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<ShelfEntry | null>(null);
  // Something I added by name whose title, byline and year I'm changing (owner 2026-12-08).
  const [editing, setEditing] = useState<ShelfEntry | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    if (!account) return;
    loadAddressBook(account).then(setBook, () => {});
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
      const entry = await addToShelf(adding.pick, adding.state, adding.audience);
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

  const showTo = (e: ShelfEntry, audience: ShelfAudience) => {
    if (!e.itemId) return;
    const onlyMe = audience.kind === 'onlyMe';
    setOpen({ ...e, audience, onlyMe });
    setEntries((all) => (all ?? []).map((x) => (x.itemId === e.itemId ? { ...x, audience, onlyMe } : x)));
    setShelfItemAudience(e.itemId, audience).catch(() => {
      showToast('Couldn’t change it. Try again.');
      load();
    });
  };

  // Add, change (`pick`) or take off (not `pick`) my own photo of an item without a catalogue cover.
  const photo = async (e: ShelfEntry, pick: boolean, pasted?: PickedMedia) => {
    if (!e.itemId) return;
    const chosen = pasted ?? (pick ? await pickPhoto().catch(() => null) : null);
    if (pick && !chosen) return;
    try {
      const updated = await setShelfItemPhoto(e.itemId, chosen);
      replace(updated);
      setOpen(updated);
    } catch {
      showToast('Couldn’t change the photo. Try again.');
    }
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
          <ShelfFilterChips value={filter} onChange={setFilter} state={stateFilter} onStateChange={setStateFilter} />
          <ShelfGrid
            entries={entries}
            filter={filter}
            state={stateFilter}
            own
            empty="Nothing here yet."
            onPress={(e) => () => setOpen(e)}
            onSeeAll={(kind) => {
              setFilter(kind);
              setStateFilter('all');
            }}
          />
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
          setAdding({ pick, state: defaultState(pick.kind, 'now'), audience: SHELF_EVERYONE });
        }}
      />

      <Sheet visible={!!adding} title="Add to Shelf" onClose={() => setAdding(null)}>
        {adding ? (
          <View className="gap-4 px-5 pb-2">
            <ShelfPostCard card={pickCard(adding.pick, adding.state)} />
            <ShelfFactsRow entry={adding.pick} />
            <StateChips kind={adding.pick.kind} selected={adding.state} onSelect={(state) => setAdding({ ...adding, state })} />
            <ShelfAudienceRow book={book} value={adding.audience} onChange={(audience) => setAdding({ ...adding, audience })} />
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
            <ShelfFactsRow entry={open} className="pb-2" />
            <StateChips kind={open.kind} selected={open.state} onSelect={(state) => move(open, state)} />
            {open.coverCredit ? (
              <View className="pt-2">
                <CoverCredit credit={open.coverCredit} />
              </View>
            ) : null}
            <View className="h-3" />
            <ShelfAudienceRow book={book} value={audienceOf(open)} onChange={(audience) => showTo(open, audience)} />
            {canEditDetails(open) ? (
              <SheetRow
                icon="create-outline"
                label="Edit details"
                onPress={() => {
                  setOpen(null);
                  setEditing(open);
                }}
              />
            ) : null}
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
            {/* My own photo, for something without a catalogue cover. */}
            {!open.cover || open.ownPhoto ? (
              // From the library, or pasted (a Paste button while the clipboard holds an image; Ctrl/Cmd+V on the web).
              <View className="flex-row items-center">
                <PasteListener onImages={(m) => m[0] && void photo(open, true, m[0])} />
                <View className="flex-1">
                  <SheetRow icon="image-outline" label={open.ownPhoto ? 'Change photo' : 'Add a photo'} onPress={() => photo(open, true)} />
                </View>
                <PasteImageButton onImages={(m) => m[0] && void photo(open, true, m[0])} className="h-9 w-9 items-center justify-center" />
              </View>
            ) : null}
            {open.ownPhoto ? <SheetRow icon="close" label="Remove photo" onPress={() => photo(open, false)} /> : null}
            <SheetRow icon="trash-outline" label="Remove from Shelf" danger onPress={() => remove(open)} />
          </View>
        ) : null}
      </Sheet>

      {editing ? (
        <EditShelfDetailsSheet
          entry={editing}
          onClose={() => {
            setEditing(null);
            setOpen(editing);
          }}
          onSaved={(updated) => {
            replace(updated);
            setEditing(null);
            setOpen(updated);
            showToast('Saved');
          }}
        />
      ) : null}
    </Screen>
  );
}

function SheetRow({ icon, label, danger, onPress }: {
  icon: 'create-outline' | 'pencil-outline' | 'chatbubble-outline' | 'trash-outline' | 'image-outline' | 'close';
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  const palette = usePalette();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="flex-row items-center gap-3 py-3 active:opacity-60">
      <Icon name={icon} size={22} color={danger ? palette.danger : palette.ink} />
      <Text className={`text-base ${danger ? 'text-danger dark:text-danger-dark' : 'text-ink dark:text-ink-dark'}`}>{label}</Text>
    </Pressable>
  );
}
