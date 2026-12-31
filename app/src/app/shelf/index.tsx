import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { BookmarkTagsField, tagsWithTyped } from '@/components/bookmark-tags';
import { EmptyState } from '@/components/empty-state';
import { Button } from '@/components/form';
import { IconButton } from '@/components/icon-button';
import { Screen } from '@/components/screen';
import { Sheet } from '@/components/sheet';
import { EditShelfDetailsSheet } from '@/components/edit-shelf-details-sheet';
import { ShelfPicker } from '@/components/shelf-picker';
import { CoverCredit, ShelfAudienceRow, ShelfCover, ShelfFactsRow, ShelfFilterChips, ShelfGrid, ShelfPostCard, StateChips } from '@/components/shelf-ui';
import { loadAddressBook, type AddressBook } from '@/lib/addressbook';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text, TextInput } from '@/components/ui/text';
import { showAlert } from '@/lib/dialog';
import { openArticle } from '@/lib/open-article';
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
  setShelfItemTags,
  pinShelfItem,
  SHELF_EVERYONE,
  shelfTags,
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
  // Under Bookmarks, one of my tags (a list of links; owner 2026-12-09).
  const [tag, setTag] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // A bookmark also has its title (the page's, which I may change), its tags, and a tag being typed.
  const [adding, setAdding] = useState<{ pick: ShelfPick; state: ShelfState; audience: ShelfAudience; title: string; tags: string[]; typed: string } | null>(null);
  // My circles, for who sees an item.
  const [book, setBook] = useState<AddressBook | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<ShelfEntry | null>(null);
  // Something I added by name whose title, byline and year I'm changing (owner 2026-12-08).
  const [editing, setEditing] = useState<ShelfEntry | null>(null);
  // A tag typed in an open bookmark's sheet, not yet added.
  const [typedTag, setTypedTag] = useState('');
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

  // Opened from Search at an item: its sheet, once my Shelf has loaded.
  const { item } = useLocalSearchParams<{ item?: string }>();
  const [asked, setAsked] = useState<string | null>(null);
  if (item && entries && asked !== item) {
    setAsked(item);
    const found = entries.find((e) => e.itemId === item);
    if (found) setOpen(found);
  }

  const replace = (e: ShelfEntry) => setEntries((all) => [e, ...(all ?? []).filter((x) => x.itemId !== e.itemId)]);

  const add = async (thenPost: boolean) => {
    if (!adding) return;
    setBusy(true);
    try {
      const bookmark = adding.pick.kind === 'bookmark';
      const pick = bookmark ? { ...adding.pick, title: adding.title.trim() || adding.pick.title } : adding.pick;
      const entry = bookmark
        ? await addToShelf(pick, adding.state, adding.audience, tagsWithTyped(adding.tags, adding.typed))
        : await addToShelf(pick, adding.state, adding.audience);
      replace(entry);
      setAdding(null);
      if (thenPost && !bookmark) postAbout(pickFromEntry(entry), entry.state);
      else showToast(bookmark ? 'Saved to your Shelf' : 'Added to your Shelf');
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

  // A bookmark's tags, all of them, saved as they change.
  const retag = (e: ShelfEntry, tags: string[]) => {
    if (!e.itemId) return;
    setOpen({ ...e, tags });
    setEntries((all) => (all ?? []).map((x) => (x.itemId === e.itemId ? { ...x, tags } : x)));
    setShelfItemTags(e.itemId, tags).catch(() => {
      showToast('Couldn’t change the tags. Try again.');
      load();
    });
  };

  // Pins a bookmark to the top of my bookmarks, or unpins it; it moves there as the sheet closes.
  const pin = (e: ShelfEntry) => {
    const itemId = e.itemId;
    if (!itemId) return;
    const pinned = !e.pinnedAtMs;
    closeOpen();
    const put = (x: ShelfEntry) => setEntries((all) => (all ?? []).map((y) => (y.itemId === itemId ? { ...y, pinnedAtMs: x.pinnedAtMs } : y)));
    // At the very top until the server says when it was pinned.
    put({ ...e, pinnedAtMs: pinned ? Number.MAX_SAFE_INTEGER : undefined });
    pinShelfItem(itemId, pinned).then(put, () => {
      showToast(pinned ? 'Couldn’t pin it. Try again.' : 'Couldn’t unpin it. Try again.');
      load();
    });
  };

  // Closing an entry's sheet keeps a tag still being typed.
  const closeOpen = () => {
    if (open?.kind === 'bookmark' && typedTag.trim()) {
      const tags = tagsWithTyped(open.tags ?? [], typedTag);
      if (tags !== open.tags) retag(open, tags);
    }
    setTypedTag('');
    setOpen(null);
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
          <EmptyState title="Couldn’t load your Shelf" actionLabel="Try again" onAction={load} />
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
          title="Your Shelf"
          body="Books, films, TV series, games, albums and songs you want to get to, are into now, or have finished, and links to remember. Your connections see your Shelf; mark anything Only me to keep it to yourself."
          actionLabel="Add something"
          onAction={() => setPicking(true)}
        />
      ) : (
        <ScrollView contentContainerClassName="pb-10">
          <ShelfFilterChips
            value={filter}
            onChange={setFilter}
            state={stateFilter}
            onStateChange={setStateFilter}
            tags={shelfTags(entries)}
            tag={tag}
            onTagChange={setTag}
            entries={entries}
          />
          <ShelfGrid
            entries={entries}
            filter={filter}
            state={stateFilter}
            tag={tag}
            own
            empty="Nothing here yet."
            onPress={(e) => () => setOpen(e)}
            onMore={setOpen}
            onSeeAll={(kind) => {
              setFilter(kind);
              setStateFilter('all');
              setTag(null);
            }}
          />
        </ScrollView>
      )}

      <ShelfPicker
        bookmarks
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
          // On one of my lists of links, a new bookmark starts with that tag.
          const tags = pick.kind === 'bookmark' && filter === 'bookmark' && tag ? [tag] : [];
          setAdding({ pick, state: defaultState(pick.kind, 'now'), audience: SHELF_EVERYONE, title: pick.title, tags, typed: '' });
        }}
      />

      <Sheet visible={!!adding} title={adding?.pick.kind === 'bookmark' ? 'Save bookmark' : 'Add to Shelf'} onClose={() => setAdding(null)}>
        {adding?.pick.kind === 'bookmark' ? (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-3 px-5 pb-2">
            <View className="w-full">
              <ShelfCover card={{ kind: 'bookmark', cover: adding.pick.cover ?? null }} size="fill" />
            </View>
            {adding.pick.description ? (
              <Text numberOfLines={3} className="text-sm text-muted dark:text-muted-dark">
                {adding.pick.description}
              </Text>
            ) : null}
            <TextInput
              accessibilityLabel="Title"
              placeholder="Title"
              placeholderTextColor={palette.muted}
              value={adding.title}
              maxLength={300}
              onChangeText={(title) => setAdding({ ...adding, title })}
              className="rounded-xl border border-border px-3 py-2.5 text-base text-ink dark:border-border-dark dark:text-ink-dark"
            />
            <BookmarkTagsField
              tags={adding.tags}
              onChange={(tags) => setAdding((a) => a && { ...a, tags })}
              typed={adding.typed}
              onTyped={(typed) => setAdding((a) => a && { ...a, typed })}
              suggestions={shelfTags(entries)}
            />
            <ShelfAudienceRow book={book} value={adding.audience} onChange={(audience) => setAdding({ ...adding, audience })} />
            <Button label="Save bookmark" loading={busy} onPress={() => add(false)} />
          </ScrollView>
        ) : adding ? (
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

      <Sheet visible={!!open} title={open?.title ?? ''} onClose={closeOpen}>
        {open?.kind === 'bookmark' ? (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-1 px-5 pb-2">
            {open.description ? (
              <Text numberOfLines={3} className="pb-1 text-sm text-muted dark:text-muted-dark">
                {open.description}
              </Text>
            ) : null}
            {open.url ? (
              <SheetRow
                icon="open-outline"
                label="Open link"
                onPress={() => {
                  if (open.url) void openArticle(open.url, palette);
                  closeOpen();
                }}
              />
            ) : null}
            <SheetRow icon={open.pinnedAtMs ? 'pin-off-outline' : 'pin-outline'} label={open.pinnedAtMs ? 'Unpin' : 'Pin to top'} onPress={() => pin(open)} />
            <BookmarkTagsField tags={open.tags ?? []} onChange={(tags) => retag(open, tags)} typed={typedTag} onTyped={setTypedTag} suggestions={shelfTags(entries)} />
            <ShelfAudienceRow book={book} value={audienceOf(open)} onChange={(audience) => showTo(open, audience)} />
            <SheetRow
              icon="create-outline"
              label="Edit title"
              onPress={() => {
                closeOpen();
                setEditing(open);
              }}
            />
            <SheetRow icon="trash-outline" label="Remove from Shelf" danger onPress={() => remove(open)} />
          </ScrollView>
        ) : open ? (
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
  icon: 'create-outline' | 'pencil-outline' | 'chatbubble-outline' | 'trash-outline' | 'image-outline' | 'close' | 'open-outline' | 'pin-outline' | 'pin-off-outline';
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
