import Ionicons from '@expo/vector-icons/Ionicons';
import { Canvas, LinearGradient, Path, Skia, vec } from '@shopify/react-native-skia';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, type LayoutChangeEvent, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountName } from '@/components/account-name';
import { tabBarController } from '@/components/compact-tab-controller';
import { EyeButton } from '@/components/eye-button';
import { SpendingBars } from '@/components/home/spending-bars';
import { HomeTiles } from '@/components/explore/home-tiles';
import { AppColors } from '@/constants/theme';
import { formatMoney, today } from '@/lib/format';
import type { Subscription } from '@/lib/ledger-db';
import { percentChange, useMoney } from '@/lib/privacy';
import { chargeValue, dueLabel, isEstimate, money, seriesColor } from '@/lib/subscriptions';
import type { ServerAlert } from '@/lib/protocol';
import type { LedgerPoint } from '@/lib/ledger';
import { useDabloons } from '@/state/dabloons';
import { homeCurrency } from '@/lib/settings';

/**
 * Home: spending first. The last 30 days against the 30 before, day by day,
 * then where it went, net worth and savings rate, and the biggest expenses.
 * Every number comes from the local ledger (`loadHomeStats`).
 */
export default function HomeScreen() {
  const { scrollRef, onScroll } = tabBarController.useCollapsingScroll('home');
  const { home, totals, balanceSeries, refreshing, online, error, alerts, subscriptions, refresh } = useDabloons();
  const [selected, setSelected] = useState<number | null>(null);
  const [exploring, setExploring] = useState(false);
  const cash = useMoney();

  const netWorth = useMemo(() => {
    const series = balanceSeries['net-worth'];
    const recent = series.slice(-90);
    const monthAgo = series.at(-31)?.value ?? series[0]?.value ?? totals.netWorth;
    return { points: recent, change: totals.netWorth - monthAgo, base: monthAgo };
  }, [balanceSeries, totals.netWorth]);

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
          scrollEnabled={selected === null && !exploring}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}>
          <View style={styles.topBar}>
            <EyeButton style={styles.eye} />
            <Pressable
              accessibilityLabel="Settings"
              accessibilityRole="button"
              hitSlop={12}
              onPress={() => router.push('/settings')}
              style={({ pressed }) => [styles.gear, pressed && styles.pressed]}>
              <Ionicons color={AppColors.textTertiary} name="settings-outline" size={21} />
            </Pressable>
          </View>
          {!online && error ? (
            <View style={styles.offlineBanner}>
              <Ionicons color={AppColors.danger} name="cloud-offline-outline" size={19} />
              <Text numberOfLines={2} style={styles.offlineText}>
                {error}
              </Text>
            </View>
          ) : null}
          {alerts.map((alert) => (
            <AlertBanner alert={alert} key={alert.id} />
          ))}

          {!home ? (
            <View style={styles.loading}>
              <ActivityIndicator color={AppColors.textSecondary} />
            </View>
          ) : (
            <>
              <SpendingHero home={home} onSelect={setSelected} selected={selected} />

              <Section action={{ label: 'Explore', onPress: () => router.push('/explore') }} title="Where it went">
                <View style={styles.card}>
                  <HomeTiles onInteracting={setExploring} />
                </View>
              </Section>

              <View style={styles.pair}>
                <Pressable
                  accessibilityHint="Opens Accounts"
                  accessibilityLabel={`Net worth ${cash.spoken(totals.netWorth)}`}
                  accessibilityRole="button"
                  onPress={() => router.navigate('/(tabs)/(accounts)')}
                  style={({ pressed }) => [styles.card, styles.half, pressed && styles.pressed]}>
                  <Text style={styles.cardLabel}>Net worth</Text>
                  <Text adjustsFontSizeToFit numberOfLines={1} style={styles.cardValue}>
                    {cash.money(totals.netWorth, homeCurrency(), 0)}
                  </Text>
                  <Change good={netWorth.change >= 0} text={`${cash.hidden ? percentChange(netWorth.change, netWorth.base) : signed(netWorth.change)} · 30d`} />
                  <Sparkline points={netWorth.points} />
                </Pressable>
                <SavingsCard income={home.income} spent={home.spent} />
              </View>

              {subscriptions.length ? <SubscriptionsCard subscriptions={subscriptions} /> : null}

              <Section subtitle="Last 30 days" title="Biggest expenses">
                <View style={styles.card}>
                  {home.biggest.length ? (
                    home.biggest.map((row, index) => (
                      <View
                        accessibilityLabel={`${row.title}, ${cash.spoken(row.amount)}`}
                        accessible
                        key={`${row.date}-${row.title}-${index}`}
                        style={[styles.listRow, index > 0 && styles.listDivider]}>
                        <View style={styles.listCopy}>
                          <Text numberOfLines={1} style={styles.listTitle}>
                            {row.title}
                          </Text>
                          <Text numberOfLines={1} style={styles.listSubtitle}>
                            {shortDate(row.date)} · {row.payee ? `${row.payee} · ` : ''}
                            <AccountName account={row.account} color={AppColors.textSecondary} />
                          </Text>
                        </View>
                        <Text style={styles.listAmount}>{cash.money(row.amount)}</Text>
                      </View>
                    ))
                  ) : (
                    <Text style={styles.empty}>No expenses in the last 30 days.</Text>
                  )}
                </View>
              </Section>
            </>
          )}
        </Animated.ScrollView>
      </SafeAreaView>
    </View>
  );
}

