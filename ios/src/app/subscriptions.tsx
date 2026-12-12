import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { confirmCancelled, Monogram } from '@/components/subscription-parts';
import { AppColors } from '@/constants/theme';
import { EyeButton } from '@/components/eye-button';
import { formatMoney, today } from '@/lib/format';
import type { Subscription } from '@/lib/ledger-db';
import { useMoney } from '@/lib/privacy';
import {
  cadence,
  cadenceLabel,
  chargeValue,
  dayLabel,
  daysBetween,
  dueLabel,
  isEstimate,
  money,
  seriesColor,
} from '@/lib/subscriptions';
import { useDabloons } from '@/state/dabloons';

/** How far ahead Upcoming looks. */
const UPCOMING_DAYS = 30;

/**
 * Subscriptions: the active ones (periodic rules tagged `subscription:` in the
 * ledger). What they cost a month, each one's share, what charges in the next
 * 30 days, and all of them; a missed charge comes first, with a way to tell
 * the agent it was cancelled.
 */
export default function SubscriptionsScreen() {
  const { subscriptions } = useDabloons();
  const cash = useMoney();
  const now = today();
  const monthly = subscriptions.reduce((sum, s) => sum + (s.monthlyValue ?? 0), 0);
  const missed = subscriptions.filter((s) => s.status === 'missed');
  const upcoming = subscriptions
    .filter((s) => s.status !== 'missed' && s.nextDue && daysBetween(now, s.nextDue) <= UPCOMING_DAYS)
    .sort((a, b) => a.nextDue!.localeCompare(b.nextDue!));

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
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.hero}>
            <Text style={styles.eyebrow}>SUBSCRIPTIONS</Text>
            <View style={styles.heroRow}>
              <Text adjustsFontSizeToFit numberOfLines={1} style={styles.heroValue}>
                {cash.money(monthly)}
              </Text>
              <Text style={styles.heroUnit}>/mo</Text>
            </View>
            <Text style={styles.heroSub}>
              {cash.hidden ? '' : `${formatMoney(monthly * 12, undefined, 0)} a year · `}
              {subscriptions.length} active
            </Text>
            {subscriptions.length ? <ShareBar subscriptions={subscriptions} total={monthly} /> : null}
          </View>

          {!subscriptions.length ? (
            <View style={styles.empty}>
              <Ionicons color={AppColors.textTertiary} name="repeat" size={28} />
              <Text style={styles.emptyTitle}>No subscriptions yet</Text>
              <Text style={styles.emptyText}>Tell the assistant about one, or it asks when it sees a charge that repeats.</Text>
            </View>
          ) : null}

          {missed.map((subscription) => (
            <MissedCard key={subscription.id} subscription={subscription} today={now} />
          ))}

          {upcoming.length ? (
            <Section title="Upcoming" subtitle="Next 30 days">
              <View style={styles.card}>
                {upcoming.map((subscription, index) => (
                  <UpcomingRow first={index === 0} key={subscription.id} subscription={subscription} today={now} />
                ))}
              </View>
            </Section>
          ) : null}

          {subscriptions.length ? (
            <Section title="All" subtitle="Per month">
              <View style={styles.card}>
                {subscriptions.map((subscription, index) => (
                  <SubscriptionRow color={seriesColor(index)} first={index === 0} key={subscription.id} subscription={subscription} />
                ))}
              </View>
            </Section>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

/** Each subscription's share of the monthly total, in its colour. */
function ShareBar({ subscriptions, total }: { subscriptions: Subscription[]; total: number }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.share}>
      {subscriptions.map((subscription, index) => (
        <View
          key={subscription.id}
          style={[styles.shareSegment, { backgroundColor: seriesColor(index), flex: Math.max((subscription.monthlyValue ?? 0) / Math.max(total, 0.01), 0.012) }]}
        />
      ))}
    </View>
  );
}

function UpcomingRow({ subscription, today: now, first }: { subscription: Subscription; today: string; first: boolean }) {
  const date = subscription.nextDue!;
  const [weekday, day] = dayLabel(date).split(' ');
  const { hidden } = useMoney();
  return (
    <Pressable
      accessibilityLabel={`${subscription.name}, ${dueLabel(date, now)}, ${money(chargeValue(subscription), isEstimate(subscription), hidden)}`}
      accessibilityRole="button"
      onPress={() => open(subscription)}
      style={({ pressed }) => [styles.row, !first && styles.divider, pressed && styles.rowPressed]}>
      <View style={styles.dateTile}>
        <Text style={styles.dateWeekday}>{weekday!.toUpperCase()}</Text>
        <Text style={styles.dateDay}>{day}</Text>
      </View>
      <View style={styles.rowCopy}>
        <Text numberOfLines={1} style={styles.rowTitle}>
          {subscription.name}
        </Text>
        <Text style={[styles.rowSubtitle, daysBetween(now, date) <= 1 && styles.soon]}>{dueLabel(date, now)}</Text>
      </View>
      <Text style={styles.rowAmount}>{money(chargeValue(subscription), isEstimate(subscription), hidden)}</Text>
    </Pressable>
  );
}

