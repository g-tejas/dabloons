import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppColors } from '@/constants/theme';
import type { ServerAlert } from '@/lib/protocol';
import { useDabloons } from '@/state/dabloons';

const VISIBLE_MS = 6000;

/**
 * A toast over every screen when the server raises an alert (the ledger stopped
 * building, say). It goes away by itself; the alert stays on Home until the
 * server clears it. Tapping it opens Home.
 */
export function AlertToast() {
  const { alerts } = useDabloons();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState<ServerAlert | null>(null);
  const seen = useRef(new Set<string>());

  useEffect(() => {
    const fresh = alerts.find((alert) => !seen.current.has(alert.id));
    // An alert cleared and raised again counts as new.
    seen.current = new Set(alerts.map((alert) => alert.id));
    if (fresh) setShown(fresh);
    else if (shown && !seen.current.has(shown.id)) setShown(null);
  }, [alerts, shown]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(null), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  if (!shown) return null;
  return (
    <View pointerEvents="box-none" style={[styles.row, { top: insets.top + 8 }]}>
      <Animated.View entering={FadeInUp.duration(240)} exiting={FadeOutUp.duration(180)}>
        <Pressable
          accessibilityHint="Opens Home"
          accessibilityLabel={`${shown.title}. ${shown.message}`}
          accessibilityRole="alert"
          onPress={() => {
            setShown(null);
            router.navigate('/(tabs)/(home)');
          }}
          style={({ pressed }) => [styles.toast, pressed && styles.pressed]}>
          <Ionicons color={AppColors.warning} name="warning-outline" size={19} />
          <View style={styles.copy}>
            <Text numberOfLines={1} style={styles.title}>
              {shown.title}
            </Text>
            <Text numberOfLines={2} style={styles.message}>
              {shown.message}
            </Text>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { left: 16, position: 'absolute', right: 16 },
  toast: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  copy: { flex: 1, gap: 2 },
  title: { color: AppColors.text, fontSize: 14, fontWeight: '700' },
  message: { color: AppColors.textSecondary, fontSize: 13 },
  pressed: { opacity: 0.7 },
});
