import { Canvas, LinearGradient, Path, Skia, vec } from '@shopify/react-native-skia';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';

import { AppColors, Numerals } from '@/constants/theme';
import { formatMoney } from '@/lib/format';
import type { LedgerPoint } from '@/lib/ledger';
import { percentChange, useMoney } from '@/lib/privacy';
import { homeCurrency } from '@/lib/settings';

import { card, Money, PressCard } from './ui';

/**
 * Net worth with its last 90 days and the change over 30, then the savings
 * rate (income kept over the last 3 full months); opens Accounts.
 */
export function WealthCard({ netWorth, series, income, spent }: { netWorth: number; series: LedgerPoint[]; income: number; spent: number }) {
  const cash = useMoney();
  const { points, change, base } = useMemo(() => {
    const monthAgo = series.at(-31)?.value ?? series[0]?.value ?? netWorth;
    return { points: series.slice(-90), change: netWorth - monthAgo, base: monthAgo };
  }, [series, netWorth]);
  const rate = income > 0 ? (income - spent) / income : null;
  const up = change >= 0;
  const changeText = cash.hidden
    ? percentChange(change, base) || '—'
    : `${up ? '+' : '−'}${formatMoney(Math.abs(change), homeCurrency(), 0)}`;
  return (
    <PressCard
      accessibilityHint="Opens Accounts"
      accessibilityLabel={`Net worth ${cash.spoken(netWorth)}, ${changeText} in 30 days. ${rate === null ? '' : `Savings rate ${Math.round(rate * 100)} percent.`}`}
      onPress={() => router.navigate('/(tabs)/(accounts)')}
      style={styles.card}>
      <View style={styles.valueRow}>
        <Money minor={styles.minor} style={styles.value} text={cash.money(netWorth, homeCurrency(), 0)} />
        <Text style={[styles.change, { color: up ? AppColors.positive : AppColors.danger }]}>
          {changeText}
          <Text style={styles.changeUnit}> 30d</Text>
        </Text>
      </View>
      <Sparkline points={points} />
      <View style={styles.divider} />
      <View style={styles.rateRow}>
        <Text style={styles.label}>Savings rate</Text>
        <Text style={styles.rate}>{rate === null ? '—' : `${Math.round(rate * 100)}%`}</Text>
      </View>
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            {
              backgroundColor: rate !== null && rate < 0 ? AppColors.danger : AppColors.positive,
              width: `${Math.max(0, Math.min(1, Math.abs(rate ?? 0))) * 100}%`,
            },
          ]}
        />
      </View>
      <Text style={styles.caption}>of income kept over the last 3 months</Text>
    </PressCard>
  );
}

function Sparkline({ points }: { points: LedgerPoint[] }) {
  const [width, setWidth] = useState(0);
  const height = 56;
  const paths = useMemo(() => {
    if (points.length < 2 || !width) return null;
    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const span = Math.max(...values) - min || 1;
    const line = Skia.Path.Make();
    points.forEach((p, i) => {
      const x = (i / (points.length - 1)) * width;
      const y = height - 3 - ((p.value - min) / span) * (height - 6);
      if (i) line.lineTo(x, y);
      else line.moveTo(x, y);
    });
    const area = line.copy();
    area.lineTo(width, height);
    area.lineTo(0, height);
    area.close();
    return { line, area };
  }, [points, width]);
  return (
    <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} style={[styles.spark, { height }]}>
      {paths ? (
        <Canvas style={StyleSheet.absoluteFill}>
          <Path path={paths.area}>
            <LinearGradient colors={['rgba(230,224,214,0.16)', 'rgba(230,224,214,0)']} end={vec(0, height)} start={vec(0, 0)} />
          </Path>
          <Path color={AppColors.accent} path={paths.line} strokeCap="round" strokeJoin="round" strokeWidth={1.75} style="stroke" />
        </Canvas>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...card, padding: 18 },
  label: { color: AppColors.textSecondary, fontSize: 14, fontWeight: '600' },
  valueRow: { alignItems: 'baseline', flexDirection: 'row', gap: 10, justifyContent: 'space-between' },
  value: { color: AppColors.text, flexShrink: 1, fontSize: 30, ...Numerals, fontWeight: '700', letterSpacing: -1 },
  minor: { color: AppColors.textSecondary, fontSize: 18, fontWeight: '600' },
  change: { fontSize: 14, ...Numerals, fontWeight: '600' },
  changeUnit: { color: AppColors.textTertiary },
  spark: { marginHorizontal: -18, marginTop: 14 },
  divider: { backgroundColor: AppColors.border, height: StyleSheet.hairlineWidth, marginBottom: 16, marginHorizontal: -18 },
  rateRow: { alignItems: 'baseline', flexDirection: 'row', justifyContent: 'space-between' },
  rate: { color: AppColors.text, fontSize: 20, ...Numerals, fontWeight: '700' },
  track: { backgroundColor: AppColors.surfaceMuted, borderRadius: 3, height: 6, marginTop: 10, overflow: 'hidden' },
  fill: { borderRadius: 3, height: '100%' },
  caption: { color: AppColors.textTertiary, fontSize: 12, marginTop: 8 },
});
