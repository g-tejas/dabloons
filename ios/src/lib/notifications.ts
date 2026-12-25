import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Linking, Platform } from 'react-native';

import { withBackgroundTime } from '../../modules/background-time';

import { dabloonsApi } from '@/lib/api';
import { setPushRegistration } from '@/lib/protocol';
import type { Transaction } from '@/lib/types';
import { simulatorArgument } from '../../modules/widget-preview';

const ALERTS_URL = 'dabloons://alerts';
const QUEUE_URL = 'dabloons://queue';

/** A key the server put in the push (at the payload's top level), or a local notification's data. */
function pushField(request: Notifications.NotificationRequest, key: string): unknown {
  const { content, trigger } = request;
  const payload = trigger && 'payload' in trigger ? (trigger.payload as Record<string, unknown> | null) : null;
  return content.data?.[key] ?? payload?.[key];
}

const notificationUrl = (request: Notifications.NotificationRequest) => pushField(request, 'url');

/**
 * A review push (category "review", with the transaction's id and revision)
 * has two buttons, the review tab's own actions: Approve, and Comment… (a
 * reply box; the agent fixes the transaction, whose new version comes as a new
 * push). Both run in the background without opening the app.
 */
void Notifications.setNotificationCategoryAsync('review', [
  { identifier: 'approve', buttonTitle: 'Approve', options: { opensAppToForeground: false } },
  {
    identifier: 'comment',
    buttonTitle: 'Comment…',
    textInput: { submitButtonTitle: 'Send', placeholder: 'What should change?' },
    options: { opensAppToForeground: false },
  },
]).catch((error) => console.warn('Notification buttons failed', error));

const acted = new Set<string>();

async function actOnReview(response: Notifications.NotificationResponse) {
  const { actionIdentifier: action, notification } = response;
  const { request } = notification;
  const once = `${request.identifier}:${action}`;
  if (acted.has(once)) return;
  acted.add(once);
  const id = pushField(request, 'id');
  const revision = pushField(request, 'revision');
  if (typeof id !== 'string' || typeof revision !== 'string') return;
  const comment = response.userText?.trim();
  if (action === 'comment' && !comment) return;
  // The app runs in the background here: without asking iOS for time it may be
  // suspended mid-request (the server gets it, the app never hears back).
  await withBackgroundTime(`review ${action}`, async () => {
    try {
      if (action === 'approve') await dabloonsApi.confirmTransaction(id, revision);
      else await dabloonsApi.commentOnTransaction(id, revision, comment!);
      await Notifications.dismissNotificationAsync(request.identifier);
      if (action === 'approve') await Notifications.setBadgeCountAsync(Math.max(0, (await Notifications.getBadgeCountAsync()) - 1));
    } catch (error) {
      // Never silently: say so, and a tap opens the review.
      const why = error instanceof Error ? error.message : String(error);
      await Notifications.scheduleNotificationAsync({
        content: {
          title: action === 'approve' ? "Couldn't approve" : "Couldn't send the comment",
          body: `${request.content.title ?? 'The transaction'}: ${why}. Open the app to review it.`,
          data: { url: QUEUE_URL },
        },
        trigger: null,
      });
    }
  });
}

function isReviewAction(response: Notifications.NotificationResponse | null): response is Notifications.NotificationResponse {
  return response?.actionIdentifier === 'approve' || response?.actionIdentifier === 'comment';
}

// At module scope, so a button tapped while the app is not running (iOS starts it
// in the background) is handled as soon as the bundle loads, before any screen.
Notifications.addNotificationResponseReceivedListener((response) => {
  if (isReviewAction(response)) void actOnReview(response);
});
const launchedBy = Notifications.getLastNotificationResponse();
if (isReviewAction(launchedBy)) void actOnReview(launchedBy);

/** Remove review pushes for transactions no longer pending as pushed (approved, edited, gone). */
export async function dismissSettledNotifications(pending: Transaction[]) {
  const waiting = new Set(pending.map((transaction) => transaction.revision));
  for (const notification of await Notifications.getPresentedNotificationsAsync()) {
    const revision = pushField(notification.request, 'revision');
    if (typeof revision === 'string' && !waiting.has(revision)) {
      await Notifications.dismissNotificationAsync(notification.request.identifier);
    }
  }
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
  // The server sends to the production bundle's APNs topic, not the separate Dev app.
  if (Platform.OS !== 'ios' || Application.applicationId === 'com.gtejas.dabloons.dev' || simulatorArgument('DabloonsOpen')) return;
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
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
  const url = notificationUrl(response.notification.request);
  if (url === QUEUE_URL) {
    router.push('/(tabs)/(review)/queue');
  } else if (url === ALERTS_URL) {
    router.navigate('/(tabs)/(home)');
  } else if (typeof url === 'string') {
    const chat = /^dabloons:\/\/chat\/([1-9]\d*)$/.exec(url);
    if (chat) {
      Notifications.clearLastNotificationResponse();
      router.navigate({ pathname: '/(tabs)/(assistant)', params: { chatId: chat[1] } });
    } else void Linking.openURL(url);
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
