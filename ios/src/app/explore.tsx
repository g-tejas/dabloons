import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptics } from '@/components/explore/haptics';
import { MonthScrubber } from '@/components/explore/month-scrubber';
import { Crumbs, Delta, useAmounts } from '@/components/explore/node-name';
import { Transactions } from '@/components/explore/transactions';
import { EyeButton } from '@/components/eye-button';
import { Treemap } from '@/components/explore/treemap';
import { useDrill } from '@/components/explore/use-drill';
import { AppColors, Numerals } from '@/constants/theme';
import { today } from '@/lib/format';
import {
  buildSpendTree,
  categoryColors,
  indexTree,
  monthPeriods,
  monthsIn,
  periodBefore,
  periodTotals,
  rowsIn,
  spanPeriod,
  type SpendNode,
  useSpendRows,
} from '@/lib/spend-tree';
import { useDabloons } from '@/state/dabloons';

/**
 * Explore: spending in a month, or a span of them, as tiles you zoom into
 * (categories → sub-accounts → payees), the transactions under the picked tile
 * below, and the months at the bottom to pick from. Opened from Home's tiles.
 * `dabloons://explore?month=YYYY-MM&to=YYYY-MM&per=1&focus=&hover=&compare=1`
 * opens it in a given state (`to` makes it a span, `per` a monthly average).
 */
