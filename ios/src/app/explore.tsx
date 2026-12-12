import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MonthScrubber } from '@/components/explore/month-scrubber';
import { Crumbs, Delta, useAmounts } from '@/components/explore/node-name';
import { Transactions } from '@/components/explore/transactions';
import { EyeButton } from '@/components/eye-button';
import { Treemap } from '@/components/explore/treemap';
import { useDrill } from '@/components/explore/use-drill';
import { AppColors } from '@/constants/theme';
import { today } from '@/lib/format';
import {
  buildSpendTree,
  categoryColors,
  indexTree,
  monthPeriods,
  periodTotals,
  previousMonth,
  rowsIn,
  type SpendNode,
  useSpendRows,
} from '@/lib/spend-tree';
import { useDabloons } from '@/state/dabloons';

/**
 * Explore: a month's spending as tiles you zoom into (categories → sub-accounts
 * → payees), the transactions under the picked tile below, and the months at
 * the bottom to scrub through. Opened from Home's tiles. `dabloons://explore?
 * month=&focus=&hover=&compare=1` opens it in a given state.
 */
export default function ExploreScreen() {
  const params = useLocalSearchParams<{ month?: string; focus?: string; hover?: string; compare?: string }>();
  const insets = useSafeAreaInsets();
  const { width: screen, height: tall } = useWindowDimensions();
  const { db } = useDabloons();
  const rows = useSpendRows(db);
  const now = today();

  const periods = useMemo(() => (rows ? monthPeriods(rows, now) : []), [rows, now]);
  const totals = useMemo(() => (rows ? periodTotals(rows, periods) : []), [rows, periods]);
  const colors = useMemo(() => (rows ? categoryColors(rows) : new Map<string, string>()), [rows]);
  const [picked, setPicked] = useState<number | null>(null);
  const asked = periods.findIndex((p) => p.key === params.month);
  const index = picked ?? (asked >= 0 ? asked : periods.length - 1);
  const period = periods[index];
  const before = period ? previousMonth(period) : null;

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
            <Text style={styles.eyebrow}>{period.label.toUpperCase()}</Text>
            <View style={styles.headline}>
              <Text adjustsFontSizeToFit numberOfLines={1} style={styles.total}>
                {amounts.round(focus.amount)}
              </Text>
              <View style={styles.change}>
                <Delta before={previous.get(focus.id)?.amount} now={focus.amount} style={styles.changeValue} />
                <Text style={styles.changeCaption}>
                  vs {amounts.hidden ? '' : `${amounts.round(previous.get(focus.id)?.amount ?? 0)} in `}
                  {period.partial ? before?.label : before?.short}
                </Text>
              </View>
            </View>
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
                tree={tree}
                width={width}
              />
            ) : focus === tree ? (
              <Text style={styles.empty}>Nothing spent in {period.label.toLowerCase()}.</Text>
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
            onCompare={setCompare}
            onSelect={setPicked}
            periods={periods}
            selected={index}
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
  eyebrow: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  headline: { alignItems: 'flex-end', flexDirection: 'row', gap: 12, justifyContent: 'space-between', marginTop: 2 },
  total: { color: AppColors.text, flexShrink: 1, fontSize: 38, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -1.2 },
  change: { alignItems: 'flex-end', gap: 2, paddingBottom: 7 },
  changeValue: { fontSize: 14 },
  changeCaption: { color: AppColors.textTertiary, fontSize: 12, fontVariant: ['tabular-nums'] },
  crumbs: { marginTop: 8 },
  chart: { alignItems: 'center', marginTop: 8, paddingHorizontal: 20 },
  list: { paddingHorizontal: 20, paddingTop: 22 },
  empty: { color: AppColors.textTertiary, fontSize: 14, paddingVertical: 40, textAlign: 'center' },
  scrubber: { bottom: 0, left: 0, position: 'absolute', right: 0 },
});
