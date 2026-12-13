import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import { Canvas, Path, Skia } from '@shopify/react-native-skia';
import { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated from 'react-native-reanimated';

import { AccountName, HoldForLedgerNames } from '@/components/account-name';
import { tabBarController } from '@/components/compact-tab-controller';
import { EyeButton } from '@/components/eye-button';
import { formatPct, InvestmentsChart } from '@/components/finance/investments-chart';
import { LedgerChart } from '@/components/finance/ledger-chart';
import { AppColors, Numerals } from '@/constants/theme';
import { formatDate, formatMoney, today } from '@/lib/format';
import { useMoney } from '@/lib/privacy';
import {
  downsample,
  loadInvestments,
  performance,
  rangeStart,
  type InvestmentData,
  type Range,
} from '@/lib/investments';
import {
  accountTypeLabel,
  chartSeries,
  isInvestmentAccount,
  type AccountOption,
  type BalanceSeriesView,
} from '@/lib/ledger';
import { useDabloons } from '@/state/dabloons';
import { homeCurrency } from '@/lib/settings';

type AccountView = BalanceSeriesView | 'all';

const VIEWS: { key: AccountView; label: string }[] = [
  { key: 'net-worth', label: 'Net Worth' },
  { key: 'assets', label: 'Assets' },
  { key: 'liabilities', label: 'Liabilities' },
  { key: 'investments', label: 'Investments' },
  { key: 'all', label: 'All' },
];

export default function AccountsScreen() {
  const { scrollRef, onScroll } = tabBarController.useCollapsingScroll('accounts');
  const cash = useMoney();
  const [selectedView, setSelectedView] = useState<AccountView>('net-worth');
  // Parent accounts the user opened; all start collapsed.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [range, setRange] = useState<Range>('3M');
  const [investments, setInvestments] = useState<InvestmentData | null>(null);
  const {
    db,
    accounts,
    balanceSeries,
    totals,
    verifiedDates,
    refreshing,
    online,
    error,
    refresh,
  } = useDabloons();
  // Balance-sheet totals from SQL (loadBalanceTotals).
  const { assets: assetTotal, liabilities: liabilityTotal, netWorth } = totals;
  const seriesView: BalanceSeriesView = selectedView === 'all' ? 'net-worth' : selectedView;
  const series = useMemo(() => chartSeries(balanceSeries[seriesView]), [balanceSeries, seriesView]);
  const groups = useMemo(
    () => accountGroups(accounts, selectedView),
    [accounts, selectedView],
  );
  // The latest balance assertion in the journal for each account.
  const latestWatermark = verifiedDates;

  // Investments: daily values, contributions and prices, loaded when the tab is open.
  const showInvestments = selectedView === 'investments';
  useEffect(() => {
    if (!showInvestments || !db) return;
    let live = true;
    loadInvestments(db, today())
      .then((data) => live && setInvestments(data))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [db, showInvestments]);
  const from = investments ? rangeStart(investments.dates, range) : 0;
  const investmentGroups = useMemo(
    () => (showInvestments ? (groups[0]?.tree ?? []).map((node) => ({ account: node.name, accounts: leafNames(node) })) : []),
    [groups, showInvestments],
  );
  const performanceOf = (node: AccountNode) => {
    if (!showInvestments || !investments) return undefined;
    const result = performance(investments, leafNames(node), from);
    return { spark: downsample(result.values, 48), gain: result.gain, pct: result.pct };
  };

  function toggle(name: string) {
    void Haptics.selectionAsync();
    setExpanded((open) => {
      const next = new Set(open);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function selectView(view: AccountView) {
    setSelectedView(view);
    void Haptics.selectionAsync();
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.screen}>
        <SafeAreaView edges={['top']} style={styles.safeArea}>
          <View style={styles.header}>
            <View style={styles.headerSpacer} />
            <Text accessibilityRole="header" style={styles.headerTitle}>Accounts</Text>
            <EyeButton style={styles.headerSpacer} />
          </View>

          <Animated.ScrollView
            contentContainerStyle={styles.content}
            onScroll={onScroll}
            ref={scrollRef}
            refreshControl={
              <RefreshControl
                onRefresh={() => void refresh().catch(() => undefined)}
                refreshing={refreshing}
                tintColor={AppColors.textSecondary}
              />
            }
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}>
            <ScrollView
              contentContainerStyle={styles.viewSelectorContent}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.viewSelector}>
              {VIEWS.map((view) => {
                const selected = view.key === selectedView;
                return (
                  <Pressable
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    key={view.key}
                    onPress={() => selectView(view.key)}
                    style={[styles.viewPill, selected && styles.viewPillSelected]}>
                    <Text style={[styles.viewPillText, selected && styles.viewPillTextSelected]}>
                      {view.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {!online && error ? (
              <View style={styles.offlineBanner}>
                <Ionicons color={AppColors.danger} name="cloud-offline-outline" size={18} />
                <Text numberOfLines={2} style={styles.offlineText}>{error}</Text>
              </View>
            ) : null}

            {showInvestments && investments && investments.dates.length > 1 ? (
              <InvestmentsChart
                data={investments}
                from={from}
                groups={investmentGroups}
                onRange={setRange}
                range={range}
              />
            ) : (
              <LedgerChart
                eyebrow={heroLabel(selectedView)}
                points={series.points}
                preview={series.preview}
              />
            )}

            {selectedView === 'net-worth' || selectedView === 'all' ? (
              <View style={styles.summaryRow}>
                <SummaryCard
                  count={totals.assetAccounts}
                  label="Assets"
                  onPress={() => selectView('assets')}
                  value={assetTotal}
                />
                <SummaryCard
                  count={totals.liabilityAccounts}
                  label="Liabilities"
                  onPress={() => selectView('liabilities')}
                  tone="liability"
                  value={liabilityTotal}
                />
              </View>
            ) : null}

            {selectedView !== 'net-worth' && selectedView !== 'all' ? (
              <View style={styles.netWorthStrip}>
                <Text style={styles.netWorthStripLabel}>Net worth</Text>
                <Text style={styles.netWorthStripValue}>{cash.money(netWorth)}</Text>
              </View>
            ) : null}

            {groups.length ? (
              groups.map((group) => (
                <View key={group.key} style={styles.accountSection}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>{group.title}</Text>
                    <Text style={styles.sectionTotal}>{cash.money(group.total)}</Text>
                  </View>
                  <View style={styles.accountCard}>
                    {visibleRows(group.tree, expanded).map((row, index) => (
                      <View key={row.node.name}>
                        {index ? <View style={styles.separator} /> : null}
                        <AccountRow
                          depth={row.depth}
                          expanded={expanded.has(row.node.name)}
                          node={row.node}
                          onToggle={() => toggle(row.node.name)}
                          parent={row.parent}
                          performance={performanceOf(row.node)}
                          verifiedDate={latestWatermark.get(row.node.name)}
                        />
                      </View>
                    ))}
                  </View>
                </View>
              ))
            ) : (
              <View style={styles.emptyCard}>
                <Ionicons color={AppColors.textSecondary} name="trending-up-outline" size={26} />
                <Text style={styles.emptyTitle}>No investment accounts yet</Text>
                <Text style={styles.emptyCopy}>
                  Brokerage, retirement, securities, and crypto accounts will appear here once
                  they enter the ledger.
                </Text>
              </View>
            )}
          </Animated.ScrollView>
        </SafeAreaView>
      </View>
    </>
  );
}

function SummaryCard({
  label,
  value,
  count,
  onPress,
  tone = 'asset',
}: {
  label: string;
  value: number;
  count: number;
  onPress: () => void;
  tone?: 'asset' | 'liability';
}) {
  const cash = useMoney();
  return (
    <Pressable
      accessibilityLabel={`${label}, ${cash.spoken(value)}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.summaryCard, pressed && styles.pressed]}>
      <View style={styles.summaryTitleRow}>
        <Text style={styles.summaryLabel}>{label}</Text>
        <Ionicons
          color={tone === 'asset' ? AppColors.positive : AppColors.lavender}
          name={tone === 'asset' ? 'arrow-up-circle-outline' : 'arrow-down-circle-outline'}
          size={17}
        />
      </View>
      <Text style={styles.summaryValue}>{cash.money(value)}</Text>
      <Text style={styles.summaryMeta}>{count} {count === 1 ? 'account' : 'accounts'}</Text>
    </Pressable>
  );
}

/**
 * One row of the account tree. A parent shows the total of everything under
 * it and opens or closes on tap; a nested row leaves out its parent's prefix.
 */
function AccountRow({
  node,
  depth,
  parent,
  expanded,
  onToggle,
  performance,
  verifiedDate,
}: {
  node: AccountNode;
  depth: number;
  parent?: string;
  expanded: boolean;
  onToggle: () => void;
  /** Investments only: value over the chosen range and the gain in it. */
  performance?: { spark: number[]; gain: number; pct: number | null };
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
  const content = (
    <View style={[styles.accountRow, { paddingLeft: depth * 18 }]}>
      <View style={styles.chevron}>
        {branch ? (
          <Ionicons color={AppColors.textTertiary} name={expanded ? 'chevron-down' : 'chevron-forward'} size={15} />
        ) : null}
      </View>
      <View style={styles.accountCopy}>
        <AccountName account={node.name} from={parent} numberOfLines={1} style={styles.accountName} />
        <Text numberOfLines={1} style={styles.accountMeta}>{meta}</Text>
      </View>
      {performance ? (
        <Sparkline color={performance.gain >= 0 ? AppColors.positive : AppColors.danger} values={performance.spark} />
      ) : null}
      <View style={styles.amounts}>
        <Text style={[styles.accountBalance, branch && styles.branchBalance]}>{cash.money(balance)}</Text>
        {performance ? (
          <Text style={[styles.gain, { color: performance.gain >= 0 ? AppColors.positive : AppColors.danger }]}>
            {cash.hidden
              ? formatPct(performance.pct)
              : `${performance.gain >= 0 ? '+' : '−'}${formatMoney(Math.abs(performance.gain), homeCurrency(), 0)}${performance.pct == null ? '' : ` · ${formatPct(performance.pct)}`}`}
          </Text>
        ) : null}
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

const SPARK_WIDTH = 52;
const SPARK_HEIGHT = 22;

/** A small line of an account's value over the chosen range. */
function Sparkline({ values, color }: { values: number[]; color: string }) {
  const path = useMemo(() => {
    const p = Skia.Path.Make();
    if (values.length < 2) return p;
    const low = Math.min(...values);
    const span = Math.max(...values) - low || 1;
    values.forEach((value, i) => {
      const x = (i / (values.length - 1)) * SPARK_WIDTH;
      const y = 2 + (1 - (value - low) / span) * (SPARK_HEIGHT - 4);
      if (i) p.lineTo(x, y);
      else p.moveTo(x, y);
    });
    return p;
  }, [values]);
  return (
    <Canvas style={styles.spark}>
      <Path color={color} path={path} strokeCap="round" strokeJoin="round" strokeWidth={1.5} style="stroke" />
    </Canvas>
  );
}

/** All ledger accounts at and under a node. */
function leafNames(node: AccountNode): string[] {
  return [...(node.account ? [node.name] : []), ...node.children.flatMap(leafNames)];
}

/** An account in the tree: a ledger account, a parent of several, or both. */
type AccountNode = { name: string; balance: number; account?: AccountOption; children: AccountNode[] };

/**
 * Accounts as a tree under their top-level parent (`assets:broker` holds
 * `fund`, `cash:usd`, ...). A parent with a single child and no balance of its
 * own is folded into that child, so `assets:bank:checking` alone stays one row.
 * Every level is sorted by absolute balance, largest first.
 */
function accountTree(accounts: AccountOption[]): AccountNode[] {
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
function visibleRows(tree: AccountNode[], expanded: Set<string>) {
  const rows: { node: AccountNode; depth: number; parent?: string }[] = [];
  const walk = (node: AccountNode, depth: number, parent?: string) => {
    rows.push({ node, depth, parent });
    if (expanded.has(node.name)) node.children.forEach((child) => walk(child, depth + 1, node.name));
  };
  tree.forEach((node) => walk(node, 0));
  return rows;
}

function parentOf(name: string) {
  return name.split(':').slice(0, -1).join(':');
}

function countLeaves(node: AccountNode): number {
  return (node.account ? 1 : 0) + node.children.reduce((sum, child) => sum + countLeaves(child), 0);
}

type AccountGroup = {
  key: string;
  title: string;
  tree: AccountNode[];
  total: number;
};

function accountGroups(accounts: AccountOption[], view: AccountView): AccountGroup[] {
  if (view === 'investments') {
    return makeGroups([{ key: 'investments', title: 'Investments', accounts: accounts.filter((account) => isInvestmentAccount(account)) }]);
  }
  if (view === 'assets') {
    return makeGroups([
      { key: 'cash-assets', title: 'Cash & assets', accounts: accounts.filter((account) => rootAccount(account.name) === 'assets' && !isInvestmentAccount(account)) },
      { key: 'investments', title: 'Investments', accounts: accounts.filter((account) => isInvestmentAccount(account)) },
    ]);
  }
  if (view === 'liabilities') {
    return makeGroups([{ key: 'liabilities', title: 'Liabilities', accounts: accounts.filter((account) => rootAccount(account.name) === 'liabilities'), absolute: true }]);
  }
  if (view === 'net-worth') {
    return makeGroups([
      { key: 'assets', title: 'Assets', accounts: accounts.filter((account) => rootAccount(account.name) === 'assets') },
      { key: 'liabilities', title: 'Liabilities', accounts: accounts.filter((account) => rootAccount(account.name) === 'liabilities'), absolute: true },
    ]);
  }
  const roots = ['assets', 'liabilities', 'expenses', 'income', 'equity', 'other'];
  return makeGroups(
    roots.map((root) => ({
      absolute: root === 'liabilities',
      accounts: accounts.filter((account) => normalizedRoot(account.name) === root),
      key: root,
      title: root === 'other' ? 'Other' : titleCase(root),
    })),
  );
}

function makeGroups(
  groups: { key: string; title: string; accounts: AccountOption[]; absolute?: boolean }[],
): AccountGroup[] {
  return groups
    .filter((group) => group.accounts.length)
    .map((group) => ({
      tree: accountTree(group.accounts),
      key: group.key,
      title: group.title,
      total: totalBalance(group.accounts, group.absolute),
    }));
}

function totalBalance(accounts: AccountOption[], absolute = false) {
  return accounts.reduce(
    (total, account) => total + (absolute ? Math.abs(account.balance) : account.balance),
    0,
  );
}

function rootAccount(account: string) {
  return account.split(':')[0]?.toLowerCase() || 'other';
}

function normalizedRoot(account: string) {
  const root = rootAccount(account);
  return ['assets', 'liabilities', 'expenses', 'income', 'equity'].includes(root) ? root : 'other';
}

function heroLabel(view: AccountView) {
  if (view === 'assets') return 'TOTAL ASSETS';
  if (view === 'liabilities') return 'TOTAL LIABILITIES';
  if (view === 'investments') return 'INVESTMENTS';
  return 'NET WORTH';
}

function titleCase(value: string) {
  return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  safeArea: { flex: 1 },
  header: { alignItems: 'center', backgroundColor: AppColors.background, flexDirection: 'row', height: 52, paddingHorizontal: 16, zIndex: 10 },
  headerSpacer: { width: 36 },
  headerTitle: { color: AppColors.text, flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  content: { gap: 18, paddingBottom: 220, paddingHorizontal: 20, paddingTop: 6 },
  viewSelector: { marginHorizontal: -20 },
  viewSelectorContent: { gap: 6, paddingHorizontal: 20 },
  viewPill: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 8 },
  viewPillSelected: { backgroundColor: AppColors.accent, borderColor: AppColors.accent },
  viewPillText: { color: AppColors.textSecondary, fontSize: 12, fontWeight: '700' },
  viewPillTextSelected: { color: AppColors.accentText },
  offlineBanner: { alignItems: 'center', backgroundColor: AppColors.dangerSoft, borderRadius: 15, flexDirection: 'row', gap: 10, padding: 13 },
  offlineText: { color: AppColors.danger, flex: 1, fontSize: 13, fontWeight: '600' },
  summaryRow: { flexDirection: 'row', gap: 12 },
  summaryCard: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, flex: 1, gap: 4, minHeight: 104, padding: 14 },
  summaryTitleRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  summaryLabel: { color: AppColors.textSecondary, fontSize: 12, fontWeight: '700' },
  summaryValue: { color: AppColors.text, fontSize: 17, ...Numerals, fontWeight: '700' },
  summaryMeta: { color: AppColors.textTertiary, fontSize: 11 },
  netWorthStrip: { alignItems: 'center', borderBottomColor: AppColors.border, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 2 },
  netWorthStripLabel: { color: AppColors.textSecondary, fontSize: 13, fontWeight: '600' },
  netWorthStripValue: { color: AppColors.text, fontSize: 14, ...Numerals, fontWeight: '700' },
  accountSection: { gap: 9 },
  sectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  sectionTitle: { color: AppColors.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  sectionTotal: { color: AppColors.textSecondary, fontSize: 13, ...Numerals, fontWeight: '600' },
  accountCard: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 23, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', paddingHorizontal: 15 },
  accountRow: { alignItems: 'center', flexDirection: 'row', minHeight: 62 },
  chevron: { alignItems: 'center', marginLeft: -4, marginRight: 4, width: 18 },
  accountCopy: { flex: 1, gap: 2 },
  accountName: { color: AppColors.text, fontSize: 15, fontWeight: '700' },
  accountMeta: { color: AppColors.textTertiary, fontSize: 11 },
  accountBalance: { color: AppColors.text, fontSize: 14, ...Numerals, fontWeight: '600', marginLeft: 10 },
  branchBalance: { fontWeight: '700' },
  amounts: { alignItems: 'flex-end', gap: 2, minWidth: 92 },
  gain: { fontSize: 11, ...Numerals, fontWeight: '600' },
  spark: { height: SPARK_HEIGHT, marginLeft: 8, width: SPARK_WIDTH },
  separator: { backgroundColor: AppColors.border, height: StyleSheet.hairlineWidth, marginLeft: 18 },
  emptyCard: { alignItems: 'center', backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, gap: 8, paddingHorizontal: 28, paddingVertical: 30 },
  emptyTitle: { color: AppColors.text, fontSize: 16, fontWeight: '700' },
  emptyCopy: { color: AppColors.textTertiary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  pressed: { opacity: 0.58 },
});
