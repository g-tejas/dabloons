import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EyeButton } from '@/components/eye-button';
import { AccountCard, accountTree, CENT, leafNames, type Trend } from '@/components/finance/account-tree';
import { InvestmentsChart } from '@/components/finance/investments-chart';
import { AppColors } from '@/constants/theme';
import { today } from '@/lib/format';
import { downsample, loadInvestments, performance, rangeStart, type InvestmentData, type Range } from '@/lib/investments';
import { isInvestmentAccount } from '@/lib/ledger';
import { useDabloons } from '@/state/dabloons';

/**
 * Investments (from Accounts' Investments header): the holdings' value
 * stacked or their price return, over a range, and each holding with its line
 * and gain over that range (the change in value less the money put in).
 */
export default function InvestmentsScreen() {
  const insets = useSafeAreaInsets();
  const { db, accounts, verifiedDates } = useDabloons();
  const [range, setRange] = useState<Range>('3M');
  const [data, setData] = useState<InvestmentData | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!db) return;
    let live = true;
    loadInvestments(db, today())
      .then((loaded) => live && setData(loaded))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [db]);

  const all = useMemo(() => accounts.filter((account) => isInvestmentAccount(account)), [accounts]);
  // The chart keeps holdings sold since, so the past adds up; the list shows what is held.
  const groups = useMemo(() => accountTree(all).map((node) => ({ account: node.name, accounts: leafNames(node) })), [all]);
  const tree = useMemo(() => accountTree(all.filter((account) => Math.abs(account.balance) >= CENT)), [all]);
  const from = data ? rangeStart(data.dates, range) : 0;
  const trends = useMemo(() => {
    const out = new Map<string, Trend>();
    if (!data) return out;
    const walk = (node: (typeof tree)[number]) => {
      const result = performance(data, leafNames(node), from);
      out.set(node.name, { spark: downsample(result.values, 48), change: result.gain, pct: result.pct, good: result.gain >= 0 });
      node.children.forEach(walk);
    };
    tree.forEach(walk);
    return out;
  }, [data, tree, from]);

  function toggle(name: string) {
    void Haptics.selectionAsync();
    setExpanded((open) => {
      const next = new Set(open);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.topBar, { paddingTop: insets.top + 4 }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.back()}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
          <Ionicons color={AppColors.text} name="chevron-back" size={20} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>Investments</Text>
        <EyeButton round />
      </View>
      {!data ? (
        <View style={styles.loading}>
          <ActivityIndicator color={AppColors.textSecondary} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]} showsVerticalScrollIndicator={false}>
          {data.dates.length > 1 ? <InvestmentsChart data={data} from={from} groups={groups} onRange={setRange} range={range} /> : null}
          {tree.length ? (
            <AccountCard expanded={expanded} onToggle={toggle} percent trends={trends} tree={tree} verifiedDates={verifiedDates} />
          ) : (
            <View style={styles.emptyCard}>
              <Ionicons color={AppColors.textSecondary} name="trending-up-outline" size={26} />
              <Text style={styles.emptyTitle}>No investment accounts yet</Text>
              <Text style={styles.emptyCopy}>
                Brokerage, retirement, securities, and crypto accounts will appear here once they enter the ledger.
              </Text>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  topBar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 4, paddingHorizontal: 16 },
  title: { color: AppColors.text, fontSize: 17, fontWeight: '600' },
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
  pressed: { opacity: 0.6 },
  loading: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  content: { gap: 18, paddingHorizontal: 20, paddingTop: 10 },
  emptyCard: { alignItems: 'center', backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, gap: 8, paddingHorizontal: 28, paddingVertical: 30 },
  emptyTitle: { color: AppColors.text, fontSize: 16, fontWeight: '700' },
  emptyCopy: { color: AppColors.textTertiary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
});
