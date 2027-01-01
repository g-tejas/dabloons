import { Canvas, DashPathEffect, Line, Path, Skia, vec } from '@shopify/react-native-skia';
import * as Haptics from 'expo-haptics';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { AccountName, HoldForLedgerNames } from '@/components/account-name';
import { AppColors, Numerals } from '@/constants/theme';
import { formatDate, formatMoney } from '@/lib/format';
import { useMoney } from '@/lib/privacy';
import { homeCurrency } from '@/lib/settings';
import {
  performance,
  priceReturn,
  RANGES,
  type InvestmentData,
  type Range,
} from '@/lib/investments';

const HEIGHT = 220;
const PAD_TOP = 14;
const PAD_BOTTOM = 10;
/** The same muted series colours as Home's donut (and the agent's charts). */
export const SERIES_COLORS = ['#E6E0D6', '#D2A56E', '#8FB69B', '#B7A2C8', '#E58A7A', '#7FA6C4'];

type Mode = 'value' | 'return';
type Series = { key: string; account: string; color: string; values: (number | null)[] };

/**
 * The Investments chart. Value: the holdings stacked, so the total and the mix
 * over time both show. Return: one line per priced holding, from 0% at the
 * start of the range, on price alone (top-ups don't move it). Scrub to read a
 * day; tap a legend entry to pick out one holding.
 */
