import { useMemo } from 'react';
import { Pressable, ScrollView, type StyleProp, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { AccountName, HoldForLedgerNames } from '@/components/account-name';
import { AppColors, Numerals } from '@/constants/theme';
import { useMoney } from '@/lib/privacy';
import { homeCurrency } from '@/lib/settings';
import { parentAccount, pathTo, type SpendNode } from '@/lib/spend-tree';

import { haptics } from './haptics';

/** A node's name: an account relative to the one above it, else its label. */
export function NodeName({
  node,
  style,
  color,
  faint,
  numberOfLines = 1,
}: {
  node: SpendNode;
  style?: StyleProp<TextStyle>;
  color?: string;
  faint?: string;
  numberOfLines?: number;
}) {
  if (node.kind === 'account') {
    return <AccountName account={node.account} color={color} faint={faint} from={parentAccount(node)} numberOfLines={numberOfLines} style={style} />;
  }
  return (
    <Text numberOfLines={numberOfLines} style={[style, color ? { color } : null]}>
      {node.kind === 'root' ? 'All spending' : node.label}
    </Text>
  );
}

/** Explore's amounts, through the eye: `money` to the cent under 1,000, `round` in whole units. */
export function useAmounts() {
  const cash = useMoney();
  return useMemo(
    () => ({
      hidden: cash.hidden,
      money: (value: number) => cash.money(value, homeCurrency(), Math.abs(value) >= 1000 ? 0 : 2),
      round: (value: number) => cash.money(value, homeCurrency(), 0),
      spoken: cash.spoken,
    }),
    [cash],
  );
}
export const percent = (value: number) => `${value >= 0.995 ? Math.round(value * 100) : value >= 0.1 ? Math.round(value * 100) : (value * 100).toFixed(value >= 0.01 ? 1 : 2)}%`;

/** Change against the previous period: "▲ 12%", coral when spending went up, sage when down. */
export function Delta({ now, before, style }: { now: number; before: number | undefined; style?: StyleProp<TextStyle> }) {
  if (before === undefined || before <= 0.005) {
    return now > 0.005 ? <Text style={[styles.delta, { color: AppColors.warning }, style]}>new</Text> : null;
  }
  const change = (now - before) / before;
  if (Math.abs(change) < 0.005) return <Text style={[styles.delta, { color: AppColors.textTertiary }, style]}>same</Text>;
  return (
    <Text style={[styles.delta, { color: change > 0 ? AppColors.danger : AppColors.positive }, style]}>
      {change > 0 ? '▲' : '▼'} {Math.round(Math.abs(change) * 100)}%
    </Text>
  );
}

/** All spending › food › General: where the tiles are; tap a step to go back to it. */
export function Crumbs({ focus, onFocus }: { focus: SpendNode; onFocus: (node: SpendNode) => void }) {
  const path = pathTo(focus);
  return (
    <ScrollView contentContainerStyle={styles.crumbs} horizontal showsHorizontalScrollIndicator={false}>
      {path.map((node, i) => {
        const last = i === path.length - 1;
        return (
          <View key={node.id} style={styles.crumbStep}>
            {i > 0 ? <Text style={styles.crumbArrow}>›</Text> : null}
            <HoldForLedgerNames>
              {(flip) => (
                <Pressable
                  accessibilityLabel={node.kind === 'root' ? 'All spending' : node.label}
                  accessibilityRole="button"
                  accessibilityState={{ selected: last }}
                  hitSlop={6}
                  onLongPress={flip}
                  onPress={() => {
                    if (last) return;
                    haptics.back();
                    onFocus(node);
                  }}
                  style={({ pressed }) => [styles.crumb, last && styles.crumbLast, pressed && styles.pressed]}>
                  <NodeName
                    color={last ? AppColors.text : AppColors.textSecondary}
                    faint={AppColors.textTertiary}
                    node={node}
                    style={styles.crumbText}
                  />
                </Pressable>
              )}
            </HoldForLedgerNames>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  delta: { fontSize: 12, ...Numerals, fontWeight: '700' },
  crumbs: { alignItems: 'center', gap: 2, paddingHorizontal: 20 },
  crumbStep: { alignItems: 'center', flexDirection: 'row', gap: 2 },
  crumbArrow: { color: AppColors.textTertiary, fontSize: 15, marginHorizontal: 2 },
  crumb: { borderRadius: 13, paddingHorizontal: 10, paddingVertical: 5 },
  crumbLast: { backgroundColor: AppColors.surfaceMuted },
  crumbText: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
