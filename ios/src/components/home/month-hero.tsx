import Ionicons from '@expo/vector-icons/Ionicons';
import { Canvas, Circle, DashPathEffect, Group, Line, LinearGradient, Path, RoundedRect, Skia, type SkPath, vec } from '@shopify/react-native-skia';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, type PanGesture } from 'react-native-gesture-handler';
import { Easing, interpolate, useDerivedValue, useSharedValue, withDelay, withRepeat, withTiming } from 'react-native-reanimated';

import { AppColors, Numerals } from '@/constants/theme';
import type { Budget, MonthPace } from '@/lib/ledger-db';
import { useMoney } from '@/lib/privacy';
import { homeCurrency } from '@/lib/settings';

import { BudgetCard } from './budget-card';
import { Money } from './ui';

// The chart: the running totals above, the days' bars in a strip below.
const LINE_TOP = 18;
const BASE = 148;
const BAR_TOP = 162;
const HEIGHT = 190;
const GAP = 2;

/**
 * Home's headline: what this month has cost so far against a usual month (the
 * median of the months before it, `loadHomeStats`). The chart draws this
 * month's running total over the usual one, where it is heading if the rest
 * of the month goes as usual, and each day's spending below; touch and slide
 * along it to read any day.
 */
export function MonthHero({ pace, budget, onScrubbing }: { pace: MonthPace; budget?: Budget; onScrubbing: (active: boolean) => void }) {
  const cash = useMoney();
  const limit = budget?.monthly && budget.elapsed ? budget.amount : undefined;
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);

  const numbers = useMemo(() => {
    const running: number[] = [];
    for (const amount of pace.days) running.push((running.at(-1) ?? 0) + amount);
    const total = running.at(-1) ?? 0;
    // The dotted guide is the target. Forecast the remaining days from history,
    // not the target itself (or a large bill on the first day repeated 31 times).
    const usual = limit ? Array.from({ length: pace.length }, (_, i) => limit * (i + 1) / pace.length) : pace.usual;
    const forecast = pace.usual.length ? pace.usual : limit ? Array.from({ length: pace.length }, (_, i) => total * (i + 1) / pace.day) : [];
    const projection = forecast.slice(pace.day - 1).map((v) => total + v - forecast[pace.day - 1]);
    return { running, spent: total, usual: usual.length ? usual : null, usualNow: usual[pace.day - 1] ?? 0,
      usualEnd: usual.at(-1) ?? 0, projection, heading: projection.at(-1) ?? total };
  }, [pace, limit]);
  const chart = useMemo(() => (width ? draw(pace, numbers, width) : null), [pace, numbers, width]);

  const progress = useSharedValue(0);
  const pulse = useSharedValue(0);
  const drawn = chart !== null;
  useEffect(() => {
    if (!drawn) return;
    progress.set(withTiming(1, { duration: 1100, easing: Easing.out(Easing.cubic) }));
    pulse.set(withDelay(1000, withRepeat(withTiming(1, { duration: 1500, easing: Easing.out(Easing.quad) }), 3, false)));
  }, [drawn, progress, pulse]);
  const usualOpacity = useDerivedValue(() => interpolate(progress.get(), [0, 0.35], [0, 1], 'clamp'));
  const lateOpacity = useDerivedValue(() => interpolate(progress.get(), [0.75, 1], [0, 1], 'clamp'));
  const haloRadius = useDerivedValue(() => 5 + pulse.get() * 12);
  const haloOpacity = useDerivedValue(() => (pulse.get() > 0 ? (1 - pulse.get()) * 0.45 : 0));

  const month = monthName(pace.key);
  const day = selected;
  const amount = day === null ? numbers.spent : numbers.running[day];

  const pick = (x: number) => {
    if (!width) return;
    const index = Math.max(0, Math.min(pace.day - 1, Math.floor((x / width) * pace.length)));
    if (index !== selected) void Haptics.selectionAsync();
    setSelected(index);
  };
  const scrub = (gesture: PanGesture) =>
    gesture
      .runOnJS(true)
      .onStart((event) => {
        onScrubbing(true);
        pick(event.x);
      })
      .onUpdate((event) => pick(event.x))
      .onEnd(() => {
        setSelected(null);
        onScrubbing(false);
      });
  const gesture = Gesture.Race(
    scrub(Gesture.Pan().activeOffsetX([-6, 6]).failOffsetY([-12, 12])),
    scrub(Gesture.Pan().activateAfterLongPress(220)),
  );

  const status = paceLine(numbers, cash, limit ? 'budget pace' : 'your usual pace');
  const x = (index: number) => ((index + 0.5) / pace.length) * width;
  const todayX = x(pace.day - 1);

  return (
    <View>
      <Text style={styles.label}>{day === null ? `Spent in ${month}` : `Spent by ${dayName(pace.key, day)}`}</Text>
      <Money minor={styles.heroMinor} style={styles.heroValue} text={cash.money(amount)} />
      {day === null ? (
        <View style={styles.paceRow}>
          {status.icon ? <Ionicons color={status.color} name={status.icon} size={14} /> : null}
          <Text style={[styles.paceText, { color: status.color }]}>{status.text}</Text>
        </View>
      ) : (
        <View style={styles.paceRow}>
          <Text style={styles.scrubText}>
            {cash.money(pace.days[day])} that day
            {numbers.usual ? ` · ${limit ? 'budget' : 'usual'} by then ${cash.money(numbers.usual[day], homeCurrency(), 0)}` : ''}
          </Text>
        </View>
      )}

      <GestureDetector gesture={gesture}>
        <View
          accessibilityLabel={`${month}: ${cash.spoken(numbers.spent)} spent so far. ${status.text}.`}
          accessible
          onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
          style={styles.chart}>
          {chart ? (
            <>
              <Canvas style={StyleSheet.absoluteFill}>
                {chart.usual ? (
                  <Path color={AppColors.textTertiary} opacity={usualOpacity} path={chart.usual} strokeCap="round" strokeWidth={1.6} style="stroke">
                    <DashPathEffect intervals={[0.1, 5]} />
                  </Path>
                ) : null}
                <Path opacity={progress} path={chart.area}>
                  <LinearGradient colors={['rgba(230,224,214,0.20)', 'rgba(230,224,214,0)']} end={vec(0, BASE)} start={vec(0, LINE_TOP)} />
                </Path>
                <Line color={AppColors.border} p1={vec(0, BASE + 0.5)} p2={vec(width, BASE + 0.5)} strokeWidth={StyleSheet.hairlineWidth} />
                {chart.heading ? (
                  <Path color={AppColors.accent} opacity={lateOpacity} path={chart.heading} strokeCap="round" strokeWidth={1.6} style="stroke">
                    <DashPathEffect intervals={[5, 5]} />
                  </Path>
                ) : null}
                <Path color={AppColors.accent} end={progress} path={chart.line} strokeCap="round" strokeJoin="round" strokeWidth={2.5} style="stroke" />

                <Group opacity={progress}>
                  {chart.bars.map((bar, index) =>
                    index < pace.day ? (
                      <RoundedRect
                        color={AppColors.accent}
                        height={bar.height}
                        key={index}
                        opacity={day === null ? (index === pace.day - 1 ? 0.9 : 0.5) : index === day ? 0.95 : 0.18}
                        r={Math.min(2.5, bar.width / 2)}
                        width={bar.width}
                        x={bar.x}
                        y={HEIGHT - bar.height}
                      />
                    ) : (
                      // The days still to come, as dots.
                      <Circle color={AppColors.border} cx={bar.x + bar.width / 2} cy={HEIGHT - 1.5} key={index} r={1.5} />
                    ),
                  )}
                </Group>

                {day === null ? (
                  <Group opacity={lateOpacity}>
                    <Circle color={AppColors.accent} cx={todayX} cy={chart.y(numbers.spent)} opacity={haloOpacity} r={haloRadius} />
                    <Circle color={AppColors.background} cx={todayX} cy={chart.y(numbers.spent)} r={6.5} />
                    <Circle color={AppColors.accent} cx={todayX} cy={chart.y(numbers.spent)} r={4.5} />
                  </Group>
                ) : (
                  <>
                    <Line color="rgba(230,224,214,0.35)" p1={vec(x(day), LINE_TOP - 10)} p2={vec(x(day), HEIGHT)} strokeWidth={1} />
                    {numbers.usual ? (
                      <Circle color={AppColors.textTertiary} cx={x(day)} cy={chart.y(numbers.usual[day])} r={3} strokeWidth={1.5} style="stroke" />
                    ) : null}
                    <Circle color={AppColors.background} cx={x(day)} cy={chart.y(numbers.running[day])} r={6.5} />
                    <Circle color={AppColors.accent} cx={x(day)} cy={chart.y(numbers.running[day])} r={4.5} />
                  </>
                )}
              </Canvas>
              {numbers.usual ? (
                <Text style={[styles.usualTag, { top: chart.usualTag }]}>{limit ? 'budget' : 'usual'}</Text>
              ) : null}
            </>
          ) : null}
        </View>
      </GestureDetector>

      <View style={styles.axis}>
        <Text style={styles.axisText}>1 {shortMonth(pace.key)}</Text>
        {width && todayX > width * 0.16 && todayX < width * 0.84 ? (
          <Text style={[styles.axisText, styles.axisToday, { left: todayX - 40 }]}>Today</Text>
        ) : null}
        <Text style={styles.axisText}>
          {pace.length} {shortMonth(pace.key)}
        </Text>
      </View>

      {numbers.usual && !limit ? (
        <View style={styles.stats}>
          <Stat label="On pace for" legend="heading" value={cash.money(numbers.heading, homeCurrency(), 0)} />
          <Stat label="A usual month" legend="usual" value={cash.money(numbers.usualEnd, homeCurrency(), 0)} />
        </View>
      ) : null}
      {budget ? <BudgetCard budget={budget} projection={limit ? numbers.heading : undefined} /> : null}
    </View>
  );
}

