/* eslint-disable react-hooks/refs -- Gesture callbacks run after render; the ref holds the gesture's own state. */
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { useRef, useState } from 'react';
import { type LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { AppColors, Numerals } from '@/constants/theme';
import type { Period } from '@/lib/spend-tree';

import { haptics } from './haptics';
import { useAmounts } from './node-name';

const BAR_HEIGHT = 38;

/**
 * The months as small bars of what was spent in each. Touch and drag along
 * them to scrub through time, a tick per month, and the tiles above follow.
 * The switch on the right shows each tile's change from the month before.
 */
export function MonthScrubber({
  periods,
  totals,
  selected,
  onSelect,
  compare,
  onCompare,
  bottom,
}: {
  periods: Period[];
  totals: number[];
  selected: number;
  onSelect: (index: number) => void;
  compare: boolean;
  onCompare: (on: boolean) => void;
  bottom: number;
}) {
  const [width, setWidth] = useState(0);
  const amounts = useAmounts();
  const live = useRef(selected);
  const max = Math.max(1, ...totals);
  const pick = (x: number) => {
    if (!width || !periods.length) return;
    const index = Math.max(0, Math.min(periods.length - 1, Math.floor((x / width) * periods.length)));
    if (index === live.current) return;
    live.current = index;
    haptics.select();
    onSelect(index);
  };
  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .onBegin((event) => {
      live.current = selected;
      pick(event.x);
    })
    .onUpdate((event) => pick(event.x));

  const previous = selected > 0 ? periods[selected - 1] : null;
  const content = (
    <View style={[styles.inner, { paddingBottom: bottom + 10 }]}>
      <View style={styles.top}>
        <Text style={styles.title}>{periods[selected]?.label}</Text>
        <Pressable
          accessibilityLabel={previous ? `Compare with ${previous.label}` : 'Compare with the month before'}
          accessibilityRole="switch"
          accessibilityState={{ checked: compare }}
          disabled={!previous}
          hitSlop={8}
          onPress={() => {
            haptics.select();
            onCompare(!compare);
          }}
          style={({ pressed }) => [styles.compare, compare && styles.compareOn, pressed && styles.pressed, !previous && styles.disabled]}>
          <Text style={[styles.compareText, compare && styles.compareTextOn]}>vs {previous?.short ?? 'before'}</Text>
        </Pressable>
      </View>
      <GestureDetector gesture={pan}>
        <View
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          accessibilityLabel={`Month: ${periods[selected]?.label}, ${amounts.spoken(totals[selected] ?? 0)}`}
          accessibilityRole="adjustable"
          accessible
          onAccessibilityAction={(event) => {
            const next = selected + (event.nativeEvent.actionName === 'increment' ? 1 : -1);
            if (next >= 0 && next < periods.length) onSelect(next);
          }}
          onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
          style={styles.bars}>
          {periods.map((period, i) => {
            const on = i === selected;
            const height = Math.max(3, (Math.max(0, totals[i]) / max) * BAR_HEIGHT);
            return (
              <View key={period.key} style={styles.column}>
                <View style={styles.barSlot}>
                  {on ? <Text numberOfLines={1} style={styles.amount}>{amounts.round(totals[i])}</Text> : null}
                  <View
                    style={[
                      styles.bar,
                      { height, opacity: period.partial && !on ? 0.6 : 1 },
                      on ? styles.barOn : compare && i === selected - 1 ? styles.barCompare : null,
                    ]}
                  />
                </View>
                <Text style={[styles.month, on && styles.monthOn]}>{period.short.slice(0, on ? 3 : 1)}</Text>
              </View>
            );
          })}
        </View>
      </GestureDetector>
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
  top: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  title: { color: AppColors.text, fontSize: 15, fontWeight: '700' },
  compare: { borderColor: AppColors.border, borderRadius: 14, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 5 },
  compareOn: { backgroundColor: AppColors.accent, borderColor: AppColors.accent },
  compareText: { color: AppColors.textSecondary, fontSize: 12, fontWeight: '700' },
  compareTextOn: { color: AppColors.accentText },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.6 },
  bars: { flexDirection: 'row', height: BAR_HEIGHT + 34 },
  column: { alignItems: 'center', flex: 1 },
  barSlot: { alignItems: 'center', height: BAR_HEIGHT + 16, justifyContent: 'flex-end', width: '100%' },
  bar: { backgroundColor: '#4A4640', borderRadius: 3, width: '58%' },
  barOn: { backgroundColor: AppColors.accent },
  barCompare: { backgroundColor: AppColors.textTertiary },
  amount: { color: AppColors.text, fontSize: 10, fontVariant: Numerals, fontWeight: '700', marginBottom: 3, position: 'absolute', top: 0, width: 80, textAlign: 'center' },
  month: { color: AppColors.textTertiary, fontSize: 11, fontWeight: '600', marginTop: 5 },
  monthOn: { color: AppColors.text, fontWeight: '700' },
});