function SpendingHero({
  home,
  selected,
  onSelect,
}: {
  home: NonNullable<ReturnType<typeof useDabloons>['home']>;
  selected: number | null;
  onSelect: (index: number | null) => void;
}) {
  const cash = useMoney();
  const day = selected === null ? null : home.days[selected];
  const change = home.total - home.previousTotal;
  const share = home.previousTotal > 0 ? change / home.previousTotal : null;
  return (
    <View style={styles.hero}>
      <Text style={styles.eyebrow}>{day ? longDate(day.date).toUpperCase() : 'SPENT · LAST 30 DAYS'}</Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={styles.heroValue}>
        {cash.money(day ? day.amount : home.total)}
      </Text>
      {day ? (
        <Text style={styles.heroSub}>
          {day.amount > 0 ? `${Math.round((day.amount / Math.max(home.total, 1)) * 100)}% of the 30 days` : 'Nothing spent'}
        </Text>
      ) : (
        <View style={styles.heroChange}>
          <Change
            good={change <= 0}
            text={
              cash.hidden
                ? percentChange(change, home.previousTotal) || '—'
                : `${signed(change)}${share === null ? '' : ` (${Math.abs(Math.round(share * 100))}%)`}`
            }
          />
          <Text style={styles.heroSub}> vs previous 30 days</Text>
        </View>
      )}
      <View style={styles.bars}>
        <SpendingBars average={home.previousTotal / 30} days={home.days} onSelect={onSelect} selected={selected} />
      </View>
      <View style={styles.legendRow}>
        <View style={styles.legendDash}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={styles.legendDashPart} />
          ))}
        </View>
        <Text style={styles.legendText}>
          Daily average, previous 30 days{cash.hidden ? '' : ` (${formatMoney(home.previousTotal / 30, homeCurrency(), 0)})`}
        </Text>
      </View>
    </View>
  );
}

function SavingsCard({ income, spent }: { income: number; spent: number }) {
  const rate = income > 0 ? (income - spent) / income : null;
  return (
    <View
      accessibilityLabel={rate === null ? 'Savings rate unavailable' : `Savings rate ${Math.round(rate * 100)} percent`}
      accessible
      style={[styles.card, styles.half]}>
      <Text style={styles.cardLabel}>Savings rate</Text>
      <Text style={styles.cardValue}>{rate === null ? '—' : `${Math.round(rate * 100)}%`}</Text>
      <Text numberOfLines={2} style={styles.cardCaption}>
        of income kept · last 3 months
      </Text>
      <View style={styles.rateTrack}>
        <View
          style={[
            styles.rateFill,
            {
              backgroundColor: rate !== null && rate < 0 ? AppColors.danger : AppColors.positive,
              width: `${Math.max(0, Math.min(1, Math.abs(rate ?? 0))) * 100}%`,
            },
          ]}
        />
      </View>
    </View>
  );
}