function Stat({ label, value, legend }: { label: string; value: string; legend: 'heading' | 'usual' }) {
  return (
    <View accessibilityLabel={`${label} ${value}`} accessible style={styles.stat}>
      <View style={styles.statLabelRow}>
        <View style={styles.legend}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={legend === 'heading' ? styles.legendDash : styles.legendDot} />
          ))}
        </View>
        <Text style={styles.statLabel}>{label}</Text>
      </View>
      <Money minor={styles.statMinor} style={styles.statValue} text={value} />
    </View>
  );
}

type Numbers = { running: number[]; spent: number; usual: number[] | null; usualNow: number; usualEnd: number; projection: number[]; heading: number };

/** The chart's paths for a width: this month's line and its fill, the usual month's, where this one is heading, the day bars. */
function draw(pace: MonthPace, numbers: Numbers, width: number) {
  const { running, spent, usual, projection } = numbers;
  const max = Math.max(1, spent, numbers.heading, numbers.usualEnd, ...running) * 1.04;
  const x = (index: number) => ((index + 0.5) / pace.length) * width;
  const y = (value: number) => BASE - (Math.max(0, value) / max) * (BASE - LINE_TOP);
  const origin = { x: 0, y: BASE };

  const line = smooth([origin, ...running.map((value, index) => ({ x: x(index), y: y(value) }))]);
  const area = line.copy();
  area.lineTo(x(pace.day - 1), BASE);
  area.lineTo(0, BASE);
  area.close();

  let heading: SkPath | null = null;
  let usualPath: SkPath | null = null;
  let usualTag = 0;
  if (usual) {
    usualPath = smooth([origin, ...usual.map((value, index) => ({ x: x(index), y: y(value) }))]);
    if (pace.day < pace.length) {
      heading = smooth(
        projection.map((value, offset) => ({ x: x(pace.day - 1 + offset), y: y(value) })),
      );
    }
    // The tag sits above the usual line's end, or below it when this month's heading is just above.
    const end = y(numbers.usualEnd);
    const headingEnd = y(numbers.heading);
    usualTag = headingEnd < end && end - headingEnd < 22 ? end + 6 : end - 20;
  }

  const slot = width / pace.length;
  const most = Math.max(1, ...pace.days);
  const bars = Array.from({ length: pace.length }, (_, index) => ({
    x: index * slot + GAP / 2,
    width: Math.max(1, slot - GAP),
    height: index < pace.day ? Math.max(2, (Math.max(0, pace.days[index]) / most) * (HEIGHT - BAR_TOP)) : 2,
  }));
  return { line, area, usual: usualPath, heading, bars, y, usualTag };
}

