import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppColors } from '@/constants/theme';
import { today } from '@/lib/format';
import { buildSpendTree, categoryColors, recentDays, rowsIn, useSpendRows } from '@/lib/spend-tree';
import { useDabloons } from '@/state/dabloons';

import { Crumbs } from './node-name';
import { Transactions } from './transactions';
import { Treemap } from './treemap';
import { useDrill } from './use-drill';

/** Home's "Where it went": the last 30 days as Explore's tiles, with the transactions once you pick or open one. */
export function HomeTiles({ onInteracting }: { onInteracting: (active: boolean) => void }) {
  const { db } = useDabloons();
  const rows = useSpendRows(db);
  const { width: screen } = useWindowDimensions();
  const now = today();
  const period = useMemo(() => recentDays(30, now), [now]);
  const colors = useMemo(() => (rows ? categoryColors(rows) : new Map<string, string>()), [rows]);
  const tree = useMemo(() => (rows ? buildSpendTree(rowsIn(rows, period), colors) : null), [rows, period, colors]);
  const drill = useDrill(tree);
  const focus = drill.focus;
  const width = screen - 76;
  const height = Math.round(Math.min(width * 0.78, 300));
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
  crumbs: { marginBottom: 10, marginHorizontal: -18 },
  list: { marginTop: 18 },
});