function SubscriptionRow({ subscription, color, first }: { subscription: Subscription; color: string; first: boolean }) {
  const yearly = cadence(subscription) === 'yearly';
  const estimate = isEstimate(subscription);
  const { hidden } = useMoney();
  return (
    <Pressable
      accessibilityHint="Shows its charges"
      accessibilityLabel={`${subscription.name}, ${cadenceLabel(subscription)}, ${money(subscription.monthlyValue, estimate, hidden)} a month`}
      accessibilityRole="button"
      onPress={() => open(subscription)}
      style={({ pressed }) => [styles.row, !first && styles.divider, pressed && styles.rowPressed]}>
      <Monogram color={color} name={subscription.name} />
      <View style={styles.rowCopy}>
        <View style={styles.titleLine}>
          <Text numberOfLines={1} style={styles.rowTitle}>
            {subscription.name}
          </Text>
          {subscription.status === 'missed' ? <Text style={styles.missedPill}>Missed</Text> : null}
        </View>
        <Text style={styles.rowSubtitle}>
          {cadenceLabel(subscription)}
          {yearly ? ` · ${money(chargeValue(subscription), estimate, hidden)}` : ''}
        </Text>
      </View>
      <Text style={styles.rowAmount}>{money(subscription.monthlyValue, estimate, hidden)}</Text>
      <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={15} />
    </Pressable>
  );
}

/** A charge more than a week late: probably cancelled, or the card changed. */
function MissedCard({ subscription, today: now }: { subscription: Subscription; today: string }) {
  return (
    <View style={styles.missed}>
      <View style={styles.missedHead}>
        <Ionicons color={AppColors.warning} name="alert-circle" size={18} />
        <Text style={styles.missedTitle}>{subscription.name} has not charged</Text>
      </View>
      <Text style={styles.missedText}>
        Expected {dayLabel(subscription.nextDue!)}, {dueLabel(subscription.nextDue!, now)}. Cancelled, or billed to another card?
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => confirmCancelled(subscription)}
        style={({ pressed }) => [styles.missedAction, pressed && styles.pressed]}>
        <Text style={styles.missedActionText}>I cancelled it</Text>
      </Pressable>
    </View>
  );
}

function open(subscription: Subscription) {
  void Haptics.selectionAsync();
  router.push({ pathname: '/subscription', params: { id: subscription.id } });
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {title}
        </Text>
        {subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}
      </View>
      {children}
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
  content: { gap: 28, paddingBottom: 80, paddingHorizontal: 20, paddingTop: 14 },

  hero: { gap: 0 },
  eyebrow: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  heroRow: { alignItems: 'baseline', flexDirection: 'row', gap: 4, marginTop: 6 },
  heroValue: { color: AppColors.text, flexShrink: 1, fontSize: 46, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -1.6 },
  heroUnit: { color: AppColors.textTertiary, fontSize: 20, fontWeight: '600' },
  heroSub: { color: AppColors.textSecondary, fontSize: 14, marginTop: 4 },
  share: { borderRadius: 4, flexDirection: 'row', gap: 2, height: 8, marginTop: 20, overflow: 'hidden' },
  shareSegment: { borderRadius: 2, height: '100%' },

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
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 12 },
  rowPressed: { backgroundColor: AppColors.surfaceElevated },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  rowCopy: { flex: 1, gap: 3, minWidth: 0 },
  titleLine: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  rowTitle: { color: AppColors.text, flexShrink: 1, fontSize: 15, fontWeight: '600' },
  rowSubtitle: { color: AppColors.textTertiary, fontSize: 13 },
  soon: { color: AppColors.warning },
  rowAmount: { color: AppColors.text, fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '600' },

  dateTile: { alignItems: 'center', backgroundColor: AppColors.surfaceElevated, borderRadius: 12, height: 44, justifyContent: 'center', width: 42 },
  dateWeekday: { color: AppColors.textTertiary, fontSize: 9, fontWeight: '700', letterSpacing: 0.6 },
  dateDay: { color: AppColors.text, fontSize: 17, fontVariant: ['tabular-nums'], fontWeight: '700', marginTop: -1 },

  missedPill: {
    backgroundColor: AppColors.warningSoft,
    borderRadius: 999,
    color: AppColors.warning,
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  missed: { backgroundColor: AppColors.warningSoft, borderRadius: 20, gap: 6, padding: 16 },
  missedHead: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  missedTitle: { color: AppColors.warning, flex: 1, fontSize: 15, fontWeight: '700' },
  missedText: { color: AppColors.textSecondary, fontSize: 13, lineHeight: 18 },
  missedAction: { alignSelf: 'flex-start', backgroundColor: AppColors.surfaceElevated, borderRadius: 999, marginTop: 6, paddingHorizontal: 14, paddingVertical: 8 },
  missedActionText: { color: AppColors.text, fontSize: 13, fontWeight: '600' },

  empty: { alignItems: 'center', gap: 8, paddingHorizontal: 24, paddingVertical: 40 },
  emptyTitle: { color: AppColors.text, fontSize: 17, fontWeight: '700' },
  emptyText: { color: AppColors.textTertiary, fontSize: 14, lineHeight: 20, textAlign: 'center' },
});
