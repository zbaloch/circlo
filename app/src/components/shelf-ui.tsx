import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { ChoiceChips } from '@/components/choice-chips';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { AddressBook } from '@/lib/addressbook';
import { audienceSize, circleDefs } from '@/lib/circles';
import { openArticle } from '@/lib/open-article';
import {
  audienceOf,
  bylineLine,
  coverState,
  factBadges,
  fetchShelfFacts,
  kindInfo,
  myCountry,
  SHELF_FILTERS,
  shelfCount,
  shelfRows,
  shelfSections,
  stateChoices,
  stateFilters,
  withCount,
  stateWords,
  type FactsFor,
  type ShelfAudience,
  type ShelfCard,
  type ShelfFacts,
  type ShelfEntry,
  type ShelfFilter,
  type ShelfKind,
  type ShelfState,
  type ShelfStateFilter,
  offersSeeAll,
} from '@/lib/shelf';
import { usePalette } from '@/theme/use-palette';

const SIZES = { sm: 'h-14 w-10 rounded-md', md: 'h-20 w-14 rounded-lg' };

/**
 * What the catalogues say about an entry (owner 2026-12-02): its age rating, how much people liked it, and whether it's
 * explicit. Nothing while it loads, for a typed entry, or when the catalogues don't say.
 */
