import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Breakdown } from '@/components/explore/breakdown';
import { FlowChart } from '@/components/explore/flow-chart';
import { haptics } from '@/components/explore/haptics';
import { MonthScrubber } from '@/components/explore/month-scrubber';
import { CenterLabel, Crumbs, Delta, roundMoney } from '@/components/explore/node-name';
import { RadialChart } from '@/components/explore/radial-chart';
import { Treemap } from '@/components/explore/treemap';
import { useDrill } from '@/components/explore/use-drill';
import { AppColors } from '@/constants/theme';
import { today } from '@/lib/format';
import {
  buildSpendTree,
  categoryColors,
  incomeSources,
  indexTree,
  monthPeriods,
  periodTotals,
  previousMonth,
  rowsIn,
  type SpendNode,
  useSpendRows,
} from '@/lib/spend-tree';
import { useDabloons } from '@/state/dabloons';

const VIEWS = [
  { key: 'ring', label: 'Ring', icon: 'pie-chart-outline' },
  { key: 'sunburst', label: 'Sunburst', icon: 'sunny-outline' },
  { key: 'tiles', label: 'Tiles', icon: 'grid-outline' },
  { key: 'flow', label: 'Flow', icon: 'git-merge-outline' },
] as const;
type ViewKey = (typeof VIEWS)[number]['key'];

const CHART_HEIGHT = 330;

/**
 * Explore: a month's spending as a drill-down ring, a sunburst, tiles or a
 * flow, all on the same place in the account tree (categories → sub-accounts →
 * merchants), with the parts and payments below and the months at the bottom
 * to scrub through. Opened from Home's ring. `dabloons://explore?view=&month=
 * &focus=&hover=&compare=1` opens it in a given state.
 */
