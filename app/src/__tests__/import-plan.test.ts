import {
  audienceOf,
  byYear,
  isIncluded,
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
} from '@/lib/import-plan';
import type { ImportItem, ImportKind } from '@/lib/instagram-import';

const item = (id: string, kind: ImportKind, iso: string, bytes = 10): ImportItem => ({
  id,
  kind,
  at: Date.parse(iso),
  text: id,
  media: [{ path: `${id}.jpg`, type: 'image', bytes }],
});

// Newest first, as the reader gives them.
const ITEMS = [
  item('s1', 'story', '2024-01-05T00:00:00Z'),
  item('r1', 'reel', '2023-01-02T00:00:00Z'),
  item('p3', 'post', '2022-07-01T00:00:00Z'),
  item('p2', 'post', '2022-02-01T00:00:00Z'),
  item('p1', 'post', '2019-05-01T00:00:00Z'),
  item('a1', 'archived', '2018-01-01T00:00:00Z'),
];
const FAMILY = { kind: 'circles' as const, ids: [1] };
const FRIENDS = { kind: 'circles' as const, ids: [2] };

describe('the review before an import (owner: choose who sees it while importing)', () => {
  it('starts as Only me, with posts, reels and archived posts; stories are off', () => {
    const plan = newPlan(ITEMS, 1e9);
    expect(plan.defaultAudience).toEqual({ kind: 'onlyMe' });
    expect(selected(plan, ITEMS).map((i) => i.id)).toEqual(['r1', 'p3', 'p2', 'p1', 'a1']);
    expect(ITEMS.every((i) => audienceOf(plan, i).kind === 'onlyMe')).toBe(true);
  });

  it('one audience for the whole import, chosen first; archived posts stay Only me until I choose for them', () => {
    let plan = withDefault(newPlan(ITEMS, 1e9), FAMILY);
    expect(selected(plan, ITEMS).map((i) => audienceOf(plan, i))).toEqual([FAMILY, FAMILY, FAMILY, FAMILY, { kind: 'onlyMe' }]);
    plan = withKindAudience(plan, 'archived', null);
    expect(audienceOf(plan, ITEMS[5])).toEqual(FAMILY);
  });

  it('then changed for a kind, a year or a single post: the most specific choice wins', () => {
    let plan = withDefault(newPlan(ITEMS, 1e9), FAMILY);
    plan = withKindAudience(plan, 'reel', { kind: 'everyone' });
    plan = withYearAudience(plan, ITEMS, 2022, FRIENDS);
    plan = withItemAudience(plan, ITEMS[3], { kind: 'onlyMe' }); // p2, in 2022
    const who = Object.fromEntries(ITEMS.map((i) => [i.id, audienceOf(plan, i)]));
    expect(who).toMatchObject({ r1: { kind: 'everyone' }, p3: FRIENDS, p2: { kind: 'onlyMe' }, p1: FAMILY });
    // Changing the whole import later keeps those choices.
    expect(audienceOf(withDefault(plan, { kind: 'onlyMe' }), ITEMS[2])).toEqual(FRIENDS);
    // Choosing for a year again replaces its single posts' choices; null goes back to the default.
    plan = withYearAudience(plan, ITEMS, 2022, null);
    expect(audienceOf(plan, ITEMS[3])).toEqual(FAMILY);
    expect(audienceOf(withKindAudience(plan, 'reel', null), ITEMS[1])).toEqual(FAMILY);
  });

  it('anything can be left out: a post, a year, a kind; and stories switched on', () => {
    let plan = newPlan(ITEMS, 1e9);
    plan = withItem(plan, ITEMS[2], false);
    expect(isIncluded(plan, ITEMS[2])).toBe(false);
    plan = withYear(plan, ITEMS, 2022, false);
    expect(selected(plan, ITEMS).map((i) => i.id)).toEqual(['r1', 'p1', 'a1']);
    plan = withYear(plan, ITEMS, 2022, true);
    plan = withKind(withKind(plan, 'reel', false), 'story', true);
    expect(selected(plan, ITEMS).map((i) => i.id)).toEqual(['s1', 'p3', 'p2', 'p1', 'a1']);
    expect(byYear(plan, ITEMS).map((y) => [y.year, y.items.length])).toEqual([[2024, 1], [2022, 2], [2019, 1], [2018, 1]]);
  });

  it('what fits in my free storage is ticked, newest first', () => {
    const plan = newPlan(ITEMS, 25); // room for two of the 10-byte items
    expect(selected(plan, ITEMS).map((i) => i.id)).toEqual(['r1', 'p3']);
    expect(selectedBytes(plan, ITEMS)).toBe(20);
  });
});
