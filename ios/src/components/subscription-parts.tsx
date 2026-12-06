import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { dabloonsApi } from '@/lib/api';
import type { Subscription } from '@/lib/ledger-db';

/** Pieces both subscription screens use: a subscription's initial in its colour, and ending one. */
export function Monogram({ name, color, size = 38 }: { name: string; color: string; size?: number }) {
  return (
    <View style={[styles.monogram, { backgroundColor: `${color}24`, borderRadius: size / 2, height: size, width: size }]}>
      <Text style={[styles.monogramText, { color, fontSize: size * 0.42 }]}>{name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase() || '•'}</Text>
    </View>
  );
}

/** Ask the agent to end it (it removes the rule); the AI tab shows it working. */
export function confirmCancelled(subscription: Subscription) {
  Alert.alert(`Did you cancel ${subscription.name}?`, 'The assistant removes it from your subscriptions. Its past charges stay.', [
    { style: 'cancel', text: 'Not yet' },
    {
      text: 'Yes, cancelled',
      onPress: () => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        void dabloonsApi
          .sendChatMessage(`I cancelled ${subscription.name}: remove its subscription rule (subscription:${subscription.id}).`)
          .catch((cause: unknown) => Alert.alert('Could not reach the assistant', cause instanceof Error ? cause.message : String(cause)));
        router.navigate('/(tabs)/(assistant)');
      },
    },
  ]);
}


const styles = StyleSheet.create({
  monogram: { alignItems: 'center', justifyContent: 'center' },
  monogramText: { fontWeight: '700' },
});
