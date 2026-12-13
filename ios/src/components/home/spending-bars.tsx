import { Canvas, DashPathEffect, Line, RoundedRect, vec } from '@shopify/react-native-skia';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

import { AppColors, Numerals } from '@/constants/theme';

const HEIGHT = 150;
const GAP = 3;

/**
 * Daily spending bars with a dashed line at the previous period's daily
 * average. Touch and drag to pick a day; `onSelect` gets its index (null on
 * release) so the headline can show that day.
 */
export function SpendingBars({
  days,
  average,
  selected,
  onSelect,
}: {
  days: { date: string; amount: number }[];
  average: number;
  selected: number | null;
  onSelect: (index: number | null) => void;
}) {
  const [width, setWidth] = useState(0);
  const count = days.length;
  const max = Math.max(average, ...days.map((day) => day.amount), 1);
  const barWidth = count ? (width - GAP * (count - 1)) / count : 0;
  const y = (value: number) => HEIGHT - (value / max) * (HEIGHT - 8);

  const pick = (x: number) => {
    if (!count || !width) return;
    const index = Math.max(0, Math.min(count - 1, Math.floor((x / width) * count)));
    if (index !== selected) void Haptics.selectionAsync();
    onSelect(index);
  };
  const release = () => onSelect(null);
  const pan = Gesture.Pan()
    .minDistance(0)
    .activeOffsetX([-4, 4])
    .failOffsetY([-14, 14])
    .onBegin((event) => runOnJS(pick)(event.x))
    .onUpdate((event) => runOnJS(pick)(event.x))
    .onFinalize(() => runOnJS(release)());

  const label = (date: string) =>
    new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  return (
    <View>
      <GestureDetector gesture={pan}>
        <View
          accessibilityLabel={`Daily spending, last ${count} days`}
          onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
          style={{ height: HEIGHT }}>
          {width ? (
            <Canvas style={StyleSheet.absoluteFill}>
              {days.map((day, index) => {
                const top = day.amount > 0 ? Math.min(y(day.amount), HEIGHT - 3) : HEIGHT - 2;
                const today = index === count - 1;
                const opacity =
                  day.amount <= 0 ? 1
                  : selected === null ? (today ? 1 : 0.78)
                  : index === selected ? 1
                  : 0.28;
                return (
                  <RoundedRect
                    color={day.amount > 0 ? AppColors.accent : AppColors.border}
                    height={HEIGHT - top}
                    key={day.date}
                    opacity={opacity}
                    r={Math.min(3, barWidth / 2)}
                    width={barWidth}
                    x={index * (barWidth + GAP)}
                    y={top}
                  />
                );
              })}
              {average > 0 ? (
                <Line color={AppColors.warning} p1={vec(0, y(average))} p2={vec(width, y(average))} strokeWidth={1}>
                  <DashPathEffect intervals={[4, 4]} />
                </Line>
              ) : null}
            </Canvas>
          ) : null}
        </View>
      </GestureDetector>
      {count ? (
        <View style={styles.axis}>
          <Text style={styles.axisText}>{label(days[0].date)}</Text>
          <Text style={styles.axisText}>{label(days[Math.floor(count / 2)].date)}</Text>
          <Text style={styles.axisText}>Today</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  axis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  axisText: { color: AppColors.textTertiary, fontSize: 11, fontVariant: Numerals },
});
