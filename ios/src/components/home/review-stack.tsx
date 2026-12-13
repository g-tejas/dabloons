import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { AppColors, Numerals } from '@/constants/theme';
import type { Transaction } from '@/lib/types';

import { card, PressCard } from './ui';

/**
 * What the agent has added that waits for the user: a small deck of cards (the
 * swipe queue it opens), the count on top and whose they are. Nothing when
 * the queue is empty.
 */
export function ReviewStack({ pending }: { pending: Transaction[] }) {
  if (!pending.length) return null;
  const newest = [...pending].sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq);
  const names = [...new Set(newest.map((t) => t.payee || t.memo || 'Untitled'))];
  const shown = names.slice(0, 2).join(', ');
  const rest = names.length - 2;
  const who = rest > 0 ? `${shown} and ${rest} more` : shown;
  const count = pending.length;
  return (
    <PressCard
      accessibilityHint="Opens the review queue"
      accessibilityLabel={`${count} ${count === 1 ? 'transaction' : 'transactions'} to review: ${who}`}
      onPress={() => router.push('/(tabs)/(review)/queue')}
      style={styles.stack}
      testID="home-review">
      {count > 2 ? <View style={[styles.ghost, styles.ghostBack]} /> : null}
      {count > 1 ? <View style={[styles.ghost, styles.ghostMiddle]} /> : null}
      <View style={styles.card}>
        <View style={styles.count}>
          <Text adjustsFontSizeToFit numberOfLines={1} style={styles.countText}>
            {count}
          </Text>
        </View>
        <View style={styles.copy}>
          <Text style={styles.title}>To review</Text>
          <Text numberOfLines={1} style={styles.who}>
            {who}
          </Text>
        </View>
        <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={17} />
      </View>
    </PressCard>
  );
}

const styles = StyleSheet.create({
  stack: { paddingBottom: 12 },
  card: { ...card, alignItems: 'center', flexDirection: 'row', gap: 14, paddingHorizontal: 16, paddingVertical: 14 },
  ghost: { ...card, bottom: 0, height: 40, position: 'absolute' },
  ghostMiddle: { backgroundColor: '#171614', bottom: 6, left: 10, right: 10 },
  ghostBack: { backgroundColor: '#131210', left: 22, right: 22 },
  count: {
    alignItems: 'center',
    backgroundColor: AppColors.warningSoft,
    borderCurve: 'continuous',
    borderRadius: 13,
    height: 44,
    justifyContent: 'center',
    paddingHorizontal: 4,
    width: 44,
  },
  countText: { color: AppColors.warning, fontSize: 19, ...Numerals, fontWeight: '700' },
  copy: { flex: 1, gap: 2, minWidth: 0 },
  title: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
  who: { color: AppColors.textSecondary, fontSize: 14 },
});
