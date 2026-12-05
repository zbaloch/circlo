/**
 * The review before an import (PLAN.md "Importers", rule 4, owner 2026-12-04): one audience for the whole import,
 * chosen first (it starts as Only me), then changed for a kind (posts, reels, stories, archived), a year or a single
 * post, and anything unticked is left out. The most specific choice wins: a post's own, then its year's, then its
 * kind's, then the default. What fits in the free storage is ticked to begin with, newest first. Archived posts (hidden
 * from the profile on Instagram) come in as Only me whatever the whole import's audience is (owner 2026-12-05), until
 * the person picks something else for them. Pure.
 */
import type { Audience } from './addressbook';
import type { ImportItem, ImportKind } from './import-download';

export type ImportPlan = {
  defaultAudience: Audience;
  kinds: Record<ImportKind, boolean>;
  kindAudience: Partial<Record<ImportKind, Audience>>;
  yearAudience: Record<number, Audience>;
  itemAudience: Record<string, Audience>;
  /** Items unticked (by id). */
  excluded: string[];
};

export const KIND_LABELS: Record<ImportKind, string> = {
  post: 'Posts',
  reel: 'Reels',
  story: 'Stories',
  archived: 'Archived posts',
  album: 'Albums',
  other: 'Other photos and videos',
  memory: 'Memories',
};

/** Stories were meant to vanish, so they start off (owner 2026-12-04); archived posts are in, as Only me (owner 2026-12-05). */
const KINDS_ON: Record<ImportKind, boolean> = { post: true, reel: true, story: false, archived: true, album: true, other: true, memory: true };

export const yearOf = (item: ImportItem) => new Date(item.at).getUTCFullYear();
export const bytesOf = (item: ImportItem) => item.media.reduce((n, m) => n + m.bytes, 0);

/** A new review: Only me, posts, reels and archived posts (those as Only me), as many of the newest as fit in `freeBytes`. */
export function newPlan(items: ImportItem[], freeBytes: number): ImportPlan {
  const excluded: string[] = [];
  let left = freeBytes;
  for (const item of items) {
    if (!KINDS_ON[item.kind]) continue;
    const size = bytesOf(item);
    if (size > left) excluded.push(item.id);
    else left -= size;
  }
  return { defaultAudience: { kind: 'onlyMe' }, kinds: { ...KINDS_ON }, kindAudience: { archived: { kind: 'onlyMe' } }, yearAudience: {}, itemAudience: {}, excluded };
}

export function isIncluded(plan: ImportPlan, item: ImportItem): boolean {
  return plan.kinds[item.kind] && !plan.excluded.includes(item.id);
}

export function audienceOf(plan: ImportPlan, item: ImportItem): Audience {
  return plan.itemAudience[item.id] ?? plan.yearAudience[yearOf(item)] ?? plan.kindAudience[item.kind] ?? plan.defaultAudience;
}

export function selected(plan: ImportPlan, items: ImportItem[]): ImportItem[] {
  return items.filter((i) => isIncluded(plan, i));
}

export function selectedBytes(plan: ImportPlan, items: ImportItem[]): number {
  return selected(plan, items).reduce((n, i) => n + bytesOf(i), 0);
}

/** Years with their items, newest first, of the kinds that are switched on. */
export function byYear(plan: ImportPlan, items: ImportItem[]): { year: number; items: ImportItem[] }[] {
  const years = new Map<number, ImportItem[]>();
  for (const i of items) {
    if (!plan.kinds[i.kind]) continue;
    const y = yearOf(i);
    years.set(y, [...(years.get(y) ?? []), i]);
  }
  return [...years.entries()].sort((a, b) => b[0] - a[0]).map(([year, list]) => ({ year, items: list }));
}

export function kindCounts(items: ImportItem[]): Partial<Record<ImportKind, number>> {
  const out: Partial<Record<ImportKind, number>> = {};
  for (const i of items) out[i.kind] = (out[i.kind] ?? 0) + 1;
  return out;
}

// ---- changes (each returns a new plan) ----

/** The whole import's audience. Choices made for a kind, year or post stay. */
export const withDefault = (plan: ImportPlan, audience: Audience): ImportPlan => ({ ...plan, defaultAudience: audience });

export const withKind = (plan: ImportPlan, kind: ImportKind, on: boolean): ImportPlan => ({ ...plan, kinds: { ...plan.kinds, [kind]: on } });

/** `audience` null: back to the default. */
export function withKindAudience(plan: ImportPlan, kind: ImportKind, audience: Audience | null): ImportPlan {
  const kindAudience = { ...plan.kindAudience };
  if (audience) kindAudience[kind] = audience;
  else delete kindAudience[kind];
  return { ...plan, kindAudience };
}

/** A year's audience; it replaces choices made for its single posts, so the year reads as one. */
export function withYearAudience(plan: ImportPlan, items: ImportItem[], year: number, audience: Audience | null): ImportPlan {
  const yearAudience = { ...plan.yearAudience };
  if (audience) yearAudience[year] = audience;
  else delete yearAudience[year];
  const itemAudience = { ...plan.itemAudience };
  for (const i of items) if (yearOf(i) === year) delete itemAudience[i.id];
  return { ...plan, yearAudience, itemAudience };
}

export function withItemAudience(plan: ImportPlan, item: ImportItem, audience: Audience | null): ImportPlan {
  const itemAudience = { ...plan.itemAudience };
  if (audience) itemAudience[item.id] = audience;
  else delete itemAudience[item.id];
  return { ...plan, itemAudience };
}

export function withItem(plan: ImportPlan, item: ImportItem, on: boolean): ImportPlan {
  const excluded = plan.excluded.filter((id) => id !== item.id);
  return { ...plan, excluded: on ? excluded : [...excluded, item.id] };
}

/** Ticks or unticks a whole year. */
export function withYear(plan: ImportPlan, items: ImportItem[], year: number, on: boolean): ImportPlan {
  const ids = new Set(items.filter((i) => yearOf(i) === year).map((i) => i.id));
  const excluded = plan.excluded.filter((id) => !ids.has(id));
  return { ...plan, excluded: on ? excluded : [...excluded, ...ids] };
}
