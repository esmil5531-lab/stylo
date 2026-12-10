import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Linking, Platform } from 'react-native';

import { api, siteLink } from '@/api/client';
import { ar } from '@/i18n/ar';

/**
 * «الإشعارات الفورية» on phones (customers: their order's status; drivers: a newly assigned order,
 * even with the app closed). After sign-in the app asks permission once, gets its Expo push token
 * and sends it to `PUT /v1/me/push-token`; sign-out removes it. Needs the EAS project id
 * (`eas init`) and, for builds, the APNs key / FCM credentials in EAS — without them nothing is
 * registered and the app works as before. A tap opens the screen in `data.url`.
 */
let registered: string | null = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? undefined;
}

export async function registerForPush(): Promise<void> {
  try {
    const id = projectId();
    if (!id || !Device.isDevice) return; // simulators have no push; no EAS project yet = off
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('orders', {
        name: ar.push.channel,
        importance: AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#0B1F2E',
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await api.put('/me/push-token', { token, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
    registered = token;
  } catch {
    // No network / no credentials yet: try again at the next sign-in or start-up.
  }
}

/** Before signing out: this phone stops receiving the account's notifications. */
export async function unregisterPush(): Promise<void> {
  const token = registered;
  registered = null;
  if (!token) return;
  await api.delete(`/me/push-token?token=${encodeURIComponent(token)}`).catch(() => undefined);
}

function open(response: Notifications.NotificationResponse | null) {
  const url = response?.notification.request.content.data?.url;
  if (typeof url !== 'string') return;
  // A store's new order: the back office, in the browser (the app has no store panel).
  if (url.startsWith('/admin/')) void Linking.openURL(siteLink(url));
  // Screens inside the app only (never an external address).
  else if (/^\/[a-z]/.test(url)) router.push(url as never);
}

/** Tapping a notification opens its screen — also when the tap started the app. */
export function usePushNavigation(): void {
  useEffect(() => {
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);
}
