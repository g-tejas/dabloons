import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppColors, Numerals } from '@/constants/theme';
import type { SpendNode } from '@/lib/spend-tree';

import { haptics } from './haptics';
import { NodeName, useAmounts } from './node-name';

/** The transactions under a node, largest first. */
export function Transactions({ node, limit = 8 }: { node: SpendNode; limit?: number }) {
  const [all, setAll] = useState(false);
  const amounts = useAmounts();
  const rows = [...node.rows].sort((a, b) => b.amount - a.amount);
  const shown = all ? rows : rows.slice(0, limit);
  if (!rows.length) return null;
  return (
    <View>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>
          Transactions
        </Text>
        <NodeName color={AppColors.textTertiary} node={node} style={styles.subject} />
      </View>
      {shown.map((row, index) => (
        <View
          accessibilityLabel={`${row.title}, ${amounts.spoken(row.amount)}, ${row.date}`}
          accessible
          key={`${row.txn}-${index}`}
          style={[styles.row, index > 0 && styles.divider]}>
          <View style={styles.copy}>
            <Text numberOfLines={1} style={styles.name}>
              {row.title}
            </Text>
            <Text numberOfLines={1} style={styles.meta}>
              {new Date(`${row.date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', weekday: 'short' })}
              {row.title !== row.payee && row.payee ? ` · ${row.payee}` : ''}
            </Text>
          </View>
          <Text style={[styles.amount, row.amount < 0 && { color: AppColors.positive }]}>{amounts.money(row.amount)}</Text>
        </View>
      ))}
      {rows.length > shown.length ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptics.select();
            setAll(true);
          }}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
          <Text style={styles.moreText}>Show all {rows.length}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: 'baseline', flexDirection: 'row', gap: 8, marginBottom: 6 },
  title: { color: AppColors.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  subject: { flex: 1, fontSize: 13 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 11 },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  copy: { flex: 1, gap: 3, minWidth: 0 },
  name: { color: AppColors.text, fontSize: 14, fontWeight: '600' },
  meta: { color: AppColors.textTertiary, fontSize: 12 },
  amount: { color: AppColors.text, fontSize: 14, fontVariant: Numerals, fontWeight: '600' },
  more: { alignItems: 'center', paddingVertical: 12 },
  moreText: { color: AppColors.textSecondary, fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
