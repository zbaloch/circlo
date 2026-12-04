import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';

import { AudiencePicker, ChoiceRow, Sheet } from '@/components/audience-sheet';
import { AudienceBadge } from '@/components/circle-badge';
import { Button, ErrorText } from '@/components/form';
import { Row, Section } from '@/components/settings-ui';
import { Icon } from '@/components/ui/icon';
import { ProgressBar } from '@/components/ui/progress-bar';
import { Spinner } from '@/components/ui/spinner';
import { Text } from '@/components/ui/text';
import { Toggle } from '@/components/ui/toggle';
import { describeError } from '@/lib/account';
import { openLink } from '@/lib/links';
import { loadAddressBook, type AddressBook, type Audience } from '@/lib/addressbook';
import { audienceLabel } from '@/lib/circles';
import { showAlert } from '@/lib/dialog';
import {
  audienceOf,
  byYear,
  isIncluded,
  KIND_LABELS,
  kindCounts,
  newPlan,
  selected,
  selectedBytes,
  withDefault,
  withItem,
  withItemAudience,
  withKind,
  withKindAudience,
  withYear,
  withYearAudience,
  type ImportPlan,
} from '@/lib/import-plan';
import { runImport, type RunProgress, type RunResult } from '@/lib/import-run';
import { browserDeps, fetchImports, IMPORT_FREE_BYTES, loadDone, pickDownload, removeImported, type ImportSummary } from '@/lib/import-web';
import { readInstagram, type ImportItem, type ImportKind, type InstagramDownload } from '@/lib/instagram-import';
import { useSession } from '@/lib/session';
import { fetchStorage, formatBytes } from '@/lib/storage-usage';
import type { Archive } from '@/lib/zip-reader';
import { usePalette } from '@/theme/use-palette';

const WEB_APP = 'app.hellocirclo.com';
/**
 * Instagram's own "Download your information" page in Accounts Center (owner 2026-12-05: Meta makes it hard to find).
 * Signed out, Instagram asks to sign in first and then opens it.
 */
export const INSTAGRAM_DOWNLOAD_PAGE = 'https://accountscenter.instagram.com/info_and_permissions/dyi/';
const STEPS = [
  'Tap Download or transfer information, then choose your Instagram account.',
  'Choose Some of your information and tick Posts, Stories and Reels (add Followers and following to see your Close Friends here), or choose All available information.',
  'Choose Download to device. Set Date range: All time, Format: JSON (not HTML), Media quality: High. Then tap Create files.',
  'Instagram emails you when it’s ready, from a few minutes to a couple of days. Open the same page again and download every part (they stay there for 4 days).',
];
const KINDS: ImportKind[] = ['post', 'reel', 'story', 'archived'];
const n = (count: number, one: string, many: string) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** Which audience the picker sheet is choosing, and for what. `null` choice = back to the one above it. */
type Choosing = { title: string; current: Audience | null; canInherit: boolean; apply: (a: Audience | null) => void };

type Phase =
  | { at: 'start' }
  | { at: 'reading' }
  | { at: 'review'; archive: Archive; download: InstagramDownload }
  | { at: 'running'; progress: RunProgress }
  | { at: 'done'; result: RunResult; closeFriends: string[] };

/**
 * Settings → Import from Instagram (owner 2026-12-04, v1.4; PLAN.md "Importers"). The person picks their own download;
 * it's read here, in the browser, and never uploaded. They choose who sees the posts for the whole import first (it
 * starts as Only me), then for a kind, a year or a post, untick what they don't want, and import. Imported posts keep
 * their dates and tell nobody. Web app only for now: phones are pointed to the web app.
 */
