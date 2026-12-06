import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Linking, Platform } from 'react-native';

import { setPushRegistration } from '@/lib/protocol';

const ALERTS_URL = 'dabloons://alerts';

/** The `url` the server put in the push (at the payload's top level). */
function notificationUrl(request: Notifications.NotificationRequest): unknown {
  const { content, trigger } = request;
  const payload = trigger && 'payload' in trigger ? (trigger.payload as Record<string, unknown> | null) : null;
  return content.data?.url ?? payload?.url;
}

Notifications.setNotificationHandler({
  // In the foreground an alert shows as the app's own toast (AlertToast) instead.
  handleNotification: async (notification) => ({
    shouldShowBanner: notificationUrl(notification.request) !== ALERTS_URL,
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
  const url = notificationUrl(response.notification.request);
  if (url === 'dabloons://queue') {
    router.push('/(tabs)/(review)/queue');
  } else if (url === ALERTS_URL) {
    router.navigate('/(tabs)/(home)');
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
