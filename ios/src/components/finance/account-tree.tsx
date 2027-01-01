/**
 * The accounts as a collapsible tree, shared by Accounts and Investments:
 * parents show the total under them, a parent with a single child folds into
 * it, every level is sorted by absolute balance, and each row can carry a
 * small line of its balance over a range and the change in it.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { Canvas, Path, Skia } from '@shopify/react-native-skia';
import { useEffect, useMemo, useState } from 'react';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AccountName, HoldForLedgerNames } from '@/components/account-name';
import { formatPct } from '@/components/finance/investments-chart';
import { AppColors, Numerals } from '@/constants/theme';
import { formatDate, formatMoney } from '@/lib/format';
import { downsample } from '@/lib/investments';
import { accountTypeLabel, isInvestmentAccount, type AccountOption } from '@/lib/ledger';
import { loadAccountHistory, type AccountHistory } from '@/lib/ledger-db';
import { useMoney } from '@/lib/privacy';
import { homeCurrency } from '@/lib/settings';

/** An account in the tree: a ledger account, a parent of several, or both. */
export type AccountNode = { name: string; balance: number; account?: AccountOption; children: AccountNode[] };

/** A row's line and change over a range. */
export type Trend = {
  spark: number[];
  /** The change in the amount shown (for a liability, in what is owed). */
  change: number;
  /** The change as a share of where it started; null when it started at 0. */
  pct: number | null;
  /** Whether the change is good for net worth (less owed is). */
  good: boolean;
};

/** Below this an amount is nothing: the account is empty, the change none. */
export const CENT = 0.005;

export function rootAccount(account: string) {
  return account.split(':')[0]?.toLowerCase() || 'other';
}

function parentOf(name: string) {
  return name.split(':').slice(0, -1).join(':');
}

/** All ledger accounts at and under a node. */
export function leafNames(node: AccountNode): string[] {
  return [...(node.account ? [node.name] : []), ...node.children.flatMap(leafNames)];
}

function countLeaves(node: AccountNode): number {
  return (node.account ? 1 : 0) + node.children.reduce((sum, child) => sum + countLeaves(child), 0);
}

/**
 * Accounts as a tree under their top-level parent (`assets:broker` holds
 * `fund`, `cash:usd`, ...). A parent with a single child and no balance of its
 * own is folded into that child, so `assets:bank:checking` alone stays one row.
 * Every level is sorted by absolute balance, largest first.
 */
export function accountTree(accounts: AccountOption[]): AccountNode[] {
  const nodes = new Map<string, AccountNode>();
  const top: AccountNode[] = [];
  const nodeFor = (name: string): AccountNode => {
    let node = nodes.get(name);
    if (node) return node;
    node = { name, balance: 0, children: [] };
    nodes.set(name, node);
    const parent = parentOf(name);
    if (parent.includes(':')) nodeFor(parent).children.push(node);
    else top.push(node);
    return node;
  };
  for (const account of accounts) {
    const node = nodeFor(account.name);
    node.account = account;
    node.balance += account.balance;
    for (let name = parentOf(account.name); name.includes(':'); name = parentOf(name)) {
      const ancestor = nodes.get(name);
      if (ancestor) ancestor.balance += account.balance;
    }
  }
  const tidy = (node: AccountNode): AccountNode => {
    node.children = node.children.map(tidy).sort((left, right) => Math.abs(right.balance) - Math.abs(left.balance));
    return node.children.length === 1 && !node.account ? node.children[0] : node;
  };
  return top.map(tidy).sort((left, right) => Math.abs(right.balance) - Math.abs(left.balance));
}

/** The rows to draw: each node, and its children when it is open. */
export function visibleRows(tree: AccountNode[], expanded: Set<string>) {
  const rows: { node: AccountNode; depth: number; parent?: string }[] = [];
  const walk = (node: AccountNode, depth: number, parent?: string) => {
    rows.push({ node, depth, parent });
    if (expanded.has(node.name)) node.children.forEach((child) => walk(child, depth + 1, node.name));
  };
  tree.forEach((node) => walk(node, 0));
  return rows;
}