/** A smooth line through the points that never overshoots them (monotone cubic, as d3's curveMonotoneX). */
function smooth(points: { x: number; y: number }[]) {
  const path = Skia.Path.Make();
  if (!points.length) return path;
  path.moveTo(points[0].x, points[0].y);
  const n = points.length;
  if (n < 2) return path;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1].x - points[i].x || 1e-6);
    slope.push((points[i + 1].y - points[i].y) / dx[i]);
  }
  const tangent = [slope[0]];
  for (let i = 1; i < n - 1; i++) {
    tangent.push(
      slope[i - 1] * slope[i] <= 0
        ? 0
        : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / slope[i - 1] + (dx[i] + 2 * dx[i - 1]) / slope[i]),
    );
  }
  tangent.push(slope[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    path.cubicTo(points[i].x + h, points[i].y + tangent[i] * h, points[i + 1].x - h, points[i + 1].y - tangent[i + 1] * h, points[i + 1].x, points[i + 1].y);
  }
  return path;
}

/** "S$1,372 under your usual pace", in sage; over it, in coral. */
function paceLine(numbers: Numbers, cash: ReturnType<typeof useMoney>, reference: string) {
  const { spent, usual, usualNow } = numbers;
  if (!usual) return { text: 'So far this month', color: AppColors.textSecondary, icon: null };
  const diff = spent - usualNow;
  if (Math.abs(diff) < Math.max(1, usualNow * 0.02)) {
    return { text: `Right on ${reference}`, color: AppColors.textSecondary, icon: null };
  }
  const size = cash.hidden
    ? usualNow > 0
      ? `${Math.round((Math.abs(diff) / usualNow) * 100)}%`
      : ''
    : cash.money(Math.abs(diff), homeCurrency(), 0);
  const under = diff < 0;
  return {
    text: `${size ? `${size} ` : ''}${under ? 'under' : 'over'} ${reference}`.replace(/^./, (c) => c.toUpperCase()),
    color: under ? AppColors.positive : AppColors.danger,
    icon: under ? ('arrow-down' as const) : ('arrow-up' as const),
  };
}

