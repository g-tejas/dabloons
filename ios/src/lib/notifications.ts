import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Linking, Platform } from 'react-native';

import { setPushRegistration } from '@/lib/protocol';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

async function registerForPush() {
  if (Platform.OS !== 'ios') return;
  const current = await Notifications.getPermissionsAsync();
  const status =
    current.status === 'granted'
      ? current.status
      : (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return;

  const { data: token } = await Notifications.getDevicePushTokenAsync();
  // Xcode-installed builds talk to the APNs sandbox; TestFlight/App Store use production.
  const environment =
    (await Application.getIosPushNotificationServiceEnvironmentAsync()) ?? 'development';
  // Sent to the server in the protocol's hello, on every connect.
  setPushRegistration({ token: String(token), environment });
}

function openFromNotification(response: Notifications.NotificationResponse) {
  const { content, trigger } = response.notification.request;
  const payload =
    trigger && 'payload' in trigger ? (trigger.payload as Record<string, unknown> | null) : null;
  const url = content.data?.url ?? payload?.url;
  if (url === 'dabloons://queue') {
    router.push('/(tabs)/(review)/queue');
  } else if (typeof url === 'string') {
    void Linking.openURL(url);
  }
}

/**
 * Gets this device's APNs token for review notifications (the protocol hands it
 * to whichever server is connected) and routes notification taps.
 */
export function usePushNotifications() {
  useEffect(() => {
    registerForPush().catch((error) => console.warn('Push registration failed', error));
  }, []);

  useEffect(() => {
    const launch = Notifications.getLastNotificationResponse();
    if (launch) openFromNotification(launch);
    const subscription =
      Notifications.addNotificationResponseReceivedListener(openFromNotification);
    return () => subscription.remove();
  }, []);
}
