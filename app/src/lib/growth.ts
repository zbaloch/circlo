/**
 * Growth totals for Circlo's admins (GET /v1/admin/growth; owner request 2026-11-20): counts per day, never who.
 * Settings shows the page only when /v1/me says I'm an admin; the server answers 404 to anyone else.
 */
import { api, ok } from '@/api/client';
import type { paths } from '@/api/schema';

export type Growth = paths['/v1/admin/growth']['get']['responses']['200']['content']['application/json'];
export type GrowthDay = Growth['days'][number];
export type Metric = 'signups' | 'inviteJoins' | 'connections' | 'posts' | 'replies';

export const METRICS: { key: Metric; label: string; short: string }[] = [
  { key: 'signups', label: 'Sign-ups', short: 'Sign-ups' },
  { key: 'inviteJoins', label: 'Joined through an invite', short: 'Joins' },
  { key: 'connections', label: 'Connections made', short: 'Conn.' },
  { key: 'posts', label: 'Posts', short: 'Posts' },
  { key: 'replies', label: 'Replies', short: 'Replies' },
];

export async function fetchGrowth(): Promise<Growth> {
  return ok(await api.GET('/v1/admin/growth'));
}

/** Pure: a metric over the last 7 days (newest first, as the server sends them) and the 7 days before. */
export function lastTwoWeeks(days: GrowthDay[], key: Metric): { thisWeek: number; lastWeek: number } {
  const sum = (from: number) => days.slice(from, from + 7).reduce((n, d) => n + d[key], 0);
  return { thisWeek: sum(0), lastWeek: sum(7) };
}

/** Pure: how a week compares with the one before: "+3", "−2", "same". */
export function change(thisWeek: number, lastWeek: number): string {
  const d = thisWeek - lastWeek;
  return d === 0 ? 'same' : d > 0 ? `+${d}` : `−${-d}`;
}

/** Pure: a metric's daily counts, oldest day first (the server sends newest first), for drawing left to right. */
export function oldestFirst(days: GrowthDay[], key: Metric): number[] {
  return days.map((d) => d[key]).reverse();
}

/**
 * Pure: the chart's y-axis ticks for counts up to `max`: from 0 in whole steps of 1, 2 or 5 × 10ⁿ, at most four steps,
 * the last at or above `max`. 0 → [0, 1], so an empty month still has a scale.
 */
export function yTicks(max: number): number[] {
  let step = 1;
  for (let p = 1; max / step > 4; p *= 10) step = [1, 2, 5, 10].map((m) => m * p).find((s) => max / s <= 4) ?? 10 * p;
  const top = Math.max(step, Math.ceil(max / step) * step);
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

/** Pure: an SVG path through `values`, spread across `width`, with 0 at the bottom of `height` and `max` at the top. */
export function linePath(values: number[], max: number, width: number, height: number): string {
  const dx = values.length > 1 ? width / (values.length - 1) : 0;
  const r = (v: number) => Math.round(v * 100) / 100;
  return values.map((v, i) => `${i ? 'L' : 'M'}${r(i * dx)},${r(height - (v / max) * height)}`).join('');
}

/** Pure: which of `count` days is nearest to `x` across a plot `width` wide (for touching the chart). */
export function dayAt(x: number, count: number, width: number): number {
  if (count < 2) return 0;
  return Math.min(count - 1, Math.max(0, Math.round((x / width) * (count - 1))));
}

/** Pure: "20 Nov" for a UTC date like 2026-11-20. */
export function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
