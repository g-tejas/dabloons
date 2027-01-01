import {
  Circle,
  Group,
  LinearGradient,
  Line,
  Path,
  Skia,
  vec,
} from '@shopify/react-native-skia';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import {
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { ChartCanvas, CoinMarker } from '@/components/finance/coin-marker';
import { AppColors, Numerals } from '@/constants/theme';
import { formatDate, formatMoney } from '@/lib/format';
import { percentChange, useMoney } from '@/lib/privacy';
import type { LedgerPoint } from '@/lib/ledger';

const CHART_HEIGHT = 220;
const PERIODS = [
  { label: '1W', days: 7 },
  { label: '1M', days: 30 },
  { label: '3M', days: 90 },
  { label: '1Y', days: 365 },
  { label: 'ALL', days: Number.POSITIVE_INFINITY },
] as const;
export type ChartPeriod = (typeof PERIODS)[number]['label'];

/**
 * Where a period starts in a list of days (oldest first), as the chart counts
 * it: the last day before it, whose balance the change is measured from (the
 * first day when there is none).
 */
export function periodBaseline(dates: string[], period: ChartPeriod) {
  const days = PERIODS.find((item) => item.label === period)?.days ?? Number.POSITIVE_INFINITY;
  if (!dates.length || !Number.isFinite(days)) return 0;
  const cutoff = ledgerTimestamp(dates.at(-1)!) - days * 24 * 60 * 60 * 1000;
  let at = 0;
  for (let i = 0; i < dates.length && ledgerTimestamp(dates[i]) < cutoff; i += 1) at = i;
  return at;
}

export function LedgerChart({
  points,
  preview,
  eyebrow = 'BALANCE',
  period: shownPeriod,
  onPeriod,
}: {
  points: LedgerPoint[];
  preview: boolean;
  eyebrow?: string;
  /** The period shown, when the screen keeps it (its rows follow it too). */
  period?: ChartPeriod;
  onPeriod?: (period: ChartPeriod) => void;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const width = Math.max(280, windowWidth - 40);
  const [ownPeriod, setOwnPeriod] = useState<ChartPeriod>('3M');
  const period = shownPeriod ?? ownPeriod;
  const setPeriod = (next: ChartPeriod) => {
    setOwnPeriod(next);
    onPeriod?.(next);
  };
  const days = PERIODS.find((item) => item.label === period)?.days || Number.POSITIVE_INFINITY;
  const visiblePoints = useMemo(
    () => pointsForPeriod(points, days),
    [days, points],
  );
  const chart = useMemo(() => createChart(visiblePoints, width, CHART_HEIGHT), [visiblePoints, width]);
  const [displayedIndex, setDisplayedIndex] = useState(Math.max(0, visiblePoints.length - 1));
  const scrubProgress = useSharedValue(1);
  const scrubbing = useSharedValue(0);

  const selectedIndex = useDerivedValue(() => {
    const ratio = Math.max(0, Math.min(1, scrubProgress.value));
    return Math.round(ratio * Math.max(0, visiblePoints.length - 1));
  });
  const indicatorX = useDerivedValue(() => chart.coordinates[selectedIndex.value]?.x || 0);
  const indicatorY = useDerivedValue(() => chart.coordinates[selectedIndex.value]?.y || CHART_HEIGHT / 2);
  const coinOpacity = useDerivedValue(() => 1 - scrubbing.value);
  const indicatorStart = useDerivedValue(() => vec(indicatorX.value, 12));
  const indicatorEnd = useDerivedValue(() => vec(indicatorX.value, CHART_HEIGHT - 10));

  const announceIndex = useCallback((index: number) => {
    setDisplayedIndex(index);
    void Haptics.selectionAsync();
  }, []);

  useAnimatedReaction(
    () => selectedIndex.value,
    (next, previous) => {
      if (next !== previous) scheduleOnRN(announceIndex, next);
    },
  );

  const gesture = usePanGesture({
    minDistance: 0,
    onBegin: (event) => {
      scrubbing.value = withTiming(1, { duration: 120 });
      scrubProgress.value = Math.max(0, Math.min(1, event.x / width));
    },
    onUpdate: (event) => {
      scrubProgress.value = Math.max(0, Math.min(1, event.x / width));
    },
    onFinalize: () => {
      scrubbing.value = withTiming(0, { duration: 180 });
      scrubProgress.value = withTiming(1, { duration: 220 });
    },
  });

  const selected = visiblePoints[displayedIndex] || visiblePoints.at(-1);
  const first = visiblePoints[0];
  const latest = visiblePoints.at(-1);
  const change = first && latest ? latest.value - first.value : 0;
  const positive = change >= 0;
  const cash = useMoney();

  return (
    <View>
      <View style={styles.valueHeader}>
        <Text style={styles.eyebrow}>{preview ? 'PREVIEW' : eyebrow}</Text>
        <RollingMoney value={selected?.value || 0} />
        <Text style={[styles.change, { color: positive ? AppColors.positive : AppColors.danger }]}>
          {cash.hidden ? percentChange(change, first?.value ?? 0) || '—' : `${positive ? '+' : ''}${formatMoney(change)}`} ·{' '}
          {selected ? formatDate(selected.date, false) : 'Today'}
        </Text>
      </View>

      <GestureDetector gesture={gesture}>
        <View style={{ height: CHART_HEIGHT }}>
          <ChartCanvas>
            <Path path={chart.areaPath}>
              <LinearGradient
                colors={['rgba(230,224,214,0.20)', 'rgba(230,224,214,0.01)']}
                end={vec(0, CHART_HEIGHT)}
                start={vec(0, 20)}
              />
            </Path>
            <Path
              color={AppColors.accent}
              path={chart.linePath}
              strokeCap="round"
              strokeJoin="round"
              strokeWidth={3.5}
              style="stroke"
            />
            {latest ? (
              <Group opacity={coinOpacity}>
                <CoinMarker {...chart.coordinates[chart.coordinates.length - 1]} />
              </Group>
            ) : null}
            <Group opacity={scrubbing}>
              <Line
                color={AppColors.glassBorder}
                p1={indicatorStart}
                p2={indicatorEnd}
                strokeWidth={1}
              />
              <Circle color={AppColors.background} cx={indicatorX} cy={indicatorY} r={6.5} />
              <Circle color={AppColors.coin} cx={indicatorX} cy={indicatorY} r={4.5} />
            </Group>
          </ChartCanvas>
        </View>
      </GestureDetector>

      <View style={styles.periods}>
        {PERIODS.map((item) => {
          const selectedPeriod = item.label === period;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Net worth range ${item.label}`}
              accessibilityState={{ selected: selectedPeriod }}
              key={item.label}
              onPress={() => {
                setPeriod(item.label);
                setDisplayedIndex(Math.max(0, pointsForPeriod(points, item.days).length - 1));
                scrubProgress.value = 1;
                void Haptics.selectionAsync();
              }}
              style={[styles.period, selectedPeriod && styles.periodSelected]}>
              <Text style={[styles.periodText, selectedPeriod && styles.periodTextSelected]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function RollingMoney({ value }: { value: number }) {
  const cash = useMoney();
  const formatted = cash.money(value);
  return (
    <View accessibilityLabel={cash.spoken(value)} accessible style={styles.rollingValue}>
      {[...formatted].map((character, index) =>
        /\d/.test(character) ? (
          <RollingDigit digit={Number(character)} key={`digit-${index}`} />
        ) : (
          <Text key={`separator-${index}`} style={styles.valueCharacter}>{character}</Text>
        ),
      )}
    </View>
  );
}

function RollingDigit({ digit }: { digit: number }) {
  const [position] = useState(() => new Animated.Value(digit));
  useEffect(() => {
    Animated.spring(position, {
      damping: 19,
      mass: 0.7,
      stiffness: 185,
      toValue: digit,
      useNativeDriver: true,
    }).start();
  }, [digit, position]);
  const translateY = position.interpolate({
    inputRange: [0, 9],
    outputRange: [0, -9 * 56],
  });
  return (
    <View style={styles.digitWindow}>
      <Animated.View style={{ transform: [{ translateY }] }}>
        {Array.from({ length: 10 }, (_, value) => (
          <Text key={value} style={styles.digit}>{value}</Text>
        ))}
      </Animated.View>
    </View>
  );
}

function createChart(points: LedgerPoint[], width: number, height: number) {
  const safePoints = points.length ? points : [{ date: '', value: 0 }, { date: '', value: 0 }];
  const values = safePoints.map((point) => point.value);
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const range = Math.max(1, maximum - minimum);
  const top = 18;
  const bottom = height - 16;
  const timestamps = safePoints.map((point) => ledgerTimestamp(point.date));
  const firstTimestamp = Math.min(...timestamps);
  const timestampRange = Math.max(1, Math.max(...timestamps) - firstTimestamp);
  const coordinates = safePoints.map((point, index) => ({
    x: ((timestamps[index] - firstTimestamp) / timestampRange) * width,
    y: bottom - ((point.value - minimum) / range) * (bottom - top),
  }));
  const lineBuilder = Skia.PathBuilder.Make();
  lineBuilder.moveTo(coordinates[0].x, coordinates[0].y);
  for (let index = 1; index < coordinates.length; index += 1) {
    const previous = coordinates[index - 1];
    const current = coordinates[index];
    const midpoint = (previous.x + current.x) / 2;
    lineBuilder.cubicTo(midpoint, previous.y, midpoint, current.y, current.x, current.y);
  }
  const linePath = lineBuilder.detach();
  const areaBuilder = Skia.PathBuilder.MakeFromPath(linePath);
  areaBuilder.lineTo(width, height);
  areaBuilder.lineTo(0, height);
  areaBuilder.close();
  const areaPath = areaBuilder.detach();
  return { areaPath, coordinates, linePath };
}

function pointsForPeriod(points: LedgerPoint[], days: number) {
  if (!points.length || !Number.isFinite(days)) return points;
  const latest = ledgerTimestamp(points.at(-1)?.date || '');
  const cutoff = latest - days * 24 * 60 * 60 * 1000;
  const inPeriod = points.filter((point) => ledgerTimestamp(point.date) >= cutoff);
  const previous = [...points].reverse().find((point) => ledgerTimestamp(point.date) < cutoff);
  if (!previous) return inPeriod;
  const cutoffDate = new Date(cutoff).toISOString().slice(0, 10);
  return [{ date: cutoffDate, value: previous.value }, ...inPeriod];
}

function ledgerTimestamp(date: string) {
  const timestamp = Date.parse(`${date}T12:00:00Z`);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

const styles = StyleSheet.create({
  valueHeader: { gap: 3, paddingHorizontal: 4 },
  eyebrow: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1.1 },
  rollingValue: { alignItems: 'center', flexDirection: 'row', height: 56, overflow: 'hidden' },
  valueCharacter: { color: AppColors.paper, fontSize: 48, fontWeight: '500', letterSpacing: -2, lineHeight: 56 },
  digitWindow: { height: 56, overflow: 'hidden', width: 27 },
  digit: { color: AppColors.paper, fontSize: 48, ...Numerals, fontWeight: '500', height: 56, letterSpacing: -2, lineHeight: 56, textAlign: 'center' },
  change: { fontSize: 14, ...Numerals, fontWeight: '600' },
  periods: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  period: { alignItems: 'center', borderRadius: 18, minWidth: 48, paddingHorizontal: 12, paddingVertical: 8 },
  periodSelected: { backgroundColor: AppColors.surfaceMuted },
  periodText: { color: AppColors.textTertiary, fontSize: 13, fontWeight: '700' },
  periodTextSelected: { color: AppColors.coin },
});