export function ShelfFactsRow({ entry, className = '' }: { entry: FactsFor; className?: string }) {
  const palette = usePalette();
  const key = entry.source && entry.sourceId ? `${entry.source}:${entry.sourceId}` : null;
  const [got, setGot] = useState<{ key: string; facts: ShelfFacts | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    fetchShelfFacts(entry).then(
      (facts) => {
        if (live) setGot({ key, facts });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
    // An entry's facts depend only on which catalogue entry it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const badges = got && got.key === key ? factBadges(got.facts, myCountry()) : [];
  if (!badges.length) return null;
  return (
    <View testID="shelf-facts" className={`flex-row flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      {badges.map((b) => (
        <View
          key={b.key}
          accessible
          accessibilityLabel={b.label}
          className={b.key.startsWith('score') ? 'flex-row items-center gap-1' : 'rounded border border-muted px-1.5 py-px dark:border-muted-dark'}>
          {b.star ? <Icon name="star" size={13} color={palette.primary} /> : null}
          <Text className={`text-xs text-muted dark:text-muted-dark ${b.key.startsWith('score') ? '' : 'font-bold'}`}>{b.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** Albums, songs and things (photos) are square; books, films, TV and games are posters; bookmarks are wide, like a link's picture. */
function aspect(kind: ShelfCard['kind']): string {
  if (kind === 'bookmark') return 'aspect-[1.91/1]';
  return kind === 'album' || kind === 'song' || kind === 'thing' ? 'aspect-square' : 'aspect-[2/3]';
}

/** A photo's credit, where its licence asks for one: "Photo: Jane Doe, CC BY-SA 4.0 (Wikimedia Commons)". */
export function CoverCredit({ credit }: { credit?: string | null }) {
  return credit ? (
    <Text numberOfLines={2} className="text-[11px] leading-[14px] text-muted dark:text-muted-dark">
      {credit}
    </Text>
  ) : null;
}

/**
 * A cover, or (without one, or until it loads) a plain one: on the Shelf's grid, its title set in type like a book's
 * jacket with the kind's icon small at the foot; smaller, just the icon. Grey, not tinted blue (impeccable audit
 * 2026-12-11: a pale tile with an icon in the middle read as a template). `fill`: as wide as its box, in the kind's
 * shape (the Shelf grid).
 */
export function ShelfCover({ card, size = 'md' }: { card: Pick<ShelfCard, 'kind' | 'cover'> & { title?: string }; size?: keyof typeof SIZES | 'fill' }) {
  const palette = usePalette();
  const info = kindInfo(card.kind);
  const box = size === 'fill' ? `w-full rounded-lg ${aspect(card.kind)}` : SIZES[size];
  const typeset = size === 'fill' && !!card.title;
  return (
    <View
      className={`overflow-hidden border border-border bg-surface-raised dark:border-border-dark dark:bg-surface-raised-dark ${typeset ? 'p-2.5' : 'items-center justify-center'} ${box}`}>
      {typeset ? (
        // Decoration: the tile's label and caption already say the title.
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="flex-1 justify-between">
          <Text numberOfLines={4} className="text-[15px] font-bold leading-5 text-ink dark:text-ink-dark">
            {card.title}
          </Text>
          <Icon name={info.icon} size={16} color={palette.muted} />
        </View>
      ) : (
        <Icon name={info.icon} size={size === 'sm' ? 18 : size === 'md' ? 22 : 28} color={palette.muted} />
      )}
      {card.cover ? (
        <Image
          source={{ uri: card.cover }}
          accessibilityIgnoresInvertColors
          contentFit="cover"
          className="absolute inset-0"
          recyclingKey={card.cover}
        />
      ) : null}
    </View>
  );
}

/** What a post is about, on its card: cover, "Reading", the title, byline · year. */
export function ShelfPostCard({ card, onPress }: { card: ShelfCard; onPress?: () => void }) {
  const line = bylineLine(card);
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${stateWords(card.kind, card.state)}: ${card.title}${line ? `, ${line}` : ''}`}
      disabled={!onPress}
      onPress={onPress}
      testID="shelf-post-card"
      className="flex-row items-center gap-3 rounded-2xl border border-border p-2.5 dark:border-border-dark">
      <ShelfCover card={card} />
      <View className="flex-1 gap-0.5">
        <Text className="text-sm font-semibold text-primary dark:text-primary-dark">{stateWords(card.kind, card.state)}</Text>
        <Text numberOfLines={2} className="text-base font-bold text-ink dark:text-ink-dark">
          {card.title}
        </Text>
        {line ? (
          <Text numberOfLines={1} className="text-sm text-muted dark:text-muted-dark">
            {line}
          </Text>
        ) : null}
        <CoverCredit credit={card.coverCredit} />
      </View>
    </Pressable>
  );
}

/** A section heading on a Shelf: "Now", "Want to", "Finished". */
export function ShelfHeading({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" className="px-4 pb-2 pt-5 text-sm font-bold uppercase tracking-wide text-muted dark:text-muted-dark">
      {title}
    </Text>
  );
}

/**
 * All, Books, Films, TV, Games, Albums, Songs: a row of chips that scrolls sideways when narrow. Once a kind is picked,
 * a second row picks its state (All, Want to read, Reading, Read, Dropped); picking another kind starts on All. With
 * `entries`, each chip says how many it shows (owner 2026-12-10: "Watchlist (10)").
 */
export function ShelfFilterChips({ value, onChange, state, onStateChange, tags = [], tag = null, onTagChange, entries }: {
  value: ShelfFilter;
  onChange: (f: ShelfFilter) => void;
  state: ShelfStateFilter;
  onStateChange: (s: ShelfStateFilter) => void;
  /** My bookmarks' tags: under Bookmarks, a row picks one (my lists; owner 2026-12-09). */
  tags?: string[];
  tag?: string | null;
  onTagChange?: (t: string | null) => void;
  /** The Shelf's entries (what this viewer sees), for the counts. */
  entries?: ShelfEntry[];
}) {
  const counted = (label: string, n: () => number) => (entries ? withCount(label, n()) : label);
  const kinds = SHELF_FILTERS.map((o) => ({ ...o, label: counted(o.label, () => shelfCount(entries ?? [], o.value)) }));
  const states = stateFilters(value).map((o) => ({ ...o, label: counted(o.label, () => shelfCount(entries ?? [], value, o.value)) }));
  const lists =
    value === 'bookmark' && tags.length && onTagChange
      ? [{ value: '', label: counted('All', () => shelfCount(entries ?? [], value)) }, ...tags.map((t) => ({ value: t, label: counted(t, () => shelfCount(entries ?? [], value, 'all', t)) }))]
      : [];
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="px-4 pt-3">
        <ChoiceChips
          label="Show"
          options={kinds}
          selected={value}
          onSelect={(f) => {
            onChange(f);
            onStateChange('all');
            onTagChange?.(null);
          }}
        />
      </ScrollView>
      {states.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="px-4 pt-2">
          <ChoiceChips label="State" options={states} selected={state} onSelect={onStateChange} />
        </ScrollView>
      ) : null}
      {lists.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="px-4 pt-2">
          <ChoiceChips label="Tag" options={lists} selected={tag ?? ''} onSelect={(t) => onTagChange?.(t || null)} />
        </ScrollView>
      ) : null}
    </>
  );
}