/** What the active subscriptions cost a month, and the next one to charge; opens Subscriptions. */
function SubscriptionsCard({ subscriptions }: { subscriptions: Subscription[] }) {
  const cash = useMoney();
  const now = today();
  const monthly = subscriptions.reduce((sum, s) => sum + (s.monthlyValue ?? 0), 0);
  const missed = subscriptions.filter((s) => s.status === 'missed').length;
  const next = subscriptions
    .filter((s) => s.status !== 'missed' && s.nextDue && s.nextDue >= now)
    .sort((a, b) => a.nextDue!.localeCompare(b.nextDue!))[0];
  const caption = missed
    ? `${missed === 1 ? '1 charge' : `${missed} charges`} missed`
    : next
      ? `Next · ${next.name}${cash.hidden ? '' : ` ${money(chargeValue(next), isEstimate(next))}`} ${dueLabel(next.nextDue!, now).toLowerCase()}`
      : `${subscriptions.length} active`;
  return (
    <Pressable
      accessibilityHint="Opens Subscriptions"
      accessibilityLabel={`Subscriptions, ${cash.spoken(monthly)} a month. ${caption}`}
      accessibilityRole="button"
      onPress={() => router.push('/subscriptions')}
      style={({ pressed }) => [styles.card, styles.subscriptions, pressed && styles.pressed]}>
      <View style={styles.subscriptionsTop}>
        <Text style={styles.cardLabel}>Subscriptions</Text>
        <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={15} />
      </View>
      <View style={styles.subscriptionsValueRow}>
        <Text style={styles.cardValue}>{cash.money(monthly)}</Text>
        <Text style={styles.subscriptionsUnit}>/mo</Text>
      </View>
      <View style={styles.subscriptionsShare}>
        {subscriptions.map((subscription, index) => (
          <View
            key={subscription.id}
            style={{ backgroundColor: seriesColor(index), borderRadius: 2, flex: Math.max((subscription.monthlyValue ?? 0) / Math.max(monthly, 0.01), 0.012) }}
          />
        ))}
      </View>
      <Text numberOfLines={1} style={[styles.cardCaption, missed > 0 && { color: AppColors.warning }]}>
        {caption}
      </Text>
    </Pressable>
  );
}

function Sparkline({ points }: { points: LedgerPoint[] }) {
  const [width, setWidth] = useState(0);
  const height = 34;
  const paths = useMemo(() => {
    if (points.length < 2 || !width) return null;
    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const line = Skia.Path.Make();
    points.forEach((p, i) => {
      const x = (i / (points.length - 1)) * width;
      const y = height - 2 - ((p.value - min) / span) * (height - 4);
      if (i) line.lineTo(x, y);
      else line.moveTo(x, y);
    });
    const area = line.copy();
    area.lineTo(width, height);
    area.lineTo(0, height);
    area.close();
    return { line, area };
  }, [points, width]);
  return (
    <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} style={[styles.spark, { height }]}>
      {paths ? (
        <Canvas style={StyleSheet.absoluteFill}>
          <Path path={paths.area}>
            <LinearGradient colors={['rgba(230,224,214,0.18)', 'rgba(230,224,214,0)']} end={vec(0, height)} start={vec(0, 0)} />
          </Path>
          <Path color={AppColors.accent} path={paths.line} strokeCap="round" strokeJoin="round" strokeWidth={1.75} style="stroke" />
        </Canvas>
      ) : null}
    </View>
  );
}