export function InvestmentsChart({
  data,
  from,
  range,
  onRange,
  groups,
}: {
  data: InvestmentData;
  from: number;
  range: Range;
  onRange: (range: Range) => void;
  /** Top-level holdings to stack, largest first. */
  groups: { account: string; accounts: string[] }[];
}) {
  const { width: windowWidth } = useWindowDimensions();
  const width = Math.max(280, windowWidth - 40);
  const [mode, setMode] = useState<Mode>('value');
  const [highlight, setHighlight] = useState<string | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);

  const dates = data.dates.slice(from);
  const total = useMemo(() => performance(data, groups.flatMap((group) => group.accounts), from), [data, from, groups]);
  const series: Series[] = useMemo(() => {
    if (mode === 'value') {
      return groups.map((group, i) => ({
        key: group.account,
        account: group.account,
        color: SERIES_COLORS[i % SERIES_COLORS.length],
        values: performance(data, group.accounts, from).values,
      }));
    }
    const latest = (account: string) => data.values[account]?.at(-1) ?? 0;
    return [...data.prices]
      .sort((left, right) => latest(right.account) - latest(left.account))
      .map((price, i) => ({
        key: price.account,
        account: price.account,
        color: SERIES_COLORS[i % SERIES_COLORS.length],
        values: priceReturn(price.values, from),
      }));
  }, [data, from, groups, mode]);

  const paths = useMemo(() => drawSeries(series, mode, width), [series, mode, width]);
  const at = scrub ?? dates.length - 1;
  const x = dates.length > 1 ? (at / (dates.length - 1)) * width : 0;

  // Keep sub-day motion on the UI thread. Only a new day needs a React update.
  const lastIndex = useSharedValue<number | null>(null);
  const count = dates.length;
  const pick = (event: { x: number }) => {
    'worklet';
    const index = indexAt(event.x, width, count);
    if (index === lastIndex.value) return;
    lastIndex.value = index;
    scheduleOnRN(setScrub, index);
  };
  const pan = usePanGesture({
    minDistance: 0,
    onBegin: pick,
    onUpdate: pick,
    onFinalize: () => {
      lastIndex.value = null;
      scheduleOnRN(setScrub, null);
    },
  });

  const cash = useMoney();
  const focus = highlight ? series.find((item) => item.key === highlight) : undefined;
  const headline =
    mode === 'value'
      ? cash.money(focus ? (focus.values[at] ?? 0) : (total.values[at] ?? 0))
      : formatPct((focus ?? series[0])?.values[at] ?? null);
  const subline =
    scrub != null
      ? formatDate(dates[at], false)
      : mode === 'value'
        ? cash.hidden
          ? `${formatPct(total.pct)} gain · ${rangeLabel(range)}`
          : `${signed(total.gain)} ${total.pct == null ? '' : `(${formatPct(total.pct)}) `}gain · ${rangeLabel(range)}`
        : `Price return since ${formatDate(dates[0], false)}`;
  const gainColor = mode === 'value' && scrub == null ? (total.gain >= 0 ? AppColors.positive : AppColors.danger) : AppColors.textTertiary;

  return (
    <View>
      <View style={styles.headerRow}>
        <Text style={styles.eyebrow}>
          {focus ? focus.account.toUpperCase() : mode === 'value' ? 'INVESTMENTS' : 'PRICE RETURN'}
        </Text>
        <View style={styles.modes}>
          {(['value', 'return'] as const).map((item) => (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === item }}
              key={item}
              onPress={() => {
                void Haptics.selectionAsync();
                setMode(item);
                setHighlight(null);
              }}
              style={[styles.mode, mode === item && styles.modeSelected]}>
              <Text style={[styles.modeText, mode === item && styles.modeTextSelected]}>
                {item === 'value' ? 'Value' : 'Return'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      <Text style={styles.headline}>{headline}</Text>
      <Text style={[styles.subline, { color: gainColor }]}>{subline}</Text>

      <GestureDetector gesture={pan}>
        <View style={{ height: HEIGHT }}>
          <Canvas style={StyleSheet.absoluteFill}>
            {paths.zero != null ? (
              <Line color={AppColors.border} p1={vec(0, paths.zero)} p2={vec(width, paths.zero)} strokeWidth={1}>
                <DashPathEffect intervals={[4, 4]} />
              </Line>
            ) : null}
            {paths.items.map((item) => {
              const dim = highlight != null && highlight !== item.key;
              return mode === 'value' ? (
                <Path color={item.color} key={item.key} opacity={dim ? 0.18 : 0.82} path={item.path} />
              ) : (
                <Path
                  color={item.color}
                  key={item.key}
                  opacity={dim ? 0.2 : 1}
                  path={item.path}
                  strokeCap="round"
                  strokeJoin="round"
                  strokeWidth={highlight === item.key ? 3 : 2}
                  style="stroke"
                />
              );
            })}
            {scrub != null ? (
              <Line color={AppColors.glassBorder} p1={vec(x, 6)} p2={vec(x, HEIGHT - 4)} strokeWidth={1} />
            ) : null}
          </Canvas>
        </View>
      </GestureDetector>

      <View style={styles.ranges}>
        {RANGES.map((item) => (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: item === range }}
            key={item}
            onPress={() => {
              void Haptics.selectionAsync();
              onRange(item);
            }}
            style={[styles.range, item === range && styles.rangeSelected]}>
            <Text style={[styles.rangeText, item === range && styles.rangeTextSelected]}>{item}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.legend}>
        {series.map((item) => {
          const value = item.values[at];
          const selected = highlight === item.key;
          return (
            <HoldForLedgerNames key={item.key}>
              {(flip) => (
                <Pressable
                  accessibilityLabel={`${item.account}, ${mode === 'value' ? cash.spoken(value ?? 0) : formatPct(value)}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onLongPress={flip}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setHighlight(selected ? null : item.key);
                  }}
                  style={[styles.chip, selected && styles.chipSelected, highlight != null && !selected && styles.chipDim]}>
                  <View style={[styles.dot, { backgroundColor: item.color }]} />
                  <AccountName account={item.account} numberOfLines={1} style={styles.chipName} />
                  <Text style={styles.chipValue}>
                    {mode === 'value' ? cash.money(value ?? 0, homeCurrency(), 0) : formatPct(value)}
                  </Text>
                </Pressable>
              )}
            </HoldForLedgerNames>
          );
        })}
      </View>
    </View>
  );
}

function drawSeries(series: Series[], mode: Mode, width: number) {
  const n = Math.max(...series.map((item) => item.values.length), 0);
  const xAt = (i: number) => (n > 1 ? (i / (n - 1)) * width : 0);
  const inner = HEIGHT - PAD_TOP - PAD_BOTTOM;

  if (mode === 'value') {
    // Stacked areas: each holding sits on the ones before it.
    const tops = series.map(() => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) {
      let sum = 0;
      series.forEach((item, k) => {
        sum += Math.max(0, item.values[i] ?? 0);
        tops[k][i] = sum;
      });
    }
    const max = Math.max(1, ...(tops.at(-1) ?? [1]));
    const yAt = (v: number) => PAD_TOP + (1 - v / max) * inner;
    const items = series.map((item, k) => {
      const path = Skia.PathBuilder.Make();
      path.moveTo(xAt(0), yAt(tops[k][0] ?? 0));
      for (let i = 1; i < n; i++) path.lineTo(xAt(i), yAt(tops[k][i]));
      for (let i = n - 1; i >= 0; i--) path.lineTo(xAt(i), yAt(k ? tops[k - 1][i] : 0));
      return { key: item.key, color: item.color, path: path.close().detach() };
    });
    return { items, zero: null as number | null };
  }

  const all = series.flatMap((item) => item.values.filter((v): v is number => v != null));
  const low = Math.min(0, ...all);
  const high = Math.max(0, ...all);
  const span = high - low || 1;
  const yAt = (v: number) => PAD_TOP + (1 - (v - low) / span) * inner;
  const items = series.map((item) => {
    const path = Skia.PathBuilder.Make();
    let open = false;
    item.values.forEach((v, i) => {
      if (v == null) {
        open = false;
        return;
      }
      if (open) path.lineTo(xAt(i), yAt(v));
      else path.moveTo(xAt(i), yAt(v));
      open = true;
    });
    return { key: item.key, color: item.color, path: path.detach() };
  });
  return { items, zero: yAt(0) };
}

function indexAt(x: number, width: number, count: number) {
  'worklet';
  const ratio = Math.max(0, Math.min(1, x / width));
  return Math.round(ratio * Math.max(0, count - 1));
}

export function formatPct(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(1)}%`;
}

function signed(value: number) {
  return `${value >= 0 ? '+' : '−'}${formatMoney(Math.abs(value), homeCurrency(), 0)}`;
}

function rangeLabel(range: Range) {
  return range === 'ALL' ? 'all time' : range;
}

const styles = StyleSheet.create({
  headerRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  eyebrow: { color: AppColors.textTertiary, flex: 1, fontSize: 11, fontWeight: '700', letterSpacing: 1.1 },
  modes: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 15, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', padding: 2 },
  mode: { borderRadius: 13, paddingHorizontal: 12, paddingVertical: 5 },
  modeSelected: { backgroundColor: AppColors.accent },
  modeText: { color: AppColors.textSecondary, fontSize: 12, fontWeight: '700' },
  modeTextSelected: { color: AppColors.accentText },
  headline: { color: AppColors.paper, fontSize: 34, ...Numerals, fontWeight: '700', letterSpacing: -0.8, marginTop: 4 },
  subline: { fontSize: 13, ...Numerals, fontWeight: '600', marginBottom: 6, marginTop: 2 },
  ranges: { flexDirection: 'row', gap: 6, justifyContent: 'space-between', marginTop: 8 },
  range: { alignItems: 'center', borderRadius: 14, flex: 1, paddingVertical: 7 },
  rangeSelected: { backgroundColor: AppColors.surfaceMuted },
  rangeText: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700' },
  rangeTextSelected: { color: AppColors.coin },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  chip: { alignItems: 'center', backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 6, maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 6 },
  chipSelected: { borderColor: AppColors.accent },
  chipDim: { opacity: 0.5 },
  dot: { borderRadius: 4, height: 8, width: 8 },
  chipName: { color: AppColors.text, flexShrink: 1, fontSize: 12, fontWeight: '600' },
  chipValue: { color: AppColors.textSecondary, fontSize: 12, ...Numerals, fontWeight: '600' },
});
