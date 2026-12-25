import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppColors as C, Numerals } from '@/constants/theme';
import { dabloonsApi, type OpenRouterUsage } from '@/lib/api';
import { useMoney } from '@/lib/privacy';

/** OpenRouter bills in USD, regardless of the ledger's home currency. */
export function OpenRouterSpend() {
  const cash = useMoney();
  const usd = (amount: number) => cash.money(amount, 'USD');
  const [usage, setUsage] = useState<OpenRouterUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(null);
    dabloonsApi.openRouterUsage(controller.signal).then((data) => {
      if (!controller.signal.aborted) setUsage(data);
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load usage');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
  }, []);

  useFocusEffect(useCallback(() => {
    refresh();
    return () => request.current?.abort();
  }, [refresh]));

  const limit = usage?.monthlyLimit;
  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text style={s.label}>Balance · USD</Text>
        {usage && !error ? (
          <Text adjustsFontSizeToFit numberOfLines={1} style={s.balance}>
            {usage.balance != null ? usd(usage.balance) : 'Unavailable'}
          </Text>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh OpenRouter balance and spend" disabled={loading}
          hitSlop={10} onPress={refresh} style={s.refresh}>
          {loading ? <ActivityIndicator size="small" color={C.textSecondary} /> : <Ionicons name="refresh" size={17} color={C.textSecondary} />}
        </Pressable>
      </View>
      {error ? <Text style={s.error}>{error}</Text> : usage ? (
        <>
          <View style={s.row}>
            <Text style={s.label}>Spent this month</Text>
            <Text adjustsFontSizeToFit numberOfLines={1} style={s.value}>
              {usd(usage.month)}{limit != null ? <Text style={s.limit}> / {usd(limit)}</Text> : null}
            </Text>
          </View>
          <View style={[s.row, s.stats]}>
            {([['Today', usage.today], ['This week', usage.week], ['All time', usage.total]] as const).map(([label, value]) => (
              <View key={label} style={s.stat} accessible>
                <Text style={s.caption}>{label}</Text>
                <Text adjustsFontSizeToFit numberOfLines={1} style={s.value}>{usd(value)}</Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.surface, borderRadius: 18, borderCurve: 'continuous', paddingHorizontal: 16, paddingVertical: 13, gap: 9, marginTop: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { color: C.textSecondary, fontSize: 15, flex: 1 },
  balance: { ...Numerals, fontSize: 17, fontWeight: '600', color: C.text, flexShrink: 1 },
  refresh: { alignItems: 'center', justifyContent: 'center', height: 24, width: 24 },
  limit: { color: C.textSecondary },
  stats: { borderTopColor: C.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 11, marginTop: 3 },
  stat: { flex: 1, gap: 4 },
  caption: { color: C.textSecondary, fontSize: 12 },
  value: { ...Numerals, fontSize: 14, fontWeight: '500', color: C.text, flexShrink: 1 },
  error: { color: C.danger, fontSize: 14 },
});