const monthDate = (key: string) => new Date(`${key}-01T12:00:00`);
const monthName = (key: string) => monthDate(key).toLocaleDateString(undefined, { month: 'long' });
const shortMonth = (key: string) => monthDate(key).toLocaleDateString(undefined, { month: 'short' });
const dayName = (key: string, index: number) =>
  new Date(`${key}-${String(index + 1).padStart(2, '0')}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

const styles = StyleSheet.create({
  label: { color: AppColors.textSecondary, fontSize: 15, fontWeight: '600' },
  heroValue: { color: AppColors.text, fontSize: 54, ...Numerals, fontWeight: '700', letterSpacing: -2, marginTop: 4 },
  heroMinor: { color: AppColors.textSecondary, fontSize: 28, fontWeight: '600', letterSpacing: -0.5 },
  paceRow: { alignItems: 'center', flexDirection: 'row', gap: 4, height: 20, marginTop: 2 },
  paceText: { fontSize: 15, fontWeight: '600' },
  scrubText: { color: AppColors.textSecondary, fontSize: 15, fontWeight: '500' },
  chart: { height: HEIGHT, marginTop: 22 },
  usualTag: { color: AppColors.textTertiary, fontSize: 11, fontWeight: '600', position: 'absolute', right: 0 },
  axis: { flexDirection: 'row', height: 16, justifyContent: 'space-between', marginTop: 8 },
  axisText: { color: AppColors.textTertiary, fontSize: 11, ...Numerals },
  axisToday: { position: 'absolute', textAlign: 'center', width: 80 },
  stats: {
    borderTopColor: AppColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 16,
    marginTop: 18,
    paddingTop: 16,
  },
  stat: { flex: 1, gap: 6 },
  statLabelRow: { alignItems: 'center', flexDirection: 'row', gap: 7 },
  statLabel: { color: AppColors.textTertiary, fontSize: 13, fontWeight: '600' },
  statValue: { color: AppColors.text, fontSize: 22, ...Numerals, fontWeight: '600', letterSpacing: -0.6 },
  statMinor: { color: AppColors.textSecondary, fontSize: 15, fontWeight: '600' },
  legend: { alignItems: 'center', flexDirection: 'row', gap: 2.5, width: 16 },
  legendDash: { backgroundColor: AppColors.accent, borderRadius: 1, height: 1.6, opacity: 0.7, width: 3.5 },
  legendDot: { backgroundColor: AppColors.textTertiary, borderRadius: 1, height: 2, width: 2 },
});