/** Choosing an item's state: its kind's words. Nothing for songs (they're just heard). */
export function StateChips({ kind, selected, onSelect }: { kind: ShelfKind; selected: ShelfState; onSelect: (s: ShelfState) => void }) {
  const choices = stateChoices(kind);
  return choices.length > 1 ? <ChoiceChips label="State" options={choices} selected={selected} onSelect={onSelect} /> : null;
}

/**
 * One entry: its cover first, with where it is on it ("Watched"; owner 2026-12-03), then the title and byline in small
 * type (a lock on mine kept to myself). `inRow`: a fixed width, for a row that scrolls sideways.
 */
export function ShelfTile({ entry, own, inRow, onPress, onMore }: { entry: ShelfEntry; own?: boolean; inRow?: boolean; onPress?: () => void; onMore?: () => void }) {
  const palette = usePalette();
  const line = bylineLine(entry);
  // On my own Shelf: a lock on what I keep to myself, people on what one circle sees.
  const seen = own ? audienceOf(entry).kind : 'everyone';
  const said = seen === 'onlyMe' ? ', only you' : seen === 'circle' ? ', one circle' : '';
  // A bookmark opens its link, on anyone's Shelf (owner 2026-12-09); the link itself is never shown.
  const url = entry.kind === 'bookmark' ? entry.url : undefined;
  // Pinned to the top of my bookmarks (mine only).
  const pinned = !!own && !!url && !!entry.pinnedAtMs;
  return (
    <CoverTile
      card={entry}
      label={url ? `${entry.title}, ${pinned ? 'pinned ' : ''}bookmark${said}. Opens the link` : `${entry.title}${line ? `, ${line}` : ''}, ${stateWords(entry.kind, entry.state)}${said}`}
      line={url ? (entry.description ?? '') : undefined}
      onlyMe={seen === 'onlyMe'}
      circle={seen === 'circle'}
      pinned={pinned}
      state={coverState(entry)}
      inRow={inRow}
      onPress={url ? () => void openArticle(url, palette) : onPress}
      onMore={onMore}
    />
  );
}

/**
 * The one cover tile, a third of the row: the cover large, then the title and byline · year in small type. Used by
 * Shelf grids and by the picker's search results (owner 2026-12-01: small covers were too hard to see).
 */
