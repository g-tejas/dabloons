import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountRoute, HoldForLedgerNames } from '@/components/account-name';
import { tabBarController } from '@/components/compact-tab-controller';
import { AppColors, Numerals } from '@/constants/theme';
import { formatMoney } from '@/lib/format';
import type { Transaction } from '@/lib/types';
import { useDabloons } from '@/state/dabloons';

/**
 * The review tab: every pending (`!`) transaction, newest day first, and the
 * way into the swipe queue (from the top, or from the tapped transaction).
 */
export default function ReviewScreen() {
  const { scrollRef, onScroll } = tabBarController.useCollapsingScroll('review');
  const { staged, loading, refreshing, refresh } = useDabloons();
  const days = useMemo(() => {
    const byDate = new Map<string, Transaction[]>();
    for (const transaction of staged) {
      const list = byDate.get(transaction.date) ?? [];
      list.push(transaction);
      byDate.set(transaction.date, list);
    }
    return [...byDate.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [staged]);
  const total = staged.reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
  const openQueue = (start?: string) =>
    router.push(start ? { pathname: '/(tabs)/(review)/queue', params: { start } } : '/(tabs)/(review)/queue');

  return (
    <View style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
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
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>
              Review
            </Text>
            {staged.length ? (
              <Text style={styles.summary}>
                {staged.length} waiting · {formatMoney(total)} moved
              </Text>
            ) : null}
          </View>

          {loading && !staged.length ? (
            <View style={styles.loading}>
              <ActivityIndicator color={AppColors.textSecondary} />
            </View>
          ) : !staged.length ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons color={AppColors.accentText} name="checkmark" size={28} />
              </View>
              <Text style={styles.emptyTitle}>All caught up</Text>
              <Text style={styles.emptyCopy}>
                New transactions from your bank emails and the AI land here for you to confirm.
              </Text>
            </View>
          ) : (
            <>
              <Pressable
                accessibilityLabel={`Start reviewing ${staged.length} transactions`}
                accessibilityRole="button"
                onPress={() => openQueue()}
                style={({ pressed }) => [styles.start, pressed && styles.pressed]}>
                <Ionicons color={AppColors.accentText} name="albums" size={18} />
                <Text style={styles.startText}>Start reviewing</Text>
              </Pressable>
              <Text style={styles.hint}>Swipe right to confirm, left to skip.</Text>

              {days.map(([date, transactions]) => (
                <View key={date} style={styles.day}>
                  <Text style={styles.dayTitle}>{formatDay(date)}</Text>
                  <View style={styles.card}>
                    {transactions.map((transaction, index) => (
                      <PendingRow
                        first={index === 0}
                        key={transaction.id}
                        onPress={() => openQueue(transaction.id)}
                        transaction={transaction}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </>
          )}
        </Animated.ScrollView>
      </SafeAreaView>
    </View>
  );
}

function PendingRow({ transaction, first, onPress }: { transaction: Transaction; first: boolean; onPress: () => void }) {
  const amount = transaction.amount;
  return (
    <HoldForLedgerNames>
      {(flip) => (
        <Pressable
          accessibilityHint="Opens the swipe review at this transaction"
          accessibilityLabel={`${transaction.memo || transaction.payee}${transaction.memo ? `, ${transaction.payee}` : ''}, ${formatMoney(amount)}`}
          accessibilityRole="button"
          onLongPress={flip}
          onPress={onPress}
          style={({ pressed }) => [styles.row, !first && styles.rowDivider, pressed && styles.pressed]}>
          <View style={styles.rowCopy}>
            <Text numberOfLines={1} style={styles.rowTitle}>
              {transaction.memo || transaction.payee}
            </Text>
            {transaction.memo ? (
              <Text numberOfLines={1} style={styles.rowMemo}>
                {transaction.payee}
              </Text>
            ) : null}
            <Text numberOfLines={1} style={styles.rowRoute}>
              <AccountRoute color={AppColors.textSecondary} transaction={transaction} />
            </Text>
          </View>
          <Text style={[styles.rowAmount, amount > 0 && styles.positive]}>
            {amount > 0 ? '+' : ''}
            {formatMoney(amount)}
          </Text>
        </Pressable>
      )}
    </HoldForLedgerNames>
  );
}

function formatDay(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    weekday: 'short',
    year: date.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric',
  });
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  safeArea: { flex: 1 },
  content: { gap: 14, paddingBottom: 150, paddingHorizontal: 20, paddingTop: 10 },
  header: { gap: 4, marginBottom: 4 },
  title: { color: AppColors.text, fontSize: 34, fontWeight: '700', letterSpacing: -0.8 },
  summary: { color: AppColors.textSecondary, fontSize: 15, ...Numerals },
  loading: { alignItems: 'center', paddingVertical: 80 },
  empty: { alignItems: 'center', gap: 10, paddingHorizontal: 30, paddingVertical: 80 },
  emptyIcon: {
    alignItems: 'center',
    backgroundColor: AppColors.accent,
    borderRadius: 30,
    height: 60,
    justifyContent: 'center',
    marginBottom: 6,
    width: 60,
  },
  emptyTitle: { color: AppColors.text, fontSize: 20, fontWeight: '700' },
  emptyCopy: { color: AppColors.textTertiary, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  start: {
    alignItems: 'center',
    backgroundColor: AppColors.accent,
    borderRadius: 26,
    flexDirection: 'row',
    gap: 8,
    height: 52,
    justifyContent: 'center',
  },
  startText: { color: AppColors.accentText, fontSize: 16, fontWeight: '700' },
  hint: { color: AppColors.textTertiary, fontSize: 12, marginTop: -6, textAlign: 'center' },
  day: { gap: 8, marginTop: 6 },
  dayTitle: { color: AppColors.textSecondary, fontSize: 13, fontWeight: '600', paddingHorizontal: 4 },
  card: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingHorizontal: 16,
  },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 12 },
  rowDivider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  rowCopy: { flex: 1, gap: 2, minWidth: 0 },
  rowTitle: { color: AppColors.text, fontSize: 15, fontWeight: '700' },
  rowMemo: { color: AppColors.textSecondary, fontSize: 13 },
  rowRoute: { color: AppColors.textTertiary, fontSize: 11, marginTop: 2 },
  rowAmount: { color: AppColors.text, fontSize: 15, ...Numerals, fontWeight: '600' },
  positive: { color: AppColors.positive },
  pressed: { opacity: 0.55 },
});
