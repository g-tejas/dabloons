import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { tabBarController } from '@/components/compact-tab-controller';
import { EyeButton } from '@/components/eye-button';
import { HomeTiles } from '@/components/explore/home-tiles';
import { Biggest } from '@/components/home/biggest';
import { ComingUp } from '@/components/home/coming-up';
import { MonthHero } from '@/components/home/month-hero';
import { ReviewStack } from '@/components/home/review-stack';
import { Section } from '@/components/home/ui';
import { WealthCard } from '@/components/home/wealth-card';
import { AppColors } from '@/constants/theme';
import { today } from '@/lib/format';
import type { ServerAlert } from '@/lib/protocol';
import { monthPeriod } from '@/lib/spend-tree';
import { useDabloons } from '@/state/dabloons';

import { simulatorArgument } from '../../../../modules/widget-preview';

const PAD = 20;

/**
 * Home, in the order the questions come: how this month is going (against a
 * usual month), what waits for review, where the money went (Explore's tiles
 * for this month), what charges next, the month's biggest expenses, and net worth
 * with the savings rate. Every number comes from the local ledger
 * (`loadHomeStats` and the shared state).
 */
export default function HomeScreen() {
  const { scrollRef, onScroll } = tabBarController.useCollapsingScroll('home');
  const { home, totals, balanceSeries, staged, reconciled, refreshing, online, error, alerts, subscriptions, refresh } = useDabloons();
  const [scrubbing, setScrubbing] = useState(false);
  const [exploring, setExploring] = useState(false);
  const { width } = useWindowDimensions();
  const now = today();
  const period = useMemo(() => monthPeriod(now.slice(0, 7), now), [now]);
  const transactions = useMemo(() => [...staged, ...reconciled], [staged, reconciled]);

  // `-DabloonsScroll <points>` (simulator only): start that far down, for screenshots.
  const loaded = home !== null;
  useEffect(() => {
    const y = Number(simulatorArgument('DabloonsScroll'));
    if (!loaded || !y) return;
    const timer = setTimeout(() => scrollRef.current?.scrollTo({ animated: false, y }), 600);
    return () => clearTimeout(timer);
  }, [loaded, scrollRef]);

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
          scrollEnabled={!scrubbing && !exploring}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}>
          <View style={styles.topBar}>
            <Text style={styles.date}>
              {new Date(`${now}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
            </Text>
            <View style={styles.topActions}>
              <EyeButton />
              <Pressable
                accessibilityLabel="Settings"
                accessibilityRole="button"
                hitSlop={12}
                onPress={() => router.push('/settings')}
                style={({ pressed }) => pressed && styles.pressed}>
                <Ionicons color={AppColors.textTertiary} name="settings-outline" size={21} />
              </Pressable>
            </View>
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
              <Animated.View entering={FadeInDown.duration(450)}>
                <MonthHero onScrubbing={setScrubbing} pace={home.month} />
              </Animated.View>

              {staged.length ? (
                <Animated.View entering={FadeInDown.duration(450).delay(80)}>
                  <ReviewStack pending={staged} />
                </Animated.View>
              ) : null}

              <Animated.View entering={FadeInDown.duration(450).delay(140)}>
                <Section
                  action={{ hint: 'Opens Explore', label: 'Explore', onPress: () => router.push(`/explore?month=${period.key}`) }}
                  title="Where it went">
                  <HomeTiles onInteracting={setExploring} period={period} width={width - PAD * 2} />
                </Section>
              </Animated.View>

              <Animated.View entering={FadeInDown.duration(450).delay(200)}>
                <ComingUp subscriptions={subscriptions} />
              </Animated.View>

              <Animated.View entering={FadeInDown.duration(450).delay(240)}>
                <Biggest month={period.key} transactions={transactions} />
              </Animated.View>

              <Animated.View entering={FadeInDown.duration(450).delay(280)}>
                <Section action={{ hint: 'Opens Accounts', label: 'Accounts', onPress: () => router.navigate('/(tabs)/(accounts)') }} title="Net worth">
                  <WealthCard income={home.income} netWorth={totals.netWorth} series={balanceSeries['net-worth']} spent={home.spent} />
                </Section>
              </Animated.View>
            </>
          )}
        </Animated.ScrollView>
      </SafeAreaView>
    </View>
  );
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
  content: { gap: 34, paddingBottom: 150, paddingHorizontal: PAD, paddingTop: 6 },
  topBar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: -16 },
  date: { color: AppColors.textTertiary, fontSize: 13, fontWeight: '600' },
  topActions: { alignItems: 'center', flexDirection: 'row', gap: 20 },
  offlineBanner: { alignItems: 'center', backgroundColor: AppColors.dangerSoft, borderCurve: 'continuous', borderRadius: 16, flexDirection: 'row', gap: 10, marginBottom: -14, padding: 13 },
  offlineText: { color: AppColors.danger, flex: 1, fontSize: 13, fontWeight: '600' },
  alertBanner: { alignItems: 'flex-start', backgroundColor: AppColors.warningSoft, borderCurve: 'continuous', borderRadius: 16, flexDirection: 'row', gap: 10, marginBottom: -14, padding: 13 },
  alertCopy: { flex: 1, gap: 3 },
  alertTitle: { color: AppColors.warning, fontSize: 14, fontWeight: '700' },
  alertText: { color: AppColors.textSecondary, fontSize: 13 },
  loading: { alignItems: 'center', paddingVertical: 120 },
  pressed: { opacity: 0.5 },
});
