import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppColors } from '@/constants/theme';
import { share, type SpendNode } from '@/lib/spend-tree';

import { haptics } from './haptics';
import { Delta, money, NodeName, percent } from './node-name';

/**
 * The focus's parts as rows, in the charts' colours: tap one with parts of
 * its own to drill in, tap a merchant to pick it. Then the payments under the
 * picked part (or the focus), largest first.
 */
export function Breakdown({
  focus,
  hover,
  previous,
  compare,
  limit,
  payments = true,
  onFocus,
  onHover,
}: {
  focus: SpendNode;
  hover: SpendNode | null;
  previous: Map<string, SpendNode>;
  compare: boolean;
  /** Show only this many payments at first. */
  limit?: number;
  /** Whether to list the payments under the rows. */
  payments?: boolean;
  onFocus: (node: SpendNode) => void;
  onHover: (node: SpendNode | null) => void;
}) {
  const subject = hover ?? focus;
  return (
    <View style={styles.wrap}>
      <View>
        {focus.children.map((node, index) => {
          const picked = hover !== null && (node === hover || hover.parent === node);
          return (
            <Pressable
              accessibilityHint={node.children.length ? 'Opens it' : 'Shows its payments'}
              accessibilityLabel={`${node.label}, ${money(node.amount)}, ${Math.round(share(node) * 100)} percent`}
              accessibilityRole="button"
              accessibilityState={{ selected: picked }}
              key={node.id}
              onPress={() => {
                if (node.children.length && node.kind !== 'payee') {
                  haptics.drill();
                  onFocus(node);
                } else {
                  haptics.tick(share(node));
                  onHover(node === hover ? null : node);
                }
              }}
              style={({ pressed }) => [styles.row, index > 0 && styles.divider, picked && styles.rowPicked, pressed && styles.pressed]}>
              <View style={[styles.swatch, { backgroundColor: node.color }]} />
              <View style={styles.copy}>
                <NodeName color={AppColors.text} node={node} style={styles.name} />
                <Text numberOfLines={1} style={styles.meta}>
                  {caption(node)}
                </Text>
              </View>
              <View style={styles.numbers}>
                <Text style={styles.amount}>{money(node.amount)}</Text>
                {compare ? (
                  <Delta before={previous.get(node.id)?.amount} now={node.amount} />
                ) : (
                  <Text style={styles.share}>{percent(share(node))}</Text>
                )}
              </View>
              {node.children.length && node.kind !== 'payee' ? <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={15} /> : <View style={styles.chevronSpace} />}
            </Pressable>
          );
        })}
        {focus.amount < focus.weight - 0.5 ? (
          <View style={[styles.row, styles.divider]}>
            <View style={[styles.swatch, { backgroundColor: '#7FA6C4' }]} />
            <View style={styles.copy}>
              <Text style={styles.name}>Money back</Text>
              <Text style={styles.meta}>Refunds and cashback, netted in</Text>
            </View>
            <View style={styles.numbers}>
              <Text style={[styles.amount, { color: AppColors.positive }]}>−{money(focus.weight - focus.amount)}</Text>
            </View>
            <View style={styles.chevronSpace} />
          </View>
        ) : null}
      </View>
      {payments ? <Payments key={subject.id} limit={limit} node={subject} /> : null}
    </View>
  );
}

function caption(node: SpendNode) {
  const payments = `${node.count} ${node.count === 1 ? 'payment' : 'payments'}`;
  if (node.kind === 'payee' || !node.children.length) return payments;
  const places = node.children.every((child) => child.kind === 'payee' || child.kind === 'other');
  const count = node.children.length;
  const noun = places ? (count === 1 ? 'merchant' : 'merchants') : count === 1 ? 'part' : 'parts';
  return `${count}${node.children.at(-1)?.kind === 'other' ? '+' : ''} ${noun} · ${payments}`;
}

function Payments({ node, limit = 8 }: { node: SpendNode; limit?: number }) {
  const [all, setAll] = useState(false);
  const rows = [...node.rows].sort((a, b) => b.amount - a.amount);
  const shown = all ? rows : rows.slice(0, limit);
  if (!rows.length) return null;
  return (
    <View style={styles.payments}>
      <View style={styles.paymentsHeader}>
        <Text style={styles.paymentsTitle}>Payments</Text>
        <NodeName color={AppColors.textTertiary} node={node} style={styles.paymentsSubject} />
      </View>
      {shown.map((row, index) => (
        <View
          accessibilityLabel={`${row.title}, ${money(row.amount)}, ${row.date}`}
          accessible
          key={`${row.txn}-${index}`}
          style={[styles.payment, index > 0 && styles.divider]}>
          <View style={styles.copy}>
            <Text numberOfLines={1} style={styles.paymentTitle}>
              {row.title}
            </Text>
            <Text numberOfLines={1} style={styles.meta}>
              {new Date(`${row.date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', weekday: 'short' })}
              {row.title !== row.payee && row.payee ? ` · ${row.payee}` : ''}
            </Text>
          </View>
          <Text style={[styles.paymentAmount, row.amount < 0 && { color: AppColors.positive }]}>{money(row.amount)}</Text>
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
  wrap: { gap: 26 },
  row: { alignItems: 'center', borderRadius: 14, flexDirection: 'row', gap: 12, marginHorizontal: -8, minHeight: 56, paddingHorizontal: 8, paddingVertical: 9 },
  rowPicked: { backgroundColor: AppColors.surfaceMuted },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { opacity: 0.6 },
  swatch: { borderRadius: 3, height: 30, width: 6 },
  copy: { flex: 1, gap: 3, minWidth: 0 },
  name: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  meta: { color: AppColors.textTertiary, fontSize: 12 },
  numbers: { alignItems: 'flex-end', gap: 3 },
  amount: { color: AppColors.text, fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '600' },
  share: { color: AppColors.textTertiary, fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '600' },
  chevronSpace: { width: 15 },
  payments: { gap: 0 },
  paymentsHeader: { alignItems: 'baseline', flexDirection: 'row', gap: 8, marginBottom: 6 },
  paymentsTitle: { color: AppColors.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  paymentsSubject: { flex: 1, fontSize: 13 },
  payment: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 11 },
  paymentTitle: { color: AppColors.text, fontSize: 14, fontWeight: '600' },
  paymentAmount: { color: AppColors.text, fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '600' },
  more: { alignItems: 'center', paddingVertical: 12 },
  moreText: { color: AppColors.textSecondary, fontSize: 14, fontWeight: '600' },
});