export function CoverTile({ card, label, line: given, onlyMe, circle, pinned, badge, state, inRow, onPress, onMore }: {
  card: Pick<ShelfCard, 'kind' | 'cover' | 'title' | 'byline' | 'year'>;
  label: string;
  /** The small line under the title, instead of byline · year (a bookmark's page's line about itself). */
  line?: string;
  onlyMe?: boolean;
  /** Mine, shown to one circle. */
  circle?: boolean;
  /** Mine, pinned to the top (a bookmark): a pin at the cover's top left. */
  pinned?: boolean;
  /** A short line across the bottom of the cover ("On your Shelf · Reading"). */
  badge?: string;
  /** Where it is ("Watched"), as a small badge at the cover's bottom right. */
  state?: string | null;
  /** A fixed width, for a row that scrolls sideways (else a third of the grid's row). */
  inRow?: boolean;
  onPress?: () => void;
  /** A ⋯ on the cover, for what a tap doesn't do (a bookmark's tap opens its link). */
  onMore?: () => void;
}) {
  const line = given ?? bylineLine(card);
  // Bookmarks are wide: two to a row, or a wider tile in a row that scrolls sideways.
  const wide = card.kind === 'bookmark';
  const width = inRow ? (wide ? 'w-56' : 'w-32') : wide ? 'w-1/2' : 'w-1/3';
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={!onPress}
      className={`${width} p-1.5 active:opacity-70`}>
      <View>
        <ShelfCover card={card} size="fill" />
        {badge ? (
          <View testID="cover-badge" className="absolute bottom-1.5 left-1.5 right-1.5 rounded-md bg-black/70 px-1.5 py-0.5">
            <Text numberOfLines={2} className="text-[11px] font-semibold leading-[13px] text-white">
              {badge}
            </Text>
          </View>
        ) : null}
        {state ? (
          <View className="absolute bottom-1.5 right-1.5 max-w-[90%] rounded-md bg-black/70 px-1.5 py-0.5">
            <Text testID="shelf-state" numberOfLines={1} className="text-[11px] font-semibold leading-[13px] text-white">
              {state}
            </Text>
          </View>
        ) : null}
        {onlyMe || circle ? (
          <View
            testID={onlyMe ? 'shelf-only-me' : 'shelf-circle'}
            className="absolute right-1.5 top-1.5 h-6 w-6 items-center justify-center rounded-full bg-black/60">
            <Icon name={onlyMe ? 'lock-closed' : 'people-outline'} size={12} color="#FFFFFF" />
          </View>
        ) : null}
        {pinned ? (
          <View testID="shelf-pinned" className="absolute left-1.5 top-1.5 h-6 w-6 items-center justify-center rounded-full bg-black/60">
            <Icon name="pin-outline" size={12} color="#FFFFFF" />
          </View>
        ) : null}
        {onMore ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`More for ${card.title}`}
            hitSlop={6}
            onPress={onMore}
            className="absolute bottom-1.5 right-1.5 h-7 w-7 items-center justify-center rounded-full bg-black/60 active:opacity-70">
            <Icon name="ellipsis-horizontal" size={16} color="#FFFFFF" />
          </Pressable>
        ) : null}
      </View>
      <Text numberOfLines={2} className="mt-1.5 text-[13px] font-semibold leading-4 text-ink dark:text-ink-dark">
        {card.title}
      </Text>
      {line ? (
        <Text numberOfLines={1} className="text-xs text-muted dark:text-muted-dark">
          {line}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * A Shelf as covers. Under All (owner 2026-12-03), a row per kind that scrolls sideways, each with See all
 * (`onSeeAll`, which opens the kind's tab). For one kind: Now, Want to, Finished, Dropped in its words, each a grid
 * three across. `onPress` returns what a tap does for an entry (nothing when it returns undefined).
 */
export function ShelfGrid({ entries, filter, state = 'all', tag = null, own, onPress, onMore, onSeeAll, empty }: {
  entries: ShelfEntry[];
  filter: ShelfFilter;
  state?: ShelfStateFilter;
  /** Under Bookmarks, only those with this tag. */
  tag?: string | null;
  own?: boolean;
  onPress?: (e: ShelfEntry) => (() => void) | undefined;
  /** A ⋯ on each bookmark (a tap opens its link): my Shelf's sheet for it. */
  onMore?: (e: ShelfEntry) => void;
  onSeeAll?: (kind: ShelfKind) => void;
  empty: string;
}) {
  if (filter === 'all') return <ShelfRows entries={entries} own={own} onPress={onPress} onMore={onMore} onSeeAll={onSeeAll} empty={empty} />;
  const sections = shelfSections(entries, filter, state, tag);
  if (sections.length === 0) {
    return <Text className="px-6 py-10 text-center text-muted dark:text-muted-dark">{empty}</Text>;
  }
  return (
    <View className="pb-6">
      {sections.map((s) => (
        <View key={s.state}>
          <ShelfHeading title={s.title} />
          <View className="flex-row flex-wrap items-start px-2.5">
            {s.entries.map((e) => (
              <ShelfTile key={e.itemId ?? `${e.kind}:${e.title}`} entry={e} own={own} onPress={onPress?.(e)} onMore={more(e, onMore)} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

/** All: Books, Films, TV, Games, Albums, Songs, Things, a row of covers each, newest first, with See all. */
function ShelfRows({ entries, own, onPress, onMore, onSeeAll, empty }: {
  entries: ShelfEntry[];
  own?: boolean;
  onPress?: (e: ShelfEntry) => (() => void) | undefined;
  onMore?: (e: ShelfEntry) => void;
  onSeeAll?: (kind: ShelfKind) => void;
  empty: string;
}) {
  const rows = shelfRows(entries);
  if (rows.length === 0) {
    return <Text className="px-6 py-10 text-center text-muted dark:text-muted-dark">{empty}</Text>;
  }
  return (
    <View className="pb-6">
      {rows.map((r) => (
        <View key={r.kind}>
          <View className="flex-row items-center justify-between px-4 pb-1 pt-5">
            <Text accessibilityRole="header" className="text-lg font-bold text-ink dark:text-ink-dark">
              {r.title}
            </Text>
            {onSeeAll && offersSeeAll(r) ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`See all ${kindInfo(r.kind).plural}`} hitSlop={8} onPress={() => onSeeAll(r.kind)} className="active:opacity-60">
                <Text className="text-sm font-semibold text-primary dark:text-primary-dark">See all</Text>
              </Pressable>
            ) : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="items-start px-2.5">
            {r.entries.map((e) => (
              <ShelfTile key={e.itemId ?? `${e.kind}:${e.title}`} entry={e} own={own} inRow onPress={onPress?.(e)} onMore={more(e, onMore)} />
            ))}
          </ScrollView>
        </View>
      ))}
    </View>
  );
}

/** A bookmark's ⋯, when there's a sheet for it. */
function more(e: ShelfEntry, onMore?: (e: ShelfEntry) => void): (() => void) | undefined {
  return onMore && e.kind === 'bookmark' && e.url ? () => onMore(e) : undefined;
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** "All your connections · 12 people", "Only people in Family · 4 people", "Only you". Pure. */
export function shelfAudienceLine(book: AddressBook | null, audience: ShelfAudience): string {
  if (audience.kind === 'onlyMe') return 'Only you. Kept from your connections.';
  if (audience.kind === 'everyone') return `All your connections${book ? ` · ${people(audienceSize(book, { kind: 'everyone' }))}` : ''}`;
  const circle = book ? circleDefs(book).find((c) => c.id === audience.circle) : undefined;
  return `Only people in ${circle?.name ?? 'this circle'}${book ? ` · ${people(audienceSize(book, { kind: 'circles', ids: [audience.circle ?? 0] }))}` : ''}`;
}

/**
 * Who sees an item on my Shelf (owner 2026-12-01): Everyone (my connections, the default), one of my circles, or Only
 * me, like a post's audience but one circle at most. Circle names are mine only.
 */
export function ShelfAudienceRow({ book, value, onChange }: { book: AddressBook | null; value: ShelfAudience; onChange: (a: ShelfAudience) => void }) {
  const circles = book ? circleDefs(book) : [];
  const options = [
    { value: 'everyone', label: 'Everyone' },
    ...circles.map((c) => ({ value: `c${c.id}`, label: c.name })),
    { value: 'onlyMe', label: 'Only me' },
  ];
  const selected = value.kind === 'circle' ? `c${value.circle}` : value.kind;
  return (
    <View className="gap-2 py-2">
      <View>
        <Text className="text-base font-semibold text-ink dark:text-ink-dark">Who sees it</Text>
        <Text className="text-sm text-muted dark:text-muted-dark">{shelfAudienceLine(book, value)}</Text>
      </View>
      <ChoiceChips
        label="Who sees it"
        options={options}
        selected={selected}
        onSelect={(v) => onChange(v === 'everyone' || v === 'onlyMe' ? { kind: v } : { kind: 'circle', circle: Number(v.slice(1)) })}
      />
    </View>
  );
}