export default function ExploreScreen() {
  const params = useLocalSearchParams<{ month?: string; to?: string; per?: string; focus?: string; hover?: string; compare?: string }>();
  const insets = useSafeAreaInsets();
  const { width: screen, height: tall } = useWindowDimensions();
  const { db, home } = useDabloons();
  const rows = useSpendRows(db);
  const now = today();

  const periods = useMemo(() => (rows ? monthPeriods(rows, now) : []), [rows, now]);
  const totals = useMemo(() => (rows ? periodTotals(rows, periods) : []), [rows, periods]);
  const colors = useMemo(() => (rows ? categoryColors(rows) : new Map<string, string>()), [rows]);
  const [picked, setPicked] = useState<{ from: number; to: number } | null>(null);
  const asked = periods.findIndex((p) => p.key === params.month);
  const askedTo = periods.findIndex((p) => p.key === params.to);
  const from = picked?.from ?? (asked >= 0 ? asked : periods.length - 1);
  const to = picked?.to ?? Math.max(from, askedTo);
  const period = useMemo(() => (periods[from] && periods[to] ? spanPeriod(periods[from], periods[to]) : undefined), [periods, from, to]);
  const before = useMemo(() => (period ? periodBefore(period) : null), [period]);
  // A span can show what it averaged a month.
  const [perMonth, setPerMonth] = useState(params.per === '1');
  const months = period ? monthsIn(period) : 1;
  const scale = perMonth && to > from ? 1 / months : 1;

  const tree = useMemo(() => (rows && period ? buildSpendTree(rowsIn(rows, period), colors) : null), [rows, period, colors]);
  const previous = useMemo(
    () => (rows && before ? indexTree(buildSpendTree(rowsIn(rows, before), colors)) : new Map<string, SpendNode>()),
    [rows, before, colors],
  );
  const drill = useDrill(tree, { focus: params.focus, hover: params.hover });
  const [compare, setCompare] = useState(params.compare === '1');
  const [interacting, setInteracting] = useState(false);
  const amounts = useAmounts();

  const focus = drill.focus;
  const budget = focus?.kind === 'root' && from === to
    ? home?.budgets.find((b) => b.monthly && b.start === period?.from) : undefined;
  const width = screen - 40;
  const height = Math.round(Math.max(300, Math.min(width * 1.1, tall * 0.5)));

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.topBar, { paddingTop: insets.top + 4 }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.back()}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
          <Ionicons color={AppColors.text} name="chevron-back" size={20} />
        </Pressable>
        <EyeButton round />
      </View>

      {!tree || !focus || !period ? (
        <View style={styles.loading}>
          <ActivityIndicator color={AppColors.textSecondary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 190 + insets.bottom }}
          scrollEnabled={!interacting}
          showsVerticalScrollIndicator={false}
          style={styles.fill}>
          <View style={styles.header}>
            <View style={styles.eyebrowRow}>
              <Text numberOfLines={1} style={styles.eyebrow}>{period.label.toUpperCase()}</Text>
              {to > from ? (
                <Pressable
                  accessibilityLabel="Per month"
                  accessibilityRole="switch"
                  accessibilityState={{ checked: perMonth }}
                  hitSlop={8}
                  onPress={() => {
                    haptics.select();
                    setPerMonth(!perMonth);
                  }}
                  style={({ pressed }) => [styles.per, perMonth && styles.perOn, pressed && styles.pressed]}>
                  <Text style={[styles.perText, perMonth && styles.perTextOn]}>Per month</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.headline}>
              <Text adjustsFontSizeToFit numberOfLines={1} style={styles.total}>
                {amounts.round(focus.amount * scale)}
                {scale !== 1 ? <Text style={styles.totalUnit}> /mo</Text> : null}
              </Text>
              <View style={styles.change}>
                <Delta before={previous.get(focus.id)?.amount} now={focus.amount} style={styles.changeValue} />
                <Text style={styles.changeCaption}>
                  vs {amounts.hidden ? '' : `${amounts.round((previous.get(focus.id)?.amount ?? 0) * scale)} in `}
                  {period.partial ? before?.label : before?.short}
                </Text>
              </View>
            </View>
            {budget ? (
              <Text style={styles.budget}>
                {Math.round(budget.spent / budget.amount * 100)}% of {amounts.round(budget.amount)} budget · {amounts.round(Math.abs(budget.amount - budget.spent))} {budget.spent > budget.amount ? 'over' : period.partial ? 'left' : 'under'}
              </Text>
            ) : null}
          </View>
          <View style={styles.crumbs}>
            <Crumbs focus={focus} onFocus={drill.setFocus} />
          </View>
          <View style={styles.chart}>
            {focus.children.length ? (
              <Treemap
                compare={compare}
                focus={focus}
                height={height}
                hover={drill.hover}
                onFocus={drill.setFocus}
                onHover={drill.setHover}
                onInteracting={setInteracting}
                previous={previous}
                scale={scale}
                tree={tree}
                width={width}
              />
            ) : focus === tree ? (
              <Text style={styles.empty}>Nothing spent in {period.label}.</Text>
            ) : null}
          </View>
          <View style={styles.list}>
            <Transactions key={(drill.hover ?? focus).id} node={drill.hover ?? focus} />
          </View>
        </ScrollView>
      )}

      {periods.length ? (
        <View style={styles.scrubber}>
          <MonthScrubber
            bottom={insets.bottom}
            compare={compare}
            compareLabel={before?.short ?? 'before'}
            from={from}
            label={period?.label ?? ''}
            onCompare={setCompare}
            onSelect={(first, last) => setPicked({ from: first, to: last })}
            periods={periods}
            to={to}
            totals={totals}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  fill: { flex: 1 },
  pressed: { opacity: 0.6 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 4, paddingHorizontal: 16 },
  back: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  loading: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  header: { paddingHorizontal: 20, paddingTop: 8 },
  eyebrowRow: { alignItems: 'center', flexDirection: 'row', gap: 10, justifyContent: 'space-between', minHeight: 24 },
  eyebrow: { color: AppColors.textTertiary, flexShrink: 1, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  per: { borderColor: AppColors.border, borderRadius: 12, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 3 },
  perOn: { backgroundColor: AppColors.accent, borderColor: AppColors.accent },
  perText: { color: AppColors.textSecondary, fontSize: 11, fontWeight: '700' },
  perTextOn: { color: AppColors.accentText },
  headline: { alignItems: 'flex-end', flexDirection: 'row', gap: 12, justifyContent: 'space-between', marginTop: 2 },
  total: { color: AppColors.paper, flexShrink: 1, fontSize: 38, ...Numerals, fontWeight: '700', letterSpacing: -1.2 },
  totalUnit: { color: AppColors.textTertiary, fontSize: 17, fontWeight: '600', letterSpacing: 0 },
  change: { alignItems: 'flex-end', gap: 2, paddingBottom: 7 },
  changeValue: { fontSize: 14 },
  changeCaption: { color: AppColors.textTertiary, fontSize: 12, ...Numerals },
  budget: { color: AppColors.textSecondary, fontSize: 14, marginTop: 6, ...Numerals },
  crumbs: { marginTop: 8 },
  chart: { alignItems: 'center', marginTop: 8, paddingHorizontal: 20 },
  list: { paddingHorizontal: 20, paddingTop: 22 },
  empty: { color: AppColors.textTertiary, fontSize: 14, paddingVertical: 40, textAlign: 'center' },
  scrubber: { bottom: 0, left: 0, position: 'absolute', right: 0 },
});
