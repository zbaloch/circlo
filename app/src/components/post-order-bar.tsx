import { Pressable, ScrollView, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { PostOrder, YearCount } from '@/lib/posts';
import { usePalette } from '@/theme/use-palette';

/** What the order button says. Pure. */
export function orderLabel(order: PostOrder): string {
  return order === 'oldest' ? 'Oldest first' : 'Newest first';
}

/** What the list says when a year has nothing to show (a filter on my own profile can leave a year empty). Pure. */
export function emptyYearText(year: number | undefined, media: boolean): string | undefined {
  if (year === undefined) return undefined;
  return `${media ? 'No photos or videos' : 'No posts'} from ${year}.`;
}

const chip = (on: boolean) =>
  `rounded-full border px-3.5 py-1.5 ${
    on
      ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark'
      : 'border-border active:bg-surface-raised dark:border-border-dark dark:active:bg-surface-raised-dark'
  }`;
const label = (on: boolean) => (on ? 'font-semibold text-on-primary dark:text-on-primary-dark' : 'text-ink dark:text-ink-dark');

/**
 * Newest or oldest first, as a chip like the filters beside it (impeccable audit 2026-12-11: it was a blue row of its
 * own above the posts).
 */
export function OrderChip({ order, onOrder }: { order: PostOrder; onOrder: (order: PostOrder) => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${orderLabel(order)}. Show ${order === 'oldest' ? 'newest' : 'oldest'} first`}
      onPress={() => onOrder(order === 'oldest' ? 'newest' : 'oldest')}
      className={`flex-row items-center gap-1.5 ${chip(false)}`}>
      <Icon name="swap-vertical" size={14} color={palette.muted} />
      <Text className={label(false)}>{orderLabel(order)}</Text>
    </Pressable>
  );
}

/**
 * Above a profile's posts and media (owner 2026-12-08: "the ability to order by ascending or descending dates... filter
 * dates by year and filter should show the years that the user has posts"): newest or oldest first, then All years and
 * each year the person has posts I may see. With posts in one year only there's nothing to choose between. On my own
 * profile the order sits with the circle filters (`showOrder` false), and this row only appears with years to pick.
 */
export function PostOrderBar({ order, onOrder, years, year, onYear, showOrder = true }: {
  order: PostOrder;
  onOrder: (order: PostOrder) => void;
  years: YearCount[];
  year: number | undefined;
  onYear: (year: number | undefined) => void;
  showOrder?: boolean;
}) {
  const choices = years.length > 1 || year !== undefined;
  if (!showOrder && !choices) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="grow-0 border-b border-border dark:border-border-dark" contentContainerClassName="items-center gap-2 px-4 py-2.5">
      {showOrder ? <OrderChip order={order} onOrder={onOrder} /> : null}
      {choices ? (
        <>
          {showOrder ? <View className="h-5 w-px bg-border dark:bg-border-dark" /> : null}
          <Pressable accessibilityRole="button" accessibilityState={{ selected: year === undefined }} accessibilityLabel="All years" onPress={() => onYear(undefined)} className={chip(year === undefined)}>
            <Text className={label(year === undefined)}>All years</Text>
          </Pressable>
          {years.map((y) => (
            <Pressable
              key={y.year}
              accessibilityRole="button"
              accessibilityState={{ selected: year === y.year }}
              accessibilityLabel={`${y.year}, ${y.count} ${y.count === 1 ? 'post' : 'posts'}`}
              onPress={() => onYear(y.year)}
              className={chip(year === y.year)}>
              <Text className={label(year === y.year)}>{y.year}</Text>
            </Pressable>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}
