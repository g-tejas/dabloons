import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EyeButton } from '@/components/eye-button';
import { confirmCancelled, Monogram } from '@/components/subscription-parts';
import { AppColors } from '@/constants/theme';
import { today } from '@/lib/format';
import { homeCurrency } from '@/lib/settings';
import { loadSubscriptionCharges, type Subscription, type SubscriptionCharge } from '@/lib/ledger-db';
import { useMoney } from '@/lib/privacy';
import {
  cadence,
  cadenceLabel,
  chargeValue,
  dayLabel,
  dueLabel,
  isEstimate,
  money,
  monthLabel,
  seriesColor,
} from '@/lib/subscriptions';
import { useDabloons } from '@/state/dabloons';

/** Bars in the charge history. */
const HISTORY = 12;

/**
 * One subscription: what a charge costs, when the next one is, what it has
 * cost so far, and every charge (transactions tagged with its id), with a bar
 * for each so a price change shows.
 */
export default function SubscriptionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { subscriptions, db } = useDabloons();
  const index = subscriptions.findIndex((s) => s.id === id);
  const subscription = index >= 0 ? subscriptions[index]! : null;
  const [charges, setCharges] = useState<SubscriptionCharge[] | null>(null);

  useEffect(() => {
    if (!db || !subscription) return;
    let live = true;
    loadSubscriptionCharges(db, subscription)
      .then((rows) => live && setCharges(rows))
      .catch(() => live && setCharges([]));
    return () => {
      live = false;
    };
  }, [db, subscription]);

  return (
    <View style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.fill}>
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => router.back()}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
            <Ionicons color={AppColors.text} name="chevron-back" size={20} />
          </Pressable>
          <EyeButton round />
        </View>
        {!subscription ? (
          <View style={styles.gone}>
            <Text style={styles.goneText}>This subscription is no longer active.</Text>
          </View>
        ) : (
          <Details charges={charges} color={seriesColor(index)} subscription={subscription} />
        )}
      </SafeAreaView>
    </View>
  );
}