export default function ImportScreen() {
  const session = useSession();
  const account = session.status === 'signedIn' ? session.account : null;
  const palette = usePalette();
  const [phase, setPhase] = useState<Phase>({ at: 'start' });
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [book, setBook] = useState<AddressBook | null>(null);
  const [freeBytes, setFreeBytes] = useState<number | null>(null);
  const [imports, setImports] = useState<ImportSummary[]>([]);
  const [error, setError] = useState<string>();
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const [openYear, setOpenYear] = useState<number | null>(null);
  const stop = useRef(false);

  const userId = account?.userId;
  const refresh = useCallback(() => {
    fetchImports().then(setImports).catch(() => {});
    fetchStorage()
      .then((u) => setFreeBytes(Math.max(0, IMPORT_FREE_BYTES - u.usedBytes)))
      .catch(() => {});
    if (account) loadAddressBook(account).then(setBook).catch(() => {});
    // Once per signed-in person (the account object itself may be a new copy on each render).
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusEffect(refresh);

  // Leaving the page while importing stops it, so the browser asks first.
  const running = phase.at === 'running';
  useEffect(() => {
    const w = globalThis.window;
    if (!running || Platform.OS !== 'web' || typeof w?.addEventListener !== 'function') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    w.addEventListener('beforeunload', warn);
    return () => w.removeEventListener('beforeunload', warn);
  }, [running]);

  if (Platform.OS !== 'web') {
    return (
      <ScrollView className="flex-1 bg-surface dark:bg-surface-dark" contentContainerClassName="gap-4 p-4 pb-10">
        <Text className="text-xl font-extrabold text-ink dark:text-ink-dark">Import from Instagram</Text>
        <Text className="text-[15px] leading-5 text-ink dark:text-ink-dark">
          {`Bring your Instagram photos and videos into Circlo, with their captions and dates. Instagram’s download is large, so importing is done on a computer: open ${WEB_APP}, sign in, and go to Settings → Import from Instagram.`}
        </Text>
        <Text className="text-[15px] leading-5 text-ink dark:text-ink-dark">
          You can ask Instagram for your download now: choose Format: JSON and Date range: All time. It emails you when it’s ready.
        </Text>
        <Button label="Open Instagram’s download page" variant="outline" onPress={() => openLink(INSTAGRAM_DOWNLOAD_PAGE)} />
        <ImportedSoFar imports={imports} userId={account?.userId} onRemoved={refresh} onError={setError} />
        <ErrorText>{error}</ErrorText>
      </ScrollView>
    );
  }

  const choose = async () => {
    setError(undefined);
    try {
      const archive = await pickDownload();
      if (!archive) return;
      setPhase({ at: 'reading' });
      const download = await readInstagram(archive);
      if (!download.found) {
        setPhase({ at: 'start' });
        setError('That doesn’t look like an Instagram download in JSON. On Instagram, ask for your information again with Format: JSON, then choose all the zip files it gives you.');
        return;
      }
      setPlan(newPlan(download.items, freeBytes ?? IMPORT_FREE_BYTES));
      setPhase({ at: 'review', archive, download });
    } catch (e) {
      setPhase({ at: 'start' });
      setError(e instanceof Error && e.message === 'not a zip' ? 'Those files aren’t zip files. Choose the zip files Instagram gave you.' : describeError(e));
    }
  };

  const start = async (archive: Archive, download: InstagramDownload, p: ImportPlan) => {
    if (!account) return;
    const items = selected(p, download.items);
    stop.current = false;
    setPhase({ at: 'running', progress: { finished: 0, total: items.length, imported: 0, already: 0, failed: 0 } });
    try {
      const done = await loadDone(account.userId, 'instagram');
      const result = await runImport('instagram', items, (i) => audienceOf(p, i), browserDeps(archive, account.userId, 'instagram', done), (progress) =>
        setPhase({ at: 'running', progress }),
      () => stop.current);
      setPhase({ at: 'done', result, closeFriends: download.closeFriends });
    } catch (e) {
      setError(describeError(e));
      setPhase({ at: 'review', archive, download });
    }
    refresh();
  };

  const pick = (c: Choosing) => setChoosing(c);

  return (
    <ScrollView className="flex-1 bg-surface dark:bg-surface-dark" contentContainerClassName="pb-16">
      {phase.at === 'start' || phase.at === 'reading' ? (
        <View className="gap-4 p-4">
          <Text className="text-xl font-extrabold text-ink dark:text-ink-dark">Import from Instagram</Text>
          <Text className="text-[15px] leading-5 text-ink dark:text-ink-dark">
            Bring your own Instagram posts into Circlo: photos, videos, captions and dates. You choose who sees them. Nobody is told, and they sit at their
            original dates, not at the top of anyone’s timeline.
          </Text>
          <View className="gap-2 rounded-2xl bg-surface-raised p-4 dark:bg-surface-raised-dark">
            <Text className="text-[15px] font-bold text-ink dark:text-ink-dark">First, download your information from Instagram</Text>
            <Text className="text-[15px] leading-5 text-ink dark:text-ink-dark">1. Open Instagram’s Download your information page (sign in if it asks):</Text>
            <Button label="Open Instagram’s download page" variant="outline" onPress={() => openLink(INSTAGRAM_DOWNLOAD_PAGE)} />
            {STEPS.map((step, i) => (
              <Text key={step} className="text-[15px] leading-5 text-ink dark:text-ink-dark">
                {i + 2}. {step}
              </Text>
            ))}
            <Text className="text-[15px] leading-5 text-ink dark:text-ink-dark">6. Come back here and choose the zip files (not an unzipped folder).</Text>
          </View>
          <Text className="text-[13px] leading-[18px] text-muted dark:text-muted-dark">
            Your download is read here, in your browser, and never uploaded. Only the posts you choose are added, with their photos’ hidden details (such as
            where they were taken) removed. Other people’s comments, likes and tags are left out.
          </Text>
          {phase.at === 'reading' ? (
            <View className="flex-row items-center gap-3">
              <Spinner />
              <Text className="text-[15px] text-muted dark:text-muted-dark">Reading your download…</Text>
            </View>
          ) : (
            <Button label="Choose your download (zip files)" onPress={choose} />
          )}
          <ErrorText>{error}</ErrorText>
          <ImportedSoFar imports={imports} userId={account?.userId} onRemoved={refresh} onError={setError} />
        </View>
      ) : null}

      {phase.at === 'review' && plan ? (
        <Review
          download={phase.download}
          plan={plan}
          setPlan={setPlan}
          book={book}
          freeBytes={freeBytes}
          openYear={openYear}
          setOpenYear={setOpenYear}
          archive={phase.archive}
          pick={pick}
          error={error}
          onImport={() => start(phase.archive, phase.download, plan)}
          onCancel={() => setPhase({ at: 'start' })}
        />
      ) : null}

      {phase.at === 'running' ? (
        <View className="gap-4 p-4">
          <Text className="text-xl font-extrabold text-ink dark:text-ink-dark">Importing…</Text>
          <Text className="text-[15px] text-ink dark:text-ink-dark">
            {n(phase.progress.finished, 'post', 'posts')} of {phase.progress.total.toLocaleString('en')}
          </Text>
          <ProgressBar fraction={phase.progress.total ? phase.progress.finished / phase.progress.total : 0} />
          <Text className="text-[13px] leading-[18px] text-muted dark:text-muted-dark">
            Keep this tab open until it’s done. If you stop, or the tab closes, choose the same files again later: what’s already in is skipped.
          </Text>
          <Button
            label="Stop"
            variant="outline"
            onPress={() => {
              stop.current = true;
            }}
          />
        </View>
      ) : null}

      {phase.at === 'done' ? (
        <View className="gap-4 p-4">
          <Text className="text-xl font-extrabold text-ink dark:text-ink-dark">{phase.result.stopped ? 'Import stopped' : phase.result.full ? 'Your storage is full' : 'Import finished'}</Text>
          <Text className="text-[15px] leading-5 text-ink dark:text-ink-dark">
            {[
              `${n(phase.result.imported, 'post', 'posts')} imported.`,
              phase.result.already ? `${n(phase.result.already, 'post was', 'posts were')} already in.` : '',
              phase.result.failed ? `${n(phase.result.failed, 'post', 'posts')} couldn’t be imported; choose the same files again to try them.` : '',
              phase.result.leftOut ? `${n(phase.result.leftOut, 'photo or video', 'photos or videos')} couldn’t be read and ${phase.result.leftOut === 1 ? 'was' : 'were'} left out.` : '',
              phase.result.full ? 'The rest didn’t fit in your free space.' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          </Text>
          {phase.closeFriends.length ? (
            <View className="gap-2 rounded-2xl bg-surface-raised p-4 dark:bg-surface-raised-dark">
              <Text className="text-[15px] font-bold text-ink dark:text-ink-dark">Invite your Close Friends</Text>
              <Text className="text-[13px] leading-[18px] text-muted dark:text-muted-dark">
                From your download, shown only here. Send them your invite link on Instagram so you can share with them on Circlo.
              </Text>
              <Text className="text-[15px] leading-6 text-ink dark:text-ink-dark">{phase.closeFriends.map((c) => `@${c}`).join('  ·  ')}</Text>
              <Button label="Get my invite link" variant="outline" onPress={() => router.push('/invite')} />
            </View>
          ) : null}
          <Button label="Done" onPress={() => router.back()} />
        </View>
      ) : null}

      {choosing && book ? (
        <Sheet visible onClose={() => setChoosing(null)} title={choosing.title}>
          <ScrollView>
            {choosing.canInherit ? (
              <ChoiceRow
                badge={<Icon name="layers-outline" size={22} color={palette.muted} />}
                title="Same as the rest"
                checked={choosing.current === null}
                onPress={() => {
                  choosing.apply(null);
                  setChoosing(null);
                }}
              />
            ) : null}
            <AudiencePicker
              book={book}
              selected={choosing.current}
              onChange={(a) => {
                if (!a) return;
                choosing.apply(a);
                setChoosing((c) => (c ? { ...c, current: a } : c));
                // One choice closes it; circles can be ticked together, so the sheet stays for those.
                if (a.kind !== 'circles') setChoosing(null);
              }}
            />
            <View className="px-5 pt-3">
              <Button label="Done" onPress={() => setChoosing(null)} />
            </View>
          </ScrollView>
        </Sheet>
      ) : null}
    </ScrollView>
  );
}

function ImportedSoFar({ imports, userId, onRemoved, onError }: { imports: ImportSummary[]; userId?: string; onRemoved: () => void; onError: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  const instagram = imports.find((i) => i.source === 'instagram');
  if (!instagram || !userId) return null;
  const remove = () =>
    showAlert('Remove everything you imported?', `All ${n(instagram.posts, 'post', 'posts')} you imported from Instagram are deleted from Circlo, with their replies and likes. Your posts made in Circlo stay.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await removeImported(userId, 'instagram');
            onRemoved();
          } catch (e) {
            onError(describeError(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  return (
    <Section title="Imported">
      <Row title={`From Instagram: ${n(instagram.posts, 'post', 'posts')}`} subtitle="Change who sees any of them from the post’s menu, like any post.">
        <Button label="Remove all" variant="outline" loading={busy} onPress={remove} />
      </Row>
    </Section>
  );
}

type ReviewProps = {
  download: InstagramDownload;
  plan: ImportPlan;
  setPlan: (p: ImportPlan) => void;
  book: AddressBook | null;
  freeBytes: number | null;
  openYear: number | null;
  setOpenYear: (y: number | null) => void;
  archive: Archive;
  pick: (c: Choosing) => void;
  error?: string;
  onImport: () => void;
  onCancel: () => void;
};

function Review({ download, plan, setPlan, book, freeBytes, openYear, setOpenYear, archive, pick, error, onImport, onCancel }: ReviewProps) {
  const palette = usePalette();
  const items = download.items;
  const counts = useMemo(() => kindCounts(items), [items]);
  const chosen = selected(plan, items);
  const bytes = selectedBytes(plan, items);
  const years = byYear(plan, items);
  const over = freeBytes !== null && bytes > freeBytes;
  const skipped = Object.values(download.skipped).reduce((a, b) => a + (b ?? 0), 0);

  const chip = (audience: Audience | null, onPress: () => void, label: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="flex-row items-center gap-1.5 rounded-full border border-border px-2.5 py-1 dark:border-border-dark">
      {audience && book ? <AudienceBadge book={book} audience={audience} small /> : null}
      <Text numberOfLines={1} className="max-w-[160px] text-[13px] font-semibold text-ink dark:text-ink-dark">
        {audience && book ? audienceLabel(book, audience) : 'Same as the rest'}
      </Text>
      <Icon name="chevron-down" size={14} color={palette.muted} />
    </Pressable>
  );

  return (
    <View>
      <View className="gap-2 p-4">
        <Text className="text-xl font-extrabold text-ink dark:text-ink-dark">Your Instagram</Text>
        <Text className="text-[15px] leading-5 text-muted dark:text-muted-dark">
          {KINDS.filter((k) => counts[k])
            .map((k) => `${counts[k]!.toLocaleString('en')} ${KIND_LABELS[k].toLowerCase()}`)
            .join(', ')}
          {skipped ? `. ${n(skipped, 'photo or video', 'photos and videos')} can’t be imported (a type Circlo can’t show, too big, or not in the files you chose).` : '.'}
        </Text>
      </View>

      <Section title="Who sees them">
        <Row title="Everything you import" subtitle="Change it below for a kind, a year or one post.">
          {chip(plan.defaultAudience, () => pick({ title: 'Who sees your imported posts', current: plan.defaultAudience, canInherit: false, apply: (a) => a && setPlan(withDefault(plan, a)) }), 'Who sees everything you import')}
        </Row>
      </Section>

      <Section title="What to import">
        {KINDS.filter((k) => counts[k]).map((k) => (
          <Row key={k} title={`${KIND_LABELS[k]} · ${counts[k]!.toLocaleString('en')}`} subtitle={k === 'story' ? 'Off to begin with: stories were meant to disappear.' : k === 'archived' ? 'Posts you hid from your profile. They come in as Only me unless you choose otherwise.' : undefined}>
            {plan.kinds[k]
              ? chip(plan.kindAudience[k] ?? null, () => pick({ title: `Who sees your ${KIND_LABELS[k].toLowerCase()}`, current: plan.kindAudience[k] ?? null, canInherit: true, apply: (a) => setPlan(withKindAudience(plan, k, a)) }), `Who sees your ${KIND_LABELS[k].toLowerCase()}`)
              : null}
            <Toggle accessibilityLabel={`Import ${KIND_LABELS[k].toLowerCase()}`} value={plan.kinds[k]} onValueChange={(on) => setPlan(withKind(plan, k, on))} />
          </Row>
        ))}
      </Section>

      <Section title="By year">
        {years.map(({ year, items: inYear }) => {
          const on = inYear.filter((i) => isIncluded(plan, i)).length;
          return (
            <View key={year}>
              <Row title={`${year}`} subtitle={`${on.toLocaleString('en')} of ${n(inYear.length, 'post', 'posts')}`}>
                {chip(plan.yearAudience[year] ?? null, () => pick({ title: `Who sees your posts from ${year}`, current: plan.yearAudience[year] ?? null, canInherit: true, apply: (a) => setPlan(withYearAudience(plan, items, year, a)) }), `Who sees your posts from ${year}`)}
                <Pressable accessibilityRole="checkbox" accessibilityLabel={`Import ${year}`} accessibilityState={{ checked: on === inYear.length }} onPress={() => setPlan(withYear(plan, items, year, on < inYear.length))} hitSlop={8}>
                  <Icon name={on ? 'checkbox' : 'square-outline'} size={22} color={on === inYear.length ? palette.primary : palette.muted} />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={openYear === year ? `Hide ${year}` : `Show ${year}`} onPress={() => setOpenYear(openYear === year ? null : year)} hitSlop={8}>
                  <Icon name={openYear === year ? 'chevron-down' : 'chevron-forward'} size={18} color={palette.muted} />
                </Pressable>
              </Row>
              {openYear === year ? <YearGrid items={inYear} plan={plan} setPlan={setPlan} archive={archive} book={book} pick={pick} /> : null}
            </View>
          );
        })}
      </Section>

      <View className="gap-3 p-4">
        <Text className={`text-[15px] ${over ? 'text-danger dark:text-danger-dark' : 'text-muted dark:text-muted-dark'}`}>
          {`${n(chosen.length, 'post', 'posts')} · about ${formatBytes(bytes)}`}
          {freeBytes !== null ? ` of your ${formatBytes(freeBytes)} free space` : ''}
          {over ? '. Some won’t fit: untick some, or the import stops when your space is full (newest first).' : ''}
        </Text>
        <ErrorText>{error}</ErrorText>
        <Button label={`Import ${n(chosen.length, 'post', 'posts')}`} disabled={!chosen.length || !book} onPress={onImport} />
        <Button label="Choose other files" variant="outline" onPress={onCancel} />
      </View>
    </View>
  );
}

/** How many of a year's posts show as tiles at a time (each is read from the download when shown). */
const TILES = 60;

/** A year's posts as tiles: tap to leave one out or bring it back, "Who" to choose who sees that one. */
function YearGrid({ items, plan, setPlan, archive, book, pick }: { items: ImportItem[]; plan: ImportPlan; setPlan: (p: ImportPlan) => void; archive: Archive; book: AddressBook | null; pick: (c: Choosing) => void }) {
  const palette = usePalette();
  const [shown, setShown] = useState(TILES);
  const [urls, setUrls] = useState<Record<string, string>>({});
  // Each tile's picture is read from the download once, and let go when the year is closed.
  const made = useRef<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    (async () => {
      for (const item of items.slice(0, shown)) {
        const photo = item.media.find((m) => m.type === 'image');
        if (!photo || made.current[item.id]) continue;
        try {
          const url = URL.createObjectURL(await archive.blob(photo.path));
          made.current[item.id] = url;
          if (!live) return;
          setUrls({ ...made.current });
        } catch {
          // shown without a picture
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [items, shown, archive]);
  useEffect(() => () => Object.values(made.current).forEach((u) => URL.revokeObjectURL(u)), []);

  return (
    <View className="px-4 pb-3">
      <View className="flex-row flex-wrap gap-1">
        {items.slice(0, shown).map((item) => {
          const on = isIncluded(plan, item);
          const own = plan.itemAudience[item.id] ?? null;
          const date = new Date(item.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
          return (
            <View key={item.id} className="w-[32%] gap-1">
              <Pressable accessibilityRole="checkbox" accessibilityLabel={`${date}${item.text ? `, ${item.text.slice(0, 60)}` : ''}`} accessibilityState={{ checked: on }} onPress={() => setPlan(withItem(plan, item, !on))} className="relative aspect-square overflow-hidden rounded-lg bg-surface-raised dark:bg-surface-raised-dark">
                {urls[item.id] ? <Image source={{ uri: urls[item.id] }} className={`h-full w-full ${on ? '' : 'opacity-30'}`} contentFit="cover" /> : (
                  <View className="h-full w-full items-center justify-center">
                    <Icon name={item.media[0]?.type === 'video' ? 'play' : 'image-outline'} size={22} color={palette.muted} />
                  </View>
                )}
                <View className="absolute right-1 top-1 rounded-full bg-black/50 p-0.5">
                  <Icon name={on ? 'checkmark-circle' : 'ellipse-outline'} size={18} color="#FFFFFF" />
                </View>
                {item.media.length > 1 ? (
                  <View className="absolute bottom-1 left-1 rounded-md bg-black/60 px-1.5 py-0.5">
                    <Text className="text-xs font-semibold text-white">{item.media.length}</Text>
                  </View>
                ) : null}
              </Pressable>
              {on ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`Who sees the post from ${date}`} onPress={() => pick({ title: `Who sees the post from ${date}`, current: own, canInherit: true, apply: (a) => setPlan(withItemAudience(plan, item, a)) })} className="flex-row items-center gap-1">
                  {book ? <AudienceBadge book={book} audience={audienceOf(plan, item)} small /> : null}
                  <Text numberOfLines={1} className={`shrink text-xs ${own ? 'font-semibold text-ink dark:text-ink-dark' : 'text-muted dark:text-muted-dark'}`}>
                    {book ? audienceLabel(book, audienceOf(plan, item)) : date}
                  </Text>
                </Pressable>
              ) : (
                <Text className="text-xs text-muted dark:text-muted-dark">Left out</Text>
              )}
            </View>
          );
        })}
      </View>
      {items.length > shown ? (
        <View className="pt-3">
          <Button label={`Show ${Math.min(TILES, items.length - shown)} more`} variant="outline" onPress={() => setShown(shown + TILES)} />
        </View>
      ) : null}
    </View>
  );
}
