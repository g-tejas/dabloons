import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppColors } from '@/constants/theme';
import { today } from '@/lib/format';
import { buildSpendTree, categoryColors, daysBefore, indexTree, recentDays, rowsIn, useSpendRows } from '@/lib/spend-tree';
import { useDabloons } from '@/state/dabloons';

import { Breakdown } from './breakdown';
import { CenterLabel, Crumbs } from './node-name';
import { RadialChart } from './radial-chart';
import { useDrill } from './use-drill';

/** Home's "Where it went": the last 30 days as the drill-down ring, with its parts below. */
export function HomeRing({ onInteracting }: { onInteracting: (active: boolean) => void }) {
  const { db } = useDabloons();
  const rows = useSpendRows(db);
  const { width } = useWindowDimensions();
  const now = today();
  const period = useMemo(() => recentDays(30, now), [now]);
  const colors = useMemo(() => (rows ? categoryColors(rows) : new Map<string, string>()), [rows]);
  const tree = useMemo(() => (rows ? buildSpendTree(rowsIn(rows, period), colors) : null), [rows, period, colors]);
  const previous = useMemo(
    () => (rows ? indexTree(buildSpendTree(rowsIn(rows, daysBefore(period, 30)), colors)) : new Map()),
    [rows, period, colors],
  );
  const drill = useDrill(tree);
  const focus = drill.focus;
  if (!tree || !focus) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={AppColors.textSecondary} />
      </View>
    );
  }
  return (
    <View>
      {focus !== tree ? (
        <View style={styles.crumbs}>
          <Crumbs focus={focus} onFocus={drill.setFocus} />
        </View>
      ) : null}
      <RadialChart
        center={<CenterLabel caption="30 days" compare={false} focus={focus} hover={drill.hover} previous={previous} />}
        focus={focus}
        hover={drill.hover}
        mode="ring"
        onFocus={drill.setFocus}
        onHover={drill.setHover}
        onInteracting={onInteracting}
        size={Math.min(width - 76, 290)}
      />
      <View style={styles.list}>
        <Breakdown
          compare={false}
          focus={focus}
          hover={drill.hover}
          limit={4}
          onFocus={drill.setFocus}
          onHover={drill.setHover}
          payments={focus !== tree || drill.hover !== null}
          previous={previous}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', height: 290, justifyContent: 'center' },
  crumbs: { marginBottom: 6, marginHorizontal: -18 },
  list: { marginTop: 16 },
});