function Details({ subscription, color, charges }: { subscription: Subscription; color: string; charges: SubscriptionCharge[] | null }) {
  const now = today();
  const { hidden } = useMoney();
  const estimate = isEstimate(subscription);
  const yearly = cadence(subscription) === 'yearly';
  const unit = yearly ? '/yr' : cadence(subscription) === 'weekly' ? '/wk' : '/mo';
  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.identity}>
        <Monogram color={color} name={subscription.name} size={56} />
        <Text style={styles.name}>{subscription.name}</Text>
        <View style={styles.metaLine}>
          <Text style={styles.meta}>{cadenceLabel(subscription)}</Text>
          <Text style={[styles.pill, subscription.status === 'missed' ? styles.pillMissed : styles.pillLive]}>
            {subscription.status === 'missed' ? 'Missed' : 'Active'}
          </Text>
        </View>
      </View>

      <View style={styles.price}>
        <View style={styles.priceRow}>
          <Text adjustsFontSizeToFit numberOfLines={1} style={styles.priceValue}>
            {money(chargeValue(subscription), estimate, hidden)}
          </Text>
          <Text style={styles.priceUnit}>{unit}</Text>
        </View>
        {estimate && subscription.amountText && !hidden ? (
          <Text style={styles.priceSub}>
            Billed as {subscription.amountText}; shown at what the last charge cost in {homeCurrency()}
          </Text>
        ) : null}
      </View>

      {subscription.nextDue ? (
        <View style={[styles.next, subscription.status === 'missed' && styles.nextMissed]}>
          <Ionicons color={subscription.status === 'missed' ? AppColors.warning : AppColors.textSecondary} name="calendar-outline" size={18} />
          <Text style={styles.nextLabel}>{subscription.status === 'missed' ? 'Expected' : 'Next charge'}</Text>
          <Text style={styles.nextValue}>
            {dayLabel(subscription.nextDue)} · {dueLabel(subscription.nextDue, now)}
          </Text>
        </View>
      ) : null}

      <View style={styles.stats}>
        <Stat label="Per month" value={money(subscription.monthlyValue, estimate, hidden)} />
        <Stat label="Paid so far" value={money(subscription.totalValue, false, hidden)} />
        <Stat label="Since" value={subscription.firstCharge ? monthLabel(subscription.firstCharge) : '—'} />
      </View>

      {charges && charges.length ? (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              Charges
            </Text>
            <Text style={styles.sectionSubtitle}>{charges.length === 1 ? '1 charge' : `${charges.length} charges`}</Text>
          </View>
          <View style={styles.card}>
            {charges.length > 1 ? <History charges={charges} color={color} /> : null}
            {charges.map((charge, i) => (
              <View
                accessibilityLabel={`${dayLabel(charge.date)}, ${hidden ? 'amount hidden' : money(charge.value)}`}
                accessible
                key={charge.id}
                style={[styles.row, (i > 0 || charges.length > 1) && styles.divider]}>
                <View style={styles.rowCopy}>
                  <Text numberOfLines={1} style={styles.rowTitle}>
                    {charge.description}
                  </Text>
                  <Text style={styles.rowSubtitle}>{dayLabel(charge.date)}</Text>
                </View>
                <Text style={styles.rowAmount}>{money(charge.value, false, hidden)}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {subscription.status === 'missed' ? (
        <Pressable accessibilityRole="button" onPress={() => confirmCancelled(subscription)} style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
          <Text style={styles.cancelText}>I cancelled it</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View accessibilityLabel={`${label}: ${value}`} accessible style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={styles.statValue}>
        {value}
      </Text>
    </View>
  );
}

/** A bar per charge, oldest on the left, so a price change shows at a glance. */
function History({ charges, color }: { charges: SubscriptionCharge[]; color: string }) {
  const shown = charges.slice(0, HISTORY).reverse();
  const max = Math.max(...shown.map((c) => c.value ?? 0), 0.01);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.history}>
      <View style={styles.bars}>
        {shown.map((charge, i) => (
          <View key={charge.id} style={styles.barSlot}>
            <View
              style={[
                styles.bar,
                { backgroundColor: color, height: `${Math.max(((charge.value ?? 0) / max) * 100, 4)}%`, opacity: i === shown.length - 1 ? 1 : 0.55 },
              ]}
            />
          </View>
        ))}
      </View>
      <View style={styles.barLabels}>
        <Text style={styles.barLabel}>{monthLabel(shown[0]!.date)}</Text>
        <Text style={styles.barLabel}>{monthLabel(shown.at(-1)!.date)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  fill: { flex: 1 },
  header: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 4 },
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
  gone: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 32 },
  goneText: { color: AppColors.textSecondary, fontSize: 15, textAlign: 'center' },
  content: { gap: 24, paddingBottom: 80, paddingHorizontal: 20, paddingTop: 8 },

  identity: { alignItems: 'center', gap: 10 },
  name: { color: AppColors.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.6, textAlign: 'center' },
  metaLine: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  meta: { color: AppColors.textSecondary, fontSize: 14 },
  pill: { borderRadius: 999, fontSize: 11, fontWeight: '700', overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 3 },
  pillLive: { backgroundColor: AppColors.positiveSoft, color: AppColors.positive },
  pillMissed: { backgroundColor: AppColors.warningSoft, color: AppColors.warning },

  price: { alignItems: 'center', gap: 4 },
  priceRow: { alignItems: 'baseline', flexDirection: 'row', gap: 4 },
  priceValue: { color: AppColors.text, fontSize: 44, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -1.4 },
  priceUnit: { color: AppColors.textTertiary, fontSize: 18, fontWeight: '600' },
  priceSub: { color: AppColors.textTertiary, fontSize: 13, textAlign: 'center' },

  next: {
    alignItems: 'center',
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  nextMissed: { backgroundColor: AppColors.warningSoft, borderColor: 'transparent' },
  nextLabel: { color: AppColors.textSecondary, flex: 1, fontSize: 14, fontWeight: '600' },
  nextValue: { color: AppColors.text, fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '600' },

  stats: { flexDirection: 'row', gap: 10 },
  stat: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: 6,
    minWidth: 0,
    padding: 14,
  },
  statLabel: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '600' },
  statValue: { color: AppColors.text, fontSize: 17, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -0.3 },

  section: { gap: 12 },
  sectionHeader: { alignItems: 'baseline', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  sectionTitle: { color: AppColors.text, fontSize: 21, fontWeight: '700', letterSpacing: -0.4 },
  sectionSubtitle: { color: AppColors.textTertiary, fontSize: 13 },
  card: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  history: { gap: 8, paddingHorizontal: 18, paddingVertical: 18 },
  bars: { alignItems: 'flex-end', flexDirection: 'row', gap: 6, height: 72 },
  barSlot: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  bar: { borderRadius: 4, width: '100%' },
  barLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  barLabel: { color: AppColors.textTertiary, fontSize: 11 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 58, paddingHorizontal: 16, paddingVertical: 11 },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  rowCopy: { flex: 1, gap: 3, minWidth: 0 },
  rowTitle: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  rowSubtitle: { color: AppColors.textTertiary, fontSize: 13 },
  rowAmount: { color: AppColors.text, fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '600' },

  cancel: { alignItems: 'center', backgroundColor: AppColors.surfaceElevated, borderRadius: 999, paddingVertical: 14 },
  cancelText: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
});
