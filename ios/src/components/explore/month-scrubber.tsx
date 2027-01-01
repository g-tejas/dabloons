/* eslint-disable react-hooks/refs -- Gesture callbacks run after render; the ref holds the gesture's own state. */
import { Button, Host, HStack, Image, Menu, Text as SwiftText } from '@expo/ui/swift-ui';
import { font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { AppColors, Numerals } from '@/constants/theme';
import type { Period } from '@/lib/spend-tree';

import { haptics } from './haptics';
import { useAmounts } from './node-name';

const BAR_HEIGHT = 38;
/** How long a touch is held, without moving, before sliding picks a range. */
const HOLD_MS = 320;
/** How far a touch may wander while it is being held. */
const SLOP = 8;

type Mode = 'idle' | 'pending' | 'scrub' | 'range' | 'pair' | 'done';

/**
 * The months as small bars of what was spent in each, and the span of them
 * picked. Tap a month for it alone; drag along the bars to scrub through
 * them, a tick a month; touch and hold, then slide, for the months between
 * (or put two fingers down). A year under the bars picks all of it, and the
 * title's menu has the usual spans. The switch on the right compares with as
 * many months just before.
 */
export function MonthScrubber({
  periods,
  totals,
  from,
  to,
  label,
  onSelect,
  compare,
  compareLabel,
  onCompare,
  bottom,
}: {
  periods: Period[];
  totals: number[];
  /** The months picked, as indexes into `periods`, both included. */
  from: number;
  to: number;
  /** What the months picked are called: "Jul – Dec 2026". */
  label: string;
  onSelect: (from: number, to: number) => void;
  compare: boolean;
  /** What they are compared with: "Jan–Jun". */
  compareLabel: string;
  onCompare: (on: boolean) => void;
  bottom: number;
}) {
  const [width, setWidth] = useState(0);
  const amounts = useAmounts();
  const touch = useRef({
    mode: 'idle' as Mode,
    anchor: 0,
    startX: 0,
    from,
    to,
    timer: null as ReturnType<typeof setTimeout> | null,
    xs: new Map<number, number>(),
  });
  const max = Math.max(1, ...totals);
  const single = from === to;
  const span = to - from + 1;
  // Every month as three letters, as large as fits its column (24 months are narrow).
  const column = width / Math.max(1, periods.length);
  const letters = { fontSize: width ? Math.min(10, Math.max(7.5, column / 1.9)) : 10, width: column || 32 };

  const years = useMemo(() => {
    const out: { year: string; first: number; last: number }[] = [];
    periods.forEach((period, i) => {
      const year = period.key.slice(0, 4);
      if (out.at(-1)?.year === year) out.at(-1)!.last = i;
      else out.push({ year, first: i, last: i });
    });
    return out;
  }, [periods]);
  const presets = useMemo(() => {
    const last = periods.length - 1;
    const now = periods[last]?.key.slice(0, 4);
    return [
      { label: 'This month', from: last, to: last },
      ...[3, 6, 12].filter((n) => n <= periods.length).map((n) => ({ label: `Last ${n} months`, from: last - n + 1, to: last })),
      ...[...years].reverse().map((y) => ({ label: y.year === now ? 'This year' : y.year, from: y.first, to: y.last })),
    ];
  }, [periods, years]);

  const pick = (a: number, b: number) => {
    const t = touch.current;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (lo === t.from && hi === t.to) return;
    t.from = lo;
    t.to = hi;
    haptics.select();
    onSelect(lo, hi);
  };
  const at = (x: number) => Math.max(0, Math.min(periods.length - 1, Math.floor((x / width) * periods.length)));
  const follow = () => {
    const t = touch.current;
    const xs = [...t.xs.values()];
    if (t.mode === 'pair' && xs.length >= 2) pick(at(xs[0]), at(xs[1]));
    else if (t.mode === 'range' && xs.length) pick(t.anchor, at(xs[0]));
    else if (t.mode === 'scrub' && xs.length) pick(at(xs[0]), at(xs[0]));
  };
  const stopTimer = () => {
    const t = touch.current;
    if (t.timer) clearTimeout(t.timer);
    t.timer = null;
  };
  const lift = (ids: number[]) => {
    const t = touch.current;
    ids.forEach((id) => t.xs.delete(id));
    // Lifting one of two fingers keeps the months between them.
    if (t.mode === 'pair') t.mode = 'done';
    if (t.xs.size) return false;
    stopTimer();
    t.mode = 'idle';
    return true;
  };

  const gesture = Gesture.Manual()
    .runOnJS(true)
    .onTouchesDown((event, manager) => {
      const t = touch.current;
      if (!width || !periods.length) {
        manager.fail();
        return;
      }
      const first = t.xs.size === 0;
      event.changedTouches.forEach((p) => t.xs.set(p.id, p.x));
      if (first) {
        manager.activate();
        t.from = from;
        t.to = to;
        t.startX = event.changedTouches[0].x;
        t.anchor = at(t.startX);
        t.mode = 'pending';
        pick(t.anchor, t.anchor);
        t.timer = setTimeout(() => {
          if (t.mode !== 'pending') return;
          t.mode = 'range';
          haptics.grab();
        }, HOLD_MS);
      } else if (t.xs.size >= 2 && t.mode !== 'done') {
        stopTimer();
        t.mode = 'pair';
        follow();
      }
    })
    .onTouchesMove((event) => {
      const t = touch.current;
      event.changedTouches.forEach((p) => t.xs.has(p.id) && t.xs.set(p.id, p.x));
      if (t.mode === 'pending') {
        const x = t.xs.values().next().value ?? t.startX;
        if (Math.abs(x - t.startX) < SLOP) return;
        stopTimer();
        t.mode = 'scrub';
      }
      follow();
    })
    .onTouchesUp((event, manager) => {
      if (lift(event.changedTouches.map((p) => p.id))) manager.end();
    })
    .onTouchesCancelled((event, manager) => {
      if (lift(event.changedTouches.map((p) => p.id))) manager.end();
    });

  const spent = totals.slice(from, to + 1).reduce((sum, value) => sum + value, 0);
  const content = (
    <View style={[styles.inner, { paddingBottom: bottom + 8 }]}>
      <View style={styles.top}>
        <Host matchContents>
          <Menu
            label={
              <HStack spacing={5}>
                <SwiftText modifiers={[font({ size: 15, weight: 'bold' }), foregroundStyle(AppColors.text)]}>{label}</SwiftText>
                <Image color={AppColors.textSecondary} size={11} systemName="chevron.down" />
              </HStack>
            }>
            {presets.map((preset) => (
              <Button
                key={preset.label}
                label={preset.label}
                onPress={() => {
                  haptics.select();
                  onSelect(preset.from, preset.to);
                }}
                systemImage={preset.from === from && preset.to === to ? 'checkmark' : undefined}
              />
            ))}
          </Menu>
        </Host>
        <Pressable
          accessibilityLabel={`Compare with ${compareLabel}`}
          accessibilityRole="switch"
          accessibilityState={{ checked: compare }}
          disabled={from === 0}
          hitSlop={8}
          onPress={() => {
            haptics.select();
            onCompare(!compare);
          }}
          style={({ pressed }) => [styles.compare, compare && styles.compareOn, pressed && styles.pressed, from === 0 && styles.disabled]}>
          <Text numberOfLines={1} style={[styles.compareText, compare && styles.compareTextOn]}>vs {compareLabel}</Text>
        </Pressable>
      </View>
      <GestureDetector gesture={gesture}>
        <View
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          accessibilityHint="Touch and hold, then slide, to pick several months"
          accessibilityLabel={`Months: ${label}, ${amounts.spoken(spent)}`}
          accessibilityRole="adjustable"
          accessible
          onAccessibilityAction={(event) => {
            const next = to + (event.nativeEvent.actionName === 'increment' ? 1 : -1);
            if (next >= 0 && next < periods.length) onSelect(next, next);
          }}
          onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
          style={styles.bars}>
          {periods.map((period, i) => {
            const on = i >= from && i <= to;
            const before = compare && i >= from - span && i < from;
            const height = Math.max(3, (Math.max(0, totals[i]) / max) * BAR_HEIGHT);
            return (
              <View key={period.key} style={styles.column}>
                <View style={styles.barSlot}>
                  {on && single ? <Text numberOfLines={1} style={styles.amount}>{amounts.round(totals[i])}</Text> : null}
                  <View
                    style={[
                      styles.bar,
                      { height, opacity: period.partial && !on ? 0.6 : 1 },
                      on ? styles.barOn : before ? styles.barCompare : null,
                    ]}
                  />
                </View>
                <Text numberOfLines={1} style={[styles.month, letters, on && styles.monthOn]}>{period.short.slice(0, 3)}</Text>
              </View>
            );
          })}
        </View>
      </GestureDetector>
      <View style={styles.years}>
        {years.map((year) => {
          const on = from === year.first && to === year.last;
          const months = year.last - year.first + 1;
          return (
            <Pressable
              accessibilityLabel={`All of ${year.year}`}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              hitSlop={{ bottom: 8, top: 4 }}
              key={year.year}
              onPress={() => {
                haptics.select();
                onSelect(year.first, year.last);
              }}
              style={({ pressed }) => [styles.year, { flex: months }, pressed && styles.pressed]}>
              <View style={[styles.yearRule, on && styles.yearRuleOn]} />
              <Text numberOfLines={1} style={[styles.yearText, on && styles.yearTextOn]}>
                {months >= 3 ? year.year : `’${year.year.slice(2)}`}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
  return isGlassEffectAPIAvailable() ? (
    <GlassView colorScheme="dark" glassEffectStyle="regular" style={styles.glass} tintColor={AppColors.glassTint}>
      {content}
    </GlassView>
  ) : (
    <View style={[styles.glass, styles.solid]}>{content}</View>
  );
}

const styles = StyleSheet.create({
  glass: { borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  solid: { backgroundColor: AppColors.surfaceElevated, borderColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  inner: { gap: 8, paddingHorizontal: 20, paddingTop: 12 },
  top: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between' },
  compare: { borderColor: AppColors.border, borderRadius: 14, borderWidth: 1, flexShrink: 1, paddingHorizontal: 11, paddingVertical: 5 },
  compareOn: { backgroundColor: AppColors.accent, borderColor: AppColors.accent },
  compareText: { color: AppColors.textSecondary, fontSize: 12, fontWeight: '700' },
  compareTextOn: { color: AppColors.accentText },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.6 },
  bars: { flexDirection: 'row', height: BAR_HEIGHT + 34 },
  column: { alignItems: 'center', flex: 1 },
  barSlot: { alignItems: 'center', height: BAR_HEIGHT + 16, justifyContent: 'flex-end', width: '100%' },
  bar: { backgroundColor: AppColors.border, borderRadius: 3, width: '58%' },
  barOn: { backgroundColor: AppColors.accent },
  barCompare: { backgroundColor: AppColors.textTertiary },
  amount: { color: AppColors.text, fontSize: 10, ...Numerals, fontWeight: '700', marginBottom: 3, position: 'absolute', top: 0, width: 80, textAlign: 'center' },
  month: { color: AppColors.textTertiary, fontWeight: '600', letterSpacing: -0.2, marginTop: 5, textAlign: 'center' },
  monthOn: { color: AppColors.text, fontWeight: '700' },
  years: { flexDirection: 'row', marginTop: -6 },
  year: { alignItems: 'center', gap: 3, paddingHorizontal: 3 },
  yearRule: { alignSelf: 'stretch', backgroundColor: AppColors.border, height: 2, borderRadius: 1 },
  yearRuleOn: { backgroundColor: AppColors.accent },
  yearText: { color: AppColors.textTertiary, fontSize: 11, ...Numerals, fontWeight: '600' },
  yearTextOn: { color: AppColors.text, fontWeight: '700' },
});