function Section({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: { label: string; onPress: () => void };
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {title}
        </Text>
        {action ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            onPress={action.onPress}
            style={({ pressed }) => [styles.sectionAction, pressed && styles.pressed]}>
            <Text style={styles.sectionActionText}>{action.label}</Text>
            <Ionicons color={AppColors.textSecondary} name="chevron-forward" size={14} />
          </Pressable>
        ) : subtitle ? (
          <Text style={styles.sectionSubtitle}>{subtitle}</Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function Change({ good, text }: { good: boolean; text: string }) {
  return <Text style={[styles.change, { color: good ? AppColors.positive : AppColors.danger }]}>{text}</Text>;
}

function signed(value: number) {
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatMoney(Math.abs(value), homeCurrency(), 0)}`;
}

function shortDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function longDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', weekday: 'short' });
}

/** A problem on the server, shown while it lasts; tap for the full message. */
function AlertBanner({ alert }: { alert: ServerAlert }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityHint={open ? 'Shows less' : 'Shows the whole message'}
      accessibilityLabel={`${alert.title}. ${alert.message}`}
      accessibilityRole="button"
      onPress={() => setOpen((value) => !value)}
      style={({ pressed }) => [styles.alertBanner, pressed && styles.pressed]}>
      <Ionicons color={AppColors.warning} name="warning-outline" size={19} />
      <View style={styles.alertCopy}>
        <Text style={styles.alertTitle}>{alert.title}</Text>
        <Text numberOfLines={open ? undefined : 3} selectable={open} style={styles.alertText}>
          {alert.message}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  safeArea: { flex: 1 },
  content: { gap: 28, paddingBottom: 150, paddingHorizontal: 20, paddingTop: 10 },
  offlineBanner: { alignItems: 'center', backgroundColor: AppColors.dangerSoft, borderRadius: 15, flexDirection: 'row', gap: 10, marginRight: 34, padding: 13 },
  offlineText: { color: AppColors.danger, flex: 1, fontSize: 13, fontWeight: '600' },
  alertBanner: { alignItems: 'flex-start', backgroundColor: AppColors.warningSoft, borderRadius: 15, flexDirection: 'row', gap: 10, marginRight: 34, padding: 13 },
  alertCopy: { flex: 1, gap: 3 },
  alertTitle: { color: AppColors.warning, fontSize: 14, fontWeight: '700' },
  alertText: { color: AppColors.textSecondary, fontSize: 13 },
  loading: { alignItems: 'center', paddingVertical: 120 },
  pressed: { opacity: 0.6 },
  // Zero height so the hero keeps its place; the gear sits beside its eyebrow.
  topBar: { height: 0, marginBottom: -28, zIndex: 1 },
  gear: { position: 'absolute', right: 0, top: 4 },
  eye: { position: 'absolute', right: 40, top: 4 },

  hero: { paddingTop: 8 },
  eyebrow: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  heroValue: { color: AppColors.text, fontSize: 46, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -1.6, marginTop: 6 },
  heroChange: { alignItems: 'baseline', flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 },
  heroSub: { color: AppColors.textSecondary, fontSize: 14, marginTop: 4 },
  change: { fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '700' },
  bars: { marginTop: 22 },
  legendRow: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 12 },
  legendDash: { flexDirection: 'row', gap: 3 },
  legendDashPart: { backgroundColor: AppColors.warning, height: 1, width: 4 },
  legendText: { color: AppColors.textTertiary, fontSize: 11 },

  section: { gap: 12 },
  sectionHeader: { alignItems: 'baseline', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  sectionTitle: { color: AppColors.text, fontSize: 21, fontWeight: '700', letterSpacing: -0.4 },
  sectionSubtitle: { color: AppColors.textTertiary, fontSize: 13 },
  sectionAction: { alignItems: 'center', flexDirection: 'row', gap: 2 },
  sectionActionText: { color: AppColors.textSecondary, fontSize: 14, fontWeight: '600' },

  card: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
  },
  pair: { flexDirection: 'row', gap: 12 },
  half: { flex: 1, minWidth: 0 },
  cardLabel: { color: AppColors.textSecondary, fontSize: 13, fontWeight: '600' },
  cardValue: { color: AppColors.text, fontSize: 24, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -0.6, marginTop: 8 },
  cardCaption: { color: AppColors.textTertiary, fontSize: 12, lineHeight: 16, marginTop: 4 },
  subscriptions: { gap: 0 },
  subscriptionsTop: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  subscriptionsValueRow: { alignItems: 'baseline', flexDirection: 'row', gap: 3 },
  subscriptionsUnit: { color: AppColors.textTertiary, fontSize: 15, fontWeight: '600' },
  subscriptionsShare: { borderRadius: 3, flexDirection: 'row', gap: 2, height: 6, marginBottom: 6, marginTop: 14, overflow: 'hidden' },
  spark: { marginTop: 12 },
  rateTrack: { backgroundColor: AppColors.surfaceMuted, borderRadius: 4, height: 6, marginTop: 'auto', overflow: 'hidden' },
  rateFill: { borderRadius: 4, height: '100%' },

  listRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 12 },
  listDivider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  listCopy: { flex: 1, gap: 3, minWidth: 0 },
  listTitle: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  listSubtitle: { color: AppColors.textTertiary, fontSize: 12 },
  listAmount: { color: AppColors.text, fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '600' },
  empty: { color: AppColors.textTertiary, fontSize: 14, paddingVertical: 8 },
});
