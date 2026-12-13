import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppColors } from '@/constants/theme';
import { buildSpendTree, categoryColors, type Period, rowsIn, useSpendRows } from '@/lib/spend-tree';
import { useDabloons } from '@/state/dabloons';

import { Crumbs } from './node-name';
import { Transactions } from './transactions';
import { Treemap } from './treemap';
import { useDrill } from './use-drill';

/** Home's "Where it went": a period (this month) as Explore's tiles, `width` wide, with the transactions once you pick or open one. */
export function HomeTiles({ period, width, onInteracting }: { period: Period; width: number; onInteracting: (active: boolean) => void }) {
  const { db } = useDabloons();
  const rows = useSpendRows(db);
  const colors = useMemo(() => (rows ? categoryColors(rows) : new Map<string, string>()), [rows]);
  const tree = useMemo(() => (rows ? buildSpendTree(rowsIn(rows, period), colors) : null), [rows, period, colors]);
  const drill = useDrill(tree);
  const focus = drill.focus;
  const height = Math.round(Math.min(width * 0.8, 320));
  if (!tree || !focus) {
    return (
      <View style={[styles.loading, { height }]}>
        <ActivityIndicator color={AppColors.textSecondary} />
      </View>
    );
  }
  const subject = drill.hover ?? focus;
  return (
    <View>
      {focus !== tree ? (
        <View style={styles.crumbs}>
          <Crumbs focus={focus} onFocus={drill.setFocus} />
        </View>
      ) : null}
      {focus.children.length ? (
        <Treemap
          focus={focus}
          height={height}
          hover={drill.hover}
          onFocus={drill.setFocus}
          onHover={drill.setHover}
          onInteracting={onInteracting}
          tree={tree}
          width={width}
        />
      ) : null}
      {subject !== tree ? (
        <View style={styles.list}>
          <Transactions key={subject.id} limit={4} node={subject} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', justifyContent: 'center' },
  crumbs: { marginBottom: 10, marginHorizontal: -20 },
  list: { marginTop: 18 },
});
