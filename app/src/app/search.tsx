import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Platform, Pressable, ScrollView, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiError } from '@/api/client';
import { ChoiceChips } from '@/components/choice-chips';
import { EmptyState } from '@/components/empty-state';
import { IconButton } from '@/components/icon-button';
import { LoadFailed } from '@/components/load-failed';
import { SearchResultRow } from '@/components/search-result-row';
import { BackButton } from '@/components/ui/header';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text, TextInput } from '@/components/ui/text';
import {
  addPage,
  countLabel,
  filterChips,
  forgetSearches,
  hitHref,
  hitKey,
  keepSearches,
  MAX_QUERY,
  recentSearches,
  search,
  SEARCH_TABS,
  searchable,
  withRecent,
  type SearchHit,
  type SearchSection,
  type SearchTab,
} from '@/lib/search';
import { useSession } from '@/lib/session';
import { useSidebar } from '@/lib/web-layout';
import { usePalette } from '@/theme/use-palette';

/** Typing stops this long before it searches. */
const PAUSE_MS = 300;

/** `/search` was the People tab until 1.4.3: a link with an invite or one of its sections still goes there. */
export default function SearchPage() {
  const { invite, section } = useLocalSearchParams<{ invite?: string; section?: string }>();
  if (invite || section) return <Redirect href={{ pathname: '/people', params: { ...(invite ? { invite } : {}), ...(section ? { section } : {}) } }} />;
  return <SearchScreen />;
}

type Answer = { key: string; sections?: SearchSection[]; problem?: string };
type Row = { kind: 'hit'; hit: SearchHit } | { kind: 'heading'; section: SearchSection } | { kind: 'failed'; section: SearchSection };

/**
 * Search (owner 2026-12-31): the field at the top, a tab for each kind of thing, chips where a tab has several, then the
 * results; tapping one opens its page, and Back comes back here as it was. The words are never in the page's address.
 */