/** The asset and liability accounts' daily balances (null while loading), loaded once per ledger. */
export function useAccountHistory(db: SQLiteDatabase | null) {
  const [state, setState] = useState<{ db: SQLiteDatabase; history: AccountHistory } | null>(null);
  useEffect(() => {
    if (!db) return;
    let live = true;
    loadAccountHistory(db)
      .then((history) => live && setState({ db, history }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [db]);
  return state && state.db === db ? state.history : null;
}

/**
 * Every node's trend from day `from` (an index into `history.dates`, the
 * baseline) to the last day: its accounts' balances summed per day.
 */
export function nodeTrends(tree: AccountNode[], history: AccountHistory, from: number, points = 32) {
  const trends = new Map<string, Trend>();
  const length = Math.max(0, history.dates.length - from);
  const walk = (node: AccountNode): Float64Array => {
    const sum = new Float64Array(length);
    const own = node.account ? history.values.get(node.name) : undefined;
    if (own) for (let i = 0; i < length; i += 1) sum[i] += own[from + i];
    for (const child of node.children) {
      const series = walk(child);
      for (let i = 0; i < length; i += 1) sum[i] += series[i];
    }
    if (length) {
      const owed = rootAccount(node.name) === 'liabilities';
      const shown = Array.from(sum, (value) => (owed ? -value : value));
      const change = shown[length - 1] - shown[0];
      trends.set(node.name, {
        spark: downsample(shown, points),
        change,
        pct: Math.abs(shown[0]) > CENT ? change / Math.abs(shown[0]) : null,
        good: owed ? change <= 0 : change >= 0,
      });
    }
    return sum;
  };
  tree.forEach(walk);
  return trends;
}

/**
 * One row of the account tree. A parent shows the total of everything under
 * it and opens or closes on tap; a nested row leaves out its parent's prefix.
 * With a trend, a small line of the range and the change under the balance
 * (with `percent`, its share too).
 */
export function AccountRow({
  node,
  depth,
  parent,
  expanded,
  onToggle,
  trend,
  percent = false,
  verifiedDate,
}: {
  node: AccountNode;
  depth: number;
  parent?: string;
  expanded: boolean;
  onToggle: () => void;
  trend?: Trend;
  percent?: boolean;
  verifiedDate?: string;
}) {
  const cash = useMoney();
  const liability = rootAccount(node.name) === 'liabilities';
  const balance = liability ? Math.abs(node.balance) : node.balance;
  const branch = node.children.length > 0;
  const leaves = countLeaves(node);
  const meta = branch
    ? `${leaves} ${leaves === 1 ? 'account' : 'accounts'}`
    : verifiedDate
      ? `Verified ${formatDate(verifiedDate, false)}`
      : node.account && isInvestmentAccount(node.account)
        ? 'Investment'
        : accountTypeLabel(node.name);
  const moved = trend && Math.abs(trend.change) >= 0.5;
  const tone = !moved ? AppColors.textTertiary : trend.good ? AppColors.positive : AppColors.danger;
  const changeText = !trend || !moved
    ? null
    : cash.hidden
      ? trend.pct == null ? null : formatPct(trend.pct)
      : `${trend.change >= 0 ? '+' : '−'}${formatMoney(Math.abs(trend.change), homeCurrency(), 0)}${percent && trend.pct != null ? ` · ${formatPct(trend.pct)}` : ''}`;
  const content = (
    <View style={[styles.row, { paddingLeft: depth * 18 }]}>
      <View style={styles.chevron}>
        {branch ? (
          <Ionicons color={AppColors.textTertiary} name={expanded ? 'chevron-down' : 'chevron-forward'} size={15} />
        ) : null}
      </View>
      <View style={styles.copy}>
        <AccountName account={node.name} from={parent} numberOfLines={1} style={styles.name} />
        <Text numberOfLines={1} style={styles.meta}>{meta}</Text>
      </View>
      {trend ? <Sparkline color={tone} values={trend.spark} /> : null}
      <View style={styles.amounts}>
        <Text style={[styles.balance, branch && styles.branchBalance]}>{cash.money(balance)}</Text>
        {changeText ? <Text style={[styles.change, { color: tone }]}>{changeText}</Text> : null}
      </View>
    </View>
  );
  if (!branch) return content;
  return (
    <HoldForLedgerNames>
      {(flip) => (
        <Pressable
          accessibilityLabel={`${node.name}, ${cash.spoken(balance)}, ${leaves} accounts`}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onLongPress={flip}
          onPress={onToggle}
          style={({ pressed }) => pressed && styles.pressed}>
          {content}
        </Pressable>
      )}
    </HoldForLedgerNames>
  );
}

/** A card of account rows. */
export function AccountCard({
  tree,
  expanded,
  onToggle,
  trends,
  percent,
  verifiedDates,
}: {
  tree: AccountNode[];
  expanded: Set<string>;
  onToggle: (name: string) => void;
  trends?: Map<string, Trend>;
  percent?: boolean;
  verifiedDates: Map<string, string>;
}) {
  return (
    <View style={styles.card}>
      {visibleRows(tree, expanded).map((row, index) => (
        <View key={row.node.name}>
          {index ? <View style={styles.separator} /> : null}
          <AccountRow
            depth={row.depth}
            expanded={expanded.has(row.node.name)}
            node={row.node}
            onToggle={() => onToggle(row.node.name)}
            parent={row.parent}
            percent={percent}
            trend={trends?.get(row.node.name)}
            verifiedDate={verifiedDates.get(row.node.name)}
          />
        </View>
      ))}
    </View>
  );
}

const SPARK_WIDTH = 52;
const SPARK_HEIGHT = 22;

/** A small line of a balance over the range. */
function Sparkline({ values, color }: { values: number[]; color: string }) {
  const path = useMemo(() => {
    const p = Skia.PathBuilder.Make();
    if (values.length < 2) return p.detach();
    const low = Math.min(...values);
    const span = Math.max(...values) - low;
    values.forEach((value, i) => {
      const x = (i / (values.length - 1)) * SPARK_WIDTH;
      const y = span < 0.5 ? SPARK_HEIGHT / 2 : 2 + (1 - (value - low) / span) * (SPARK_HEIGHT - 4);
      if (i) p.lineTo(x, y);
      else p.moveTo(x, y);
    });
    return p.detach();
  }, [values]);
  return (
    <Canvas style={styles.spark}>
      <Path color={color} path={path} strokeCap="round" strokeJoin="round" strokeWidth={1.5} style="stroke" />
    </Canvas>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 23, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', paddingHorizontal: 15 },
  row: { alignItems: 'center', flexDirection: 'row', minHeight: 62 },
  chevron: { alignItems: 'center', marginLeft: -4, marginRight: 4, width: 18 },
  copy: { flex: 1, gap: 2 },
  name: { color: AppColors.text, fontSize: 15, fontWeight: '700' },
  meta: { color: AppColors.textTertiary, fontSize: 11 },
  balance: { color: AppColors.text, fontSize: 14, ...Numerals, fontWeight: '600', marginLeft: 10 },
  branchBalance: { fontWeight: '700' },
  amounts: { alignItems: 'flex-end', gap: 2, minWidth: 92 },
  change: { fontSize: 11, ...Numerals, fontWeight: '600' },
  spark: { height: SPARK_HEIGHT, marginLeft: 8, width: SPARK_WIDTH },
  separator: { backgroundColor: AppColors.border, height: StyleSheet.hairlineWidth, marginLeft: 18 },
  pressed: { opacity: 0.58 },
});
