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

/**
 * Above a profile's posts and media (owner 2026-12-08: "the ability to order by ascending or descending dates... filter
 * dates by year and filter should show the years that the user has posts"): newest or oldest first, then All years and
 * each year the person has posts I may see. With posts in one year only there's nothing to choose between.
 */
export function PostOrderBar({ order, onOrder, years, year, onYear }: {
  order: PostOrder;
  onOrder: (order: PostOrder) => void;
  years: YearCount[];
  year: number | undefined;
  onYear: (year: number | undefined) => void;
}) {
  const palette = usePalette();
  const chip = (on: boolean) =>
    `rounded-full border px-3.5 py-1.5 ${
      on
        ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark'
        : 'border-border active:bg-surface-raised dark:border-border-dark dark:active:bg-surface-raised-dark'
    }`;
  const label = (on: boolean) => (on ? 'font-semibold text-on-primary dark:text-on-primary-dark' : 'text-ink dark:text-ink-dark');
  const choices = years.length > 1 || year !== undefined;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="grow-0 border-b border-border dark:border-border-dark" contentContainerClassName="items-center gap-2 px-4 py-2.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${orderLabel(order)}. Show ${order === 'oldest' ? 'newest' : 'oldest'} first`}
        onPress={() => onOrder(order === 'oldest' ? 'newest' : 'oldest')}
        className="flex-row items-center gap-1.5 rounded-full px-1 py-1.5 active:opacity-60">
        <Icon name="swap-vertical" size={16} color={palette.primary} />
        <Text className="font-semibold text-primary dark:text-primary-dark">{orderLabel(order)}</Text>
      </Pressable>
      {choices ? (
        <>
          <View className="h-5 w-px bg-border dark:bg-border-dark" />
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
