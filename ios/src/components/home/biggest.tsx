import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AccountName, splitEmoji } from '@/components/account-name';
import { AppColors, Numerals } from '@/constants/theme';
import { today } from '@/lib/format';
import { postingValue } from '@/lib/ledger';
import { useMoney } from '@/lib/privacy';
import { useSettings } from '@/lib/settings';
import { categoryColors, mix, NEUTRAL, useSpendRows } from '@/lib/spend-tree';
import type { Transaction } from '@/lib/types';
import { useDabloons } from '@/state/dabloons';

import { card, relativeDay, Section } from './ui';

/**
 * This month's five biggest expenses, pending ones included and marked, each
 * in its category's colour from the tiles above.
 */
export function Biggest({ transactions, month }: { transactions: Transaction[]; month: string }) {
  const { db } = useDabloons();
  const rows = useSpendRows(db);
  const colors = useMemo(() => {
    const byKey = new Map<string, string>();
    if (rows) for (const [key, color] of categoryColors(rows)) byKey.set(key.toLowerCase(), color);
    return byKey;
  }, [rows]);
  const now = today();
  const biggest = useMemo(
    () =>
      transactions
        // A spend's amount is negative (lib/types.ts), so the biggest sorts first.
        .filter((t) => t.date >= `${month}-01` && t.date <= now && t.amount < 0)
        .sort((a, b) => a.amount - b.amount)
        .slice(0, 5),
    [transactions, month, now],
  );
  if (!biggest.length) return null;
  return (
    <Section title="Biggest this month">
      <View style={styles.card}>
        {biggest.map((transaction, index) => (
          <Row colors={colors} key={transaction.id} now={now} transaction={transaction} divider={index > 0} />
        ))}
      </View>
    </Section>
  );
}

function Row({ transaction, colors, now, divider }: { transaction: Transaction; colors: Map<string, string>; now: string; divider: boolean }) {
  const cash = useMoney();
  const settings = useSettings();
  const kind = transaction.category === 'income' ? 'income' : transaction.category === 'transfer' ? 'transfer' : 'spend';
  // The category as the journal writes it (`Expenses:Food`), from its biggest expense posting.
  const account =
    kind === 'spend'
      ? transaction.postings
          .filter((p) => p.account.toLowerCase().startsWith(`expenses:${transaction.category}`))
          .sort((a, b) => postingValue(b) - postingValue(a))[0]
          ?.account.split(':')
          .slice(0, 2)
          .join(':')
      : undefined;
  const color = account ? (colors.get(account.toLowerCase()) ?? NEUTRAL) : NEUTRAL;
  // The category's emoji (the start of its display name) goes in the badge, the rest in the subtitle.
  const named = account ? splitEmoji(settings.names[account] ?? '') : null;
  const emoji = named?.emoji;
  const title = transaction.payee || transaction.memo || 'Untitled';
  const pending = transaction.state === 'staged';
  const amount =
    kind === 'spend'
      ? cash.money(-transaction.amount)
      : kind === 'income'
        ? `+${cash.money(transaction.amount)}`
        : cash.money(Math.abs(transaction.amount));
  return (
    <View
      accessibilityLabel={`${title}, ${cash.hidden ? 'amount hidden' : amount}, ${relativeDay(transaction.date, now)}${pending ? ', to review' : ''}`}
      accessible
      style={[styles.row, divider && styles.divider]}>
      <View
        style={[
          styles.badge,
          {
            backgroundColor:
              kind === 'income' ? AppColors.positiveSoft : kind === 'transfer' ? AppColors.surfaceMuted : mix(color, AppColors.surface, 0.72),
          },
        ]}>
        {kind === 'income' ? (
          <Ionicons color={AppColors.positive} name="arrow-down" size={17} />
        ) : kind === 'transfer' ? (
          <Ionicons color={AppColors.textSecondary} name="swap-horizontal" size={17} />
        ) : emoji ? (
          <Text style={styles.emoji}>{emoji}</Text>
        ) : (
          <Text style={[styles.initial, { color }]}>{title.charAt(0).toUpperCase()}</Text>
        )}
      </View>
      <View style={styles.copy}>
        <Text numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        <Text numberOfLines={1} style={styles.subtitle}>
          {pending ? <Text style={styles.pending}>● To review · </Text> : null}
          {relativeDay(transaction.date, now)}
          {' · '}
          {named?.emoji ? (
            named.rest
          ) : account ? (
            <AccountName account={account} color={AppColors.textTertiary} from={account.split(':')[0]} />
          ) : kind === 'income' ? (
            'Income'
          ) : (
            'Transfer'
          )}
        </Text>
      </View>
      <Text
        style={[
          styles.amount,
          kind === 'income' && { color: AppColors.positive },
          kind === 'transfer' && { color: AppColors.textSecondary },
        ]}>
        {amount}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...card, paddingHorizontal: 16 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 13, paddingVertical: 12 },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  badge: { alignItems: 'center', borderCurve: 'continuous', borderRadius: 12, height: 40, justifyContent: 'center', width: 40 },
  emoji: { fontSize: 19 },
  initial: { fontSize: 17, fontWeight: '700' },
  copy: { flex: 1, gap: 2, minWidth: 0 },
  title: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
  subtitle: { color: AppColors.textTertiary, fontSize: 13 },
  pending: { color: AppColors.warning },
  amount: { color: AppColors.text, fontSize: 15, ...Numerals, fontWeight: '600' },
});