export function SearchScreen() {
  const palette = usePalette();
  const sidebar = useSidebar() !== 'none';
  const session = useSession();
  const myId = session.status === 'signedIn' ? session.account.userId : undefined;
  const field = useRef<TextInputInstance>(null);
  const [typed, setTyped] = useState('');
  const [tab, setTab] = useState<SearchTab | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [more, setMore] = useState<'idle' | 'loading' | 'error'>('idle');
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    if (myId) void recentSearches(myId).then(setRecent);
  }, [myId]);

  const q = searchable(typed);
  const key = q ? JSON.stringify([q, tab, filter, attempt]) : null;
  const lastQuery = useRef<string | null>(null);
  const current = useRef<string | null>(null);
  useEffect(() => {
    current.current = key;
    if (!q || !key) return;
    // Only typing waits: another tab, a chip or Try again asks at once.
    const wait = lastQuery.current === q ? 0 : PAUSE_MS;
    const timer = setTimeout(() => {
      lastQuery.current = q;
      search(q, tab, filter).then(
        // An older answer never replaces what's asked for now.
        (sections) => current.current === key && (setAnswer({ key, sections }), setMore('idle')),
        (e: unknown) =>
          current.current === key &&
          setAnswer({
            key,
            problem: e instanceof ApiError && e.status === 429 ? 'That’s a lot of searches. Wait a minute, then try again.' : 'Couldn’t search. Check your connection.',
          }),
      );
    }, wait);
    return () => clearTimeout(timer);
  }, [q, key, tab, filter]);

  // On the web: "/" goes to the field, and the arrow keys move between the tabs.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement as HTMLElement | null;
      if (e.key === '/' && !(at && /^(input|textarea)$/i.test(at.tagName))) {
        e.preventDefault();
        field.current?.focus();
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && at?.getAttribute('role') === 'tab') {
        const tabs = [...(at.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
        const next = tabs[tabs.indexOf(at) + (e.key === 'ArrowRight' ? 1 : -1)];
        next?.focus();
        next?.click();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const pickTab = (t: SearchTab | null) => {
    setTab(t);
    setFilter(null);
  };
  const remember = (words: string) => {
    if (!myId) return;
    const next = withRecent(recent, words);
    setRecent(next);
    void keepSearches(myId, next);
  };
  const forget = (words: string) => {
    if (!myId) return;
    const next = recent.filter((r) => r !== words);
    setRecent(next);
    void keepSearches(myId, next);
  };
  const retry = () => setAttempt((n) => n + 1);

  // While a new answer loads, the last one for the same tab stays, dimmed, rather than flashing away.
  const fresh = !!answer && answer.key === key;
  const shownTab = answer ? (JSON.parse(answer.key) as [string, SearchTab | null])[1] : null;
  const sections = q && answer?.sections && (fresh || shownTab === tab) ? answer.sections : null;
  const single = tab && sections ? sections[0] : null;
  const chips = filterChips(single?.filters);

  const loadMore = () => {
    if (!q || !fresh || !single?.next || more === 'loading') return;
    setMore('loading');
    search(q, tab, filter, single.next).then(
      ([page]) => {
        if (current.current !== key) return;
        if (page.failed) return setMore('error');
        setAnswer((a) => (a?.key === key && a.sections ? { key: a.key, sections: [{ ...a.sections[0], hits: addPage(a.sections[0].hits, page.hits), next: page.next }] } : a));
        setMore('idle');
      },
      () => current.current === key && setMore('error'),
    );
  };

  const rows: Row[] = [];
  for (const s of sections ?? []) {
    if (!tab && (s.hits.length || s.failed)) rows.push({ kind: 'heading', section: s });
    if (s.failed) rows.push({ kind: 'failed', section: s });
    for (const hit of s.hits) rows.push({ kind: 'hit', hit });
  }

  const open = (hit: SearchHit) => {
    if (q) remember(q);
    router.push(hitHref(hit));
  };

  return (
    <View className="flex-1 bg-surface dark:bg-surface-dark">
      <SafeAreaView edges={['top']} className="border-b border-border dark:border-border-dark">
        <View className={`h-[53px] flex-row items-center gap-2 pr-4 ${sidebar ? 'pl-4' : 'pl-2'}`}>
          {sidebar ? null : (
            <View className="w-10 items-center">
              <BackButton />
            </View>
          )}
          <View className="h-10 flex-1 flex-row items-center gap-2 rounded-full bg-surface-raised px-3 dark:bg-surface-raised-dark">
            <Icon name="search" size={18} color={palette.muted} />
            <TextInput
              ref={field}
              accessibilityLabel="Search Circlo"
              placeholder="Search"
              placeholderTextColor={palette.muted}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              maxLength={MAX_QUERY}
              value={typed}
              onChangeText={(t) => {
                setTyped(t);
                setFilter(null);
              }}
              onSubmitEditing={() => q && remember(q)}
              className="flex-1 py-0 text-base text-ink dark:text-ink-dark"
            />
            {typed ? (
              <IconButton
                accessibilityLabel="Clear search"
                className="-mr-2"
                onPress={() => {
                  setTyped('');
                  setFilter(null);
                  field.current?.focus();
                }}>
                <Icon name="close" size={16} color={palette.muted} />
              </IconButton>
            ) : null}
          </View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityRole="tablist" contentContainerClassName="px-2">
          {SEARCH_TABS.map((t) => {
            const on = t.value === tab;
            return (
              <Pressable key={t.label} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => pickTab(t.value)} className="px-3 pt-3 active:opacity-60">
                <Text className={`text-[15px] ${on ? 'font-bold text-ink dark:text-ink-dark' : 'font-medium text-muted dark:text-muted-dark'}`}>{t.label}</Text>
                <View className={`mt-2.5 h-1 rounded-full ${on ? 'bg-primary dark:bg-primary-dark' : ''}`} />
              </Pressable>
            );
          })}
        </ScrollView>
      </SafeAreaView>

      {!q ? (
        <Recent
          recent={recent}
          onPick={setTyped}
          onRemove={forget}
          onClear={() => {
            setRecent([]);
            if (myId) void forgetSearches(myId);
          }}
        />
      ) : answer?.problem && fresh ? (
        <LoadFailed message={answer.problem} onRetry={retry} />
      ) : !sections ? (
        <Spinner className="py-10" />
      ) : (
        <FlatList
          testID="search-results"
          className={fresh ? 'flex-1' : 'flex-1 opacity-50'}
          data={rows}
          keyExtractor={(r) => (r.kind === 'hit' ? hitKey(r.hit) : `${r.kind}:${r.section.tab}`)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerClassName="pb-10"
          onEndReached={() => more === 'idle' && loadMore()}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={
            single ? (
              <View className="gap-3 px-4 pb-1 pt-3">
                {chips.length ? (
                  // A chosen chip again shows everything.
                  <ChoiceChips label="Show only" options={chips} selected={filter} onSelect={(f) => setFilter(f === filter ? null : f)} />
                ) : null}
                {countLabel(single) ? (
                  <Text accessibilityLiveRegion="polite" className="text-sm text-muted dark:text-muted-dark">
                    {countLabel(single)}
                  </Text>
                ) : null}
              </View>
            ) : undefined
          }
          renderItem={({ item }) => {
            if (item.kind === 'hit') return <SearchResultRow hit={item.hit} q={q} myId={myId} onPress={() => open(item.hit)} />;
            const label = SEARCH_TABS.find((t) => t.value === item.section.tab)?.label ?? '';
            if (item.kind === 'failed') return <LoadFailed message={`Couldn’t search ${label}.`} onRetry={retry} />;
            return (
              <View className="flex-row items-center justify-between px-4 pb-1 pt-5">
                <Text accessibilityRole="header" className="text-[19px] font-bold text-ink dark:text-ink-dark">
                  {label}
                </Text>
                {item.section.next ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={`See all in ${label}`} hitSlop={8} onPress={() => pickTab(item.section.tab)} className="active:opacity-60">
                    <Text className="text-[15px] font-semibold text-primary dark:text-primary-dark">See all</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          }}
          ListEmptyComponent={fresh ? <EmptyState title={`No results for “${q}”`} body="Search looks through what you can already see in Circlo." /> : undefined}
          ListFooterComponent={
            more === 'loading' ? <Spinner className="py-4" /> : more === 'error' ? <LoadFailed message="Couldn’t load more." onRetry={loadMore} /> : undefined
          }
        />
      )}
    </View>
  );
}

/** Before typing: what I searched for lately, kept on this device only. */
function Recent({ recent, onPick, onRemove, onClear }: { recent: string[]; onPick: (q: string) => void; onRemove: (q: string) => void; onClear: () => void }) {
  const palette = usePalette();
  if (!recent.length) {
    return <Text className="px-4 py-5 text-[15px] text-muted dark:text-muted-dark">Search your posts, people, messages, Shelf, Rolodex, to-dos and feeds.</Text>;
  }
  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <View className="flex-row items-center justify-between px-4 pb-1 pt-5">
        <Text accessibilityRole="header" className="text-[19px] font-bold text-ink dark:text-ink-dark">
          Recent
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Clear all recent searches" hitSlop={8} onPress={onClear} className="active:opacity-60">
          <Text className="text-[15px] font-semibold text-primary dark:text-primary-dark">Clear all</Text>
        </Pressable>
      </View>
      {recent.map((r) => (
        <View key={r} className="flex-row items-center pl-4 pr-2">
          <Pressable accessibilityRole="button" accessibilityLabel={`Search for ${r}`} onPress={() => onPick(r)} className="flex-1 py-3 active:opacity-60">
            <Text numberOfLines={1} className="text-base text-ink dark:text-ink-dark">
              {r}
            </Text>
          </Pressable>
          <IconButton accessibilityLabel={`Remove ${r} from recent searches`} onPress={() => onRemove(r)}>
            <Icon name="close" size={16} color={palette.muted} />
          </IconButton>
        </View>
      ))}
    </ScrollView>
  );
}