export default function ExploreScreen() {
  const params = useLocalSearchParams<{ view?: string; month?: string; focus?: string; hover?: string; compare?: string }>();
  const insets = useSafeAreaInsets();
  const { width: screen } = useWindowDimensions();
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
  const sources = useMemo(() => (rows && period ? incomeSources(rows, period) : []), [rows, period]);
  const drill = useDrill(tree, { focus: params.focus, hover: params.hover });
  const [view, setView] = useState<ViewKey>(VIEWS.some((v) => v.key === params.view) ? (params.view as ViewKey) : 'ring');
  const [compare, setCompare] = useState(params.compare === '1');

  const focus = drill.focus;
  const width = screen - 40;
  const colorOf = (node: SpendNode) => drill.index.get(node.id)?.color ?? node.color;

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ paddingTop: insets.top }}>
        <View style={styles.topBar}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => router.back()}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
            <Ionicons color={AppColors.text} name="chevron-back" size={20} />
          </Pressable>
          <View accessibilityRole="tablist" style={styles.segments}>
            {VIEWS.map((item) => {
              const on = item.key === view;
              return (
                <Pressable
                  accessibilityLabel={item.label}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  key={item.key}
                  onPress={() => {
                    if (on) return;
                    haptics.select();
                    setView(item.key);
                  }}
                  style={[styles.segment, on && styles.segmentOn]}>
                  <Ionicons color={on ? AppColors.text : AppColors.textTertiary} name={item.icon} size={14} />
                  <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {!tree || !focus || !period ? (
          <View style={styles.loading}>
            <ActivityIndicator color={AppColors.textSecondary} />
          </View>
        ) : (
          <>
            <View style={styles.header}>
              <Text style={styles.eyebrow}>{period.label.toUpperCase()}</Text>
              <View style={styles.headline}>
                <Text adjustsFontSizeToFit numberOfLines={1} style={styles.total}>
                  {roundMoney(focus.amount)}
                </Text>
                <View style={styles.change}>
                  <Delta before={previous.get(focus.id)?.amount} now={focus.amount} style={styles.changeValue} />
                  <Text style={styles.changeCaption}>
                    vs {roundMoney(previous.get(focus.id)?.amount ?? 0)} in {period.partial ? before?.label : before?.short}
                  </Text>
                </View>
              </View>
            </View>
            <View style={styles.crumbs}>
              <Crumbs focus={focus} onFocus={drill.setFocus} />
            </View>
            <View style={[styles.chart, { height: CHART_HEIGHT }]}>
              {view === 'ring' || view === 'sunburst' ? (
                <RadialChart
                  center={
                    <CenterLabel
                      caption={period.partial ? 'so far' : period.short}
                      compact={view === 'sunburst'}
                      compare={compare}
                      focus={focus}
                      hover={drill.hover}
                      previous={previous}
                    />
                  }
                  colorOf={colorOf}
                  focus={focus}
                  ghost={compare ? (previous.get(focus.id) ?? null) : null}
                  hover={drill.hover}
                  key={view}
                  mode={view}
                  onFocus={drill.setFocus}
                  onHover={drill.setHover}
                  size={Math.min(width, CHART_HEIGHT)}
                />
              ) : view === 'tiles' ? (
                <Treemap
                  compare={compare}
                  focus={focus}
                  height={CHART_HEIGHT - 10}
                  hover={drill.hover}
                  onFocus={drill.setFocus}
                  onHover={drill.setHover}
                  previous={previous}
                  tree={tree}
                  width={width}
                />
              ) : (
                <FlowChart
                  focus={focus}
                  height={CHART_HEIGHT}
                  hover={drill.hover}
                  onFocus={drill.setFocus}
                  onHover={drill.setHover}
                  sources={sources}
                  width={width}
                />
              )}
            </View>
          </>
        )}
      </View>

      <ScrollView contentContainerStyle={[styles.list, { paddingBottom: 190 + insets.bottom }]} showsVerticalScrollIndicator={false} style={styles.fill}>
        {tree && focus ? (
          focus.children.length ? (
            <Breakdown compare={compare} focus={focus} hover={drill.hover} onFocus={drill.setFocus} onHover={drill.setHover} previous={previous} />
          ) : focus === tree ? (
            <Text style={styles.empty}>Nothing spent in {period?.label.toLowerCase()}.</Text>
          ) : (
            <Breakdown compare={compare} focus={focus} hover={null} onFocus={drill.setFocus} onHover={drill.setHover} previous={previous} />
          )
        ) : null}
      </ScrollView>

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
  topBar: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingTop: 4 },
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
  segments: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, flex: 1, flexDirection: 'row', padding: 3 },
  segment: { alignItems: 'center', borderRadius: 15, flex: 1, flexDirection: 'row', gap: 4, justifyContent: 'center', paddingVertical: 7 },
  segmentOn: { backgroundColor: AppColors.surfaceSelected },
  segmentText: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '600' },
  segmentTextOn: { color: AppColors.text },
  loading: { alignItems: 'center', height: CHART_HEIGHT + 140, justifyContent: 'center' },
  header: { paddingHorizontal: 20, paddingTop: 16 },
  eyebrow: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  headline: { alignItems: 'flex-end', flexDirection: 'row', gap: 12, justifyContent: 'space-between', marginTop: 2 },
  total: { color: AppColors.text, flexShrink: 1, fontSize: 38, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -1.2 },
  change: { alignItems: 'flex-end', gap: 2, paddingBottom: 7 },
  changeValue: { fontSize: 14 },
  changeCaption: { color: AppColors.textTertiary, fontSize: 12, fontVariant: ['tabular-nums'] },
  crumbs: { marginTop: 8 },
  chart: { alignItems: 'center', justifyContent: 'center', marginTop: 6, paddingHorizontal: 20 },
  list: { paddingHorizontal: 20, paddingTop: 14 },
  empty: { color: AppColors.textTertiary, fontSize: 14, paddingVertical: 12, textAlign: 'center' },
  scrubber: { bottom: 0, left: 0, position: 'absolute', right: 0 },
});
