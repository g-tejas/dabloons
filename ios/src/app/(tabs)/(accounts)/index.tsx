import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated from 'react-native-reanimated';

import { tabBarController } from '@/components/compact-tab-controller';
import { EyeButton } from '@/components/eye-button';
import {
  AccountCard,
  accountTree,
  CENT,
  nodeTrends,
  rootAccount,
  useAccountHistory,
  type AccountNode,
} from '@/components/finance/account-tree';
import { LedgerChart, periodBaseline, type ChartPeriod } from '@/components/finance/ledger-chart';
import { AppColors, Numerals } from '@/constants/theme';
import { chartSeries, isInvestmentAccount, type AccountOption } from '@/lib/ledger';
import { useMoney } from '@/lib/privacy';
import { useDabloons } from '@/state/dabloons';
import { simulatorArgument } from '../../../../modules/widget-preview';

type Section = { key: string; title: string; tree: AccountNode[]; total: number; investments: boolean };

/**
 * Accounts: net worth over time, then every asset and liability account in
 * the ledger's groups (Cash & bank, Investments, ..., Liabilities), each row
 * with its line and change over the chart's period. Empty accounts are left
 * out until asked for. Investments' header opens their own screen.
 */
export default function AccountsScreen() {
  const { scrollRef, onScroll } = tabBarController.useCollapsingScroll('accounts');
  const cash = useMoney();
  // Parent accounts the user opened; all start collapsed.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [period, setPeriod] = useState<ChartPeriod>('3M');
  const [showEmpty, setShowEmpty] = useState(false);
  const { db, accounts, balanceSeries, verifiedDates, refreshing, online, error, refresh } = useDabloons();
  const series = useMemo(() => chartSeries(balanceSeries['net-worth']), [balanceSeries]);
  const history = useAccountHistory(db);

  // `-DabloonsScroll <points>` (simulator only): start that far down, for screenshots.
  const loaded = history !== null;
  useEffect(() => {
    const y = Number(simulatorArgument('DabloonsScroll'));
    if (!loaded || !y) return;
    const timer = setTimeout(() => scrollRef.current?.scrollTo({ animated: false, y }), 600);
    return () => clearTimeout(timer);
  }, [loaded, scrollRef]);

  const sheet = useMemo(() => accounts.filter((account) => ['assets', 'liabilities'].includes(rootAccount(account.name))), [accounts]);
  const empty = sheet.filter((account) => Math.abs(account.balance) < CENT).length;
  const sections = useMemo(
    () => balanceSections(showEmpty ? sheet : sheet.filter((account) => Math.abs(account.balance) >= CENT)),
    [sheet, showEmpty],
  );
  const from = history ? periodBaseline(history.dates, period) : 0;
  const trends = useMemo(
    () => (history ? nodeTrends(sections.flatMap((section) => section.tree), history, from) : undefined),
    [history, sections, from],
  );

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
            {!online && error ? (
              <View style={styles.offlineBanner}>
                <Ionicons color={AppColors.danger} name="cloud-offline-outline" size={18} />
                <Text numberOfLines={2} style={styles.offlineText}>{error}</Text>
              </View>
            ) : null}

            <LedgerChart eyebrow="NET WORTH" onPeriod={setPeriod} period={period} points={series.points} preview={series.preview} />

            {sections.map((section) => {
              const title = (
                <View style={styles.sectionHeader}>
                  <View style={styles.sectionTitleRow}>
                    <Text style={styles.sectionTitle}>{section.title}</Text>
                    {section.investments ? <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={16} /> : null}
                  </View>
                  <Text style={styles.sectionTotal}>{cash.money(section.total)}</Text>
                </View>
              );
              return (
                <View key={section.key} style={styles.section}>
                  {section.investments ? (
                    <Pressable
                      accessibilityHint="Opens how your investments did"
                      accessibilityLabel={`${section.title}, ${cash.spoken(section.total)}`}
                      accessibilityRole="button"
                      onPress={() => {
                        void Haptics.selectionAsync();
                        router.push('/investments');
                      }}
                      style={({ pressed }) => pressed && styles.pressed}>
                      {title}
                    </Pressable>
                  ) : (
                    title
                  )}
                  <AccountCard expanded={expanded} onToggle={toggle} trends={trends} tree={section.tree} verifiedDates={verifiedDates} />
                </View>
              );
            })}

            {!sections.length ? (
              <View style={styles.emptyCard}>
                <Ionicons color={AppColors.textSecondary} name="wallet-outline" size={26} />
                <Text style={styles.emptyTitle}>No accounts yet</Text>
                <Text style={styles.emptyCopy}>Bank, card and investment accounts appear here once they enter the ledger.</Text>
              </View>
            ) : null}

            {empty ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setShowEmpty(!showEmpty);
                }}
                style={({ pressed }) => [styles.emptyToggle, pressed && styles.pressed]}>
                <Text style={styles.emptyToggleText}>
                  {showEmpty ? 'Hide empty accounts' : `Show ${empty} empty ${empty === 1 ? 'account' : 'accounts'}`}
                </Text>
              </Pressable>
            ) : null}
          </Animated.ScrollView>
        </SafeAreaView>
      </View>
    </>
  );
}

/**
 * The accounts by the ledger's group: assets' groups largest first, then
 * liabilities, whose total is what is owed.
 */
function balanceSections(accounts: AccountOption[]): Section[] {
  const groups = new Map<string, AccountOption[]>();
  for (const account of accounts) {
    const key = rootAccount(account.name) === 'liabilities' ? 'Liabilities' : (account.group ?? 'Other');
    groups.set(key, [...(groups.get(key) ?? []), account]);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const owed = rootAccount(list[0].name) === 'liabilities';
      const total = list.reduce((sum, account) => sum + account.balance, 0);
      return { key, title: key, tree: accountTree(list), total: owed ? Math.abs(total) : total, owed, investments: list.some(isInvestmentAccount) };
    })
    .sort((left, right) => Number(left.owed) - Number(right.owed) || Math.abs(right.total) - Math.abs(left.total));
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  safeArea: { flex: 1 },
  header: { alignItems: 'center', backgroundColor: AppColors.background, flexDirection: 'row', height: 52, paddingHorizontal: 16, zIndex: 10 },
  headerSpacer: { width: 36 },
  headerTitle: { color: AppColors.text, flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  content: { gap: 18, paddingBottom: 220, paddingHorizontal: 20, paddingTop: 6 },
  offlineBanner: { alignItems: 'center', backgroundColor: AppColors.dangerSoft, borderRadius: 15, flexDirection: 'row', gap: 10, padding: 13 },
  offlineText: { color: AppColors.danger, flex: 1, fontSize: 13, fontWeight: '600' },
  section: { gap: 9 },
  sectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  sectionTitleRow: { alignItems: 'center', flexDirection: 'row', gap: 4 },
  sectionTitle: { color: AppColors.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  sectionTotal: { color: AppColors.textSecondary, fontSize: 13, ...Numerals, fontWeight: '600' },
  emptyCard: { alignItems: 'center', backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, gap: 8, paddingHorizontal: 28, paddingVertical: 30 },
  emptyTitle: { color: AppColors.text, fontSize: 16, fontWeight: '700' },
  emptyCopy: { color: AppColors.textTertiary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  emptyToggle: { alignItems: 'center', paddingVertical: 6 },
  emptyToggleText: { color: AppColors.textSecondary, fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.58 },
});
