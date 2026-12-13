import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { AppColors, Numerals } from '@/constants/theme';
import { today } from '@/lib/format';
import type { Subscription } from '@/lib/ledger-db';
import { useMoney } from '@/lib/privacy';
import { homeCurrency } from '@/lib/settings';
import { chargeValue, daysBetween, dueLabel, isEstimate, money } from '@/lib/subscriptions';

import { card, PressCard, Section } from './ui';

/**
 * The subscriptions that charge in the next two weeks (or the next one, when
 * none do), a missed one first, each with its date as a calendar leaf. The
 * link is what they all cost a month and opens Subscriptions.
 */
export function ComingUp({ subscriptions }: { subscriptions: Subscription[] }) {
  const cash = useMoney();
  const now = today();
  if (!subscriptions.length) return null;
  const monthly = subscriptions.reduce((sum, s) => sum + (s.monthlyValue ?? 0), 0);
  const dated = subscriptions
    .filter((s) => s.nextDue)
    .sort((a, b) => Number(b.status === 'missed') - Number(a.status === 'missed') || a.nextDue!.localeCompare(b.nextDue!));
  const soon = dated.filter((s) => s.status === 'missed' || daysBetween(now, s.nextDue!) <= 14);
  const rows = (soon.length ? soon : dated).slice(0, 3);
  if (!rows.length) return null;
  return (
    <Section
      action={{ hint: 'Opens Subscriptions', label: `${cash.money(monthly, homeCurrency(), 0)} a month`, onPress: () => router.push('/subscriptions') }}
      title="Coming up">
      <PressCard accessibilityHint="Opens Subscriptions" onPress={() => router.push('/subscriptions')} style={styles.card}>
        {rows.map((subscription, index) => {
          const missed = subscription.status === 'missed';
          const date = new Date(`${subscription.nextDue}T12:00:00`);
          const when = missed ? `Missed · ${dueLabel(subscription.nextDue!, now).toLowerCase()}` : dueLabel(subscription.nextDue!, now);
          const amount = money(chargeValue(subscription), isEstimate(subscription), cash.hidden);
          return (
            <View
              accessibilityLabel={`${subscription.name}, ${when}, ${cash.hidden ? 'amount hidden' : amount}`}
              accessible
              key={subscription.id}
              style={[styles.row, index > 0 && styles.divider]}>
              <View style={[styles.leaf, missed && styles.leafMissed]}>
                <Text style={[styles.leafMonth, missed && { color: AppColors.warning }]}>
                  {date.toLocaleDateString(undefined, { month: 'short' }).toUpperCase()}
                </Text>
                <Text style={[styles.leafDay, missed && { color: AppColors.warning }]}>{date.getDate()}</Text>
              </View>
              <View style={styles.copy}>
                <Text numberOfLines={1} style={styles.name}>
                  {subscription.name}
                </Text>
                <Text numberOfLines={1} style={[styles.when, missed && { color: AppColors.warning }]}>
                  {when}
                </Text>
              </View>
              <Text style={styles.amount}>{amount}</Text>
            </View>
          );
        })}
      </PressCard>
    </Section>
  );
}

const styles = StyleSheet.create({
  card: { ...card, paddingHorizontal: 16 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 14, paddingVertical: 13 },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  leaf: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceMuted,
    borderCurve: 'continuous',
    borderRadius: 11,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  leafMissed: { backgroundColor: AppColors.warningSoft },
  leafMonth: { color: AppColors.danger, fontSize: 9, fontWeight: '700', letterSpacing: 0.6, marginBottom: -1 },
  leafDay: { color: AppColors.text, fontSize: 19, ...Numerals, fontWeight: '600' },
  copy: { flex: 1, gap: 2, minWidth: 0 },
  name: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
  when: { color: AppColors.textTertiary, fontSize: 13 },
  amount: { color: AppColors.text, fontSize: 15, ...Numerals, fontWeight: '600' },
});
