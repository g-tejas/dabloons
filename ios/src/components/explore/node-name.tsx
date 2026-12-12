import { ScrollView, type StyleProp, StyleSheet, Text, type TextStyle, View, Pressable } from 'react-native';

import { AccountName } from '@/components/account-name';
import { AppColors } from '@/constants/theme';
import { formatMoney } from '@/lib/format';
import { homeCurrency } from '@/lib/settings';
import { parentAccount, pathTo, share, type SpendNode } from '@/lib/spend-tree';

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

export const money = (value: number) => formatMoney(value, homeCurrency(), Math.abs(value) >= 1000 ? 0 : 2);
export const roundMoney = (value: number) => formatMoney(value, homeCurrency(), 0);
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

/** What the middle of a ring says: the picked node, else the focus. */
export function CenterLabel({
  focus,
  hover,
  previous,
  compare,
  caption,
  compact,
}: {
  focus: SpendNode;
  hover: SpendNode | null;
  previous: Map<string, SpendNode>;
  compare: boolean;
  caption: string;
  compact?: boolean;
}) {
  const node = hover ?? focus;
  const back = node.weight - node.amount;
  return (
    <View pointerEvents="none" style={styles.center}>
      {node.kind === 'root' ? (
        <Text numberOfLines={1} style={[styles.centerName, compact && styles.small]}>
          {caption}
        </Text>
      ) : (
        <NodeName color={AppColors.textSecondary} node={node} style={[styles.centerName, compact && styles.small]} />
      )}
      <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.centerValue, compact && styles.centerValueSmall]}>
        {roundMoney(node.amount)}
      </Text>
      {compact ? null : compare ? (
        <Delta before={previous.get(node.id)?.amount} now={node.amount} style={styles.centerSub} />
      ) : hover ? (
        <Text numberOfLines={1} style={styles.centerSub}>
          {percent(share(hover))} of {hover.parent?.kind === 'root' ? 'spending' : 'this'}
        </Text>
      ) : back > 0.5 ? (
        <Text numberOfLines={1} style={styles.centerSub}>
          {roundMoney(back)} back
        </Text>
      ) : (
        <Text numberOfLines={1} style={styles.centerSub}>
          {node.count} {node.count === 1 ? 'payment' : 'payments'}
        </Text>
      )}
    </View>
  );
}

/** All spending › food › General: where the charts are; tap a step to go back to it. */
export function Crumbs({ focus, onFocus }: { focus: SpendNode; onFocus: (node: SpendNode) => void }) {
  const path = pathTo(focus);
  return (
    <ScrollView contentContainerStyle={styles.crumbs} horizontal showsHorizontalScrollIndicator={false}>
      {path.map((node, i) => {
        const last = i === path.length - 1;
        return (
          <View key={node.id} style={styles.crumbStep}>
            {i > 0 ? <Text style={styles.crumbArrow}>›</Text> : null}
            <Pressable
              accessibilityLabel={node.kind === 'root' ? 'All spending' : node.label}
              accessibilityRole="button"
              accessibilityState={{ selected: last }}
              disabled={last}
              hitSlop={6}
              onPress={() => {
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
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  delta: { fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '700' },
  center: { alignItems: 'center', gap: 1, position: 'absolute' },
  centerName: { color: AppColors.textSecondary, fontSize: 13, fontWeight: '600', maxWidth: 150 },
  small: { fontSize: 10, maxWidth: 76 },
  centerValue: { color: AppColors.text, fontSize: 26, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -0.8, maxWidth: 150 },
  centerValueSmall: { fontSize: 15, letterSpacing: -0.3, maxWidth: 76 },
  centerSub: { color: AppColors.textTertiary, fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '600', marginTop: 2 },
  crumbs: { alignItems: 'center', gap: 2, paddingHorizontal: 20 },
  crumbStep: { alignItems: 'center', flexDirection: 'row', gap: 2 },
  crumbArrow: { color: AppColors.textTertiary, fontSize: 15, marginHorizontal: 2 },
  crumb: { borderRadius: 13, paddingHorizontal: 10, paddingVertical: 5 },
  crumbLast: { backgroundColor: AppColors.surfaceMuted },
  crumbText: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
