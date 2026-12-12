import { useState } from 'react';
import { Pressable, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg';

import { svgA11y } from '@/components/ui/svg-a11y';
import { Text } from '@/components/ui/text';
import { dayAt, linePath, METRICS, oldestFirst, shortDate, yTicks, type GrowthDay } from '@/lib/growth';
import { usePalette } from '@/theme/use-palette';

const n = (v: number) => v.toLocaleString('en');

// Room around the plot for the axis labels.
const LEFT = 34;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 24;
const HEIGHT = 200;

/**
 * The Growth page's 30 days as one line per metric (owner 2026-12-12), oldest on the left, on one 0-based axis. The
 * legend names each line and gives its total, or one day's counts while a finger (or the mouse) is on the chart, so no
 * line is known by its colour alone; the page's table has every number too.
 */
export function GrowthChart({ days }: { days: GrowthDay[] }) {
  const palette = usePalette();
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number>();

  const ordered = [...days].reverse();
  const series = METRICS.map((m, i) => ({ ...m, color: palette.chart[i], values: oldestFirst(days, m.key) }));
  const ticks = yTicks(Math.max(0, ...series.flatMap((s) => s.values)));
  const top = ticks[ticks.length - 1];
  const plotW = Math.max(0, width - LEFT - RIGHT);
  const plotH = HEIGHT - TOP - BOTTOM;
  const x = (i: number) => (ordered.length > 1 ? (i / (ordered.length - 1)) * plotW : 0);
  const y = (v: number) => plotH - (v / top) * plotH;
  const totals = series.map((s) => s.values.reduce((a, b) => a + b, 0));
  const day = picked === undefined ? undefined : ordered[picked];
  const xLabels = ordered.length > 2 ? [0, Math.floor((ordered.length - 1) / 2), ordered.length - 1] : ordered.map((_, i) => i);

  const pick = (e: GestureResponderEvent) => {
    if (plotW > 0 && ordered.length) setPicked(dayAt(e.nativeEvent.locationX - LEFT, ordered.length, plotW));
  };

  return (
    <View className="px-4">
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Line chart of the last ${ordered.length} days: ${series.map((s, i) => `${s.label} ${totals[i]}`).join(', ')}.`}
        className="h-[200px]"
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onResponderGrant={pick}
        onResponderMove={pick}>
        {width > 0 && (
          <Svg width={width} height={HEIGHT} {...svgA11y(undefined)}>
            <G x={LEFT} y={TOP}>
              {ticks.map((t) => (
                <G key={t}>
                  <Line x1={0} x2={plotW} y1={y(t)} y2={y(t)} stroke={palette.border} strokeWidth={1} />
                  <SvgText x={-8} y={y(t) + 4} fontSize={11} fill={palette.muted} textAnchor="end">
                    {n(t)}
                  </SvgText>
                </G>
              ))}
              {xLabels.map((i) => (
                <SvgText
                  key={ordered[i].date}
                  x={x(i)}
                  y={plotH + 18}
                  fontSize={11}
                  fill={palette.muted}
                  textAnchor={i === 0 ? 'start' : i === ordered.length - 1 ? 'end' : 'middle'}>
                  {shortDate(ordered[i].date)}
                </SvgText>
              ))}
              {picked !== undefined && <Line x1={x(picked)} x2={x(picked)} y1={0} y2={plotH} stroke={palette.muted} strokeWidth={1} />}
              {/* The first metric last, so it's drawn on top where lines meet. */}
              {[...series].reverse().map((s) => (
                <Path
                  key={s.key}
                  d={linePath(s.values, top, plotW, plotH)}
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  fill="none"
                />
              ))}
              {series.map((s) => {
                const i = picked ?? s.values.length - 1;
                return <Circle key={s.key} cx={x(i)} cy={y(s.values[i] ?? 0)} r={4} fill={s.color} stroke={palette.surface} strokeWidth={2} />;
              })}
            </G>
          </Svg>
        )}
      </View>

      <View className="flex-row items-baseline justify-between pt-3">
        <Text className="text-[13px] font-semibold text-ink dark:text-ink-dark">{day ? shortDate(day.date) : `All ${ordered.length} days`}</Text>
        {day ? (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setPicked(undefined)}>
            <Text className="text-[13px] font-semibold text-primary dark:text-primary-dark">Show totals</Text>
          </Pressable>
        ) : (
          <Text className="text-[12px] text-muted dark:text-muted-dark">Touch the chart to see one day</Text>
        )}
      </View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-1 pt-1">
        {series.map((s, i) => (
          <View key={s.key} className="flex-row items-center gap-1.5">
            <Svg width={16} height={8} {...svgA11y(undefined)}>
              <Line x1={2} x2={14} y1={4} y2={4} stroke={s.color} strokeWidth={3} strokeLinecap="round" />
            </Svg>
            <Text className="text-[13px] text-muted dark:text-muted-dark">{s.label}</Text>
            <Text className="text-[13px] font-semibold text-ink dark:text-ink-dark">{n(day ? day[s.key] : totals[i])}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
