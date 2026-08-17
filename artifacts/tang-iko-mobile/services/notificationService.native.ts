/**
 * notificationService.native.ts  (Android / iOS)
 *
 * Metro selects this file at bundle time for native platforms.
 * The companion .web.ts is selected for the Replit / Expo Web preview.
 */

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { registerDeviceToken } from '@/services/deviceApi';

export type PermissionResult = 'granted' | 'denied' | 'unsupported';

// ─── Foreground notification handler ─────────────────────────────────────────
// Suppress system banner for incoming_call / call_cancelled — the
// NotificationGate in _layout.tsx navigates to the incoming-call screen.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const type = notification.request.content.data?.type as string | undefined;
    const isCall = type === 'incoming_call'      || type === 'call_cancelled' ||
                   type === 'emergency_request'  || type === 'emergency_matched' ||
                   type === 'emergency_taken'    || type === 'emergency_cancelled';
    return {
      shouldShowAlert:  !isCall,
      shouldPlaySound:  !isCall,
      shouldSetBadge:   false,
      shouldShowBanner: !isCall,
      shouldShowList:   !isCall,
    };
  },
});

// ─── Android notification channel ─────────────────────────────────────────────

export async function setupNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('incoming_calls', {
    name:             'Incoming Calls',
    importance:       Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 400, 200, 400, 200, 400],
    lightColor:       '#008A44',
    enableVibrate:    true,
    sound:            'default',
    showBadge:        false,
    bypassDnd:        true,
  });
}

// ─── Permission ───────────────────────────────────────────────────────────────

export async function requestNotificationPermissions(): Promise<PermissionResult> {
  type PR = { granted: boolean };

  const existing = (await Notifications.getPermissionsAsync()) as unknown as PR;
  if (existing.granted) return 'granted';

  const requested = (await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  })) as unknown as PR;

  return requested.granted ? 'granted' : 'denied';
}

// ─── Token registration ───────────────────────────────────────────────────────

export async function registerPushToken(): Promise<string | null> {
  try {
    const tokenData = await Notifications.getDevicePushTokenAsync();
    const token     = tokenData.data as string;
    const platform  = Platform.OS === 'ios' ? 'ios' : 'android';
    await registerDeviceToken(token, platform as 'android' | 'ios');
    return token;
  } catch (err) {
    console.warn('[notificationService] registerPushToken failed:', err);
    return null;
  }
}

// ─── Call notification dismissal (FIX-015) ───────────────────────────────────

/**
 * Dismiss any presented system notification whose data.callId matches `callId`.
 * Called when the call reaches a terminal state (cancelled / declined / completed / failed)
 * so stale incoming-call notifications don't linger in the notification shade.
 */
export async function dismissCallNotification(callId: string): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    const matches = presented.filter(
      (n) => (n.request.content.data as Record<string, unknown> | undefined)?.callId === callId
    );
    await Promise.all(matches.map((n) => Notifications.dismissNotificationAsync(n.request.identifier)));
  } catch (e) {
    console.warn('[notificationService] dismissCallNotification error:', e);
  }
}

// ─── Listener helpers (used by NotificationGate in _layout.tsx) ──────────────

export type NotificationSubscription = { remove(): void };

export function addIncomingCallListener(
  handler: (data: Record<string, string>) => void
): NotificationSubscription {
  return Notifications.addNotificationReceivedListener((notification) => {
    const data = notification.request.content.data as Record<string, string> | undefined;
    if (data) handler(data);
  });
}

export function addNotificationResponseListener(
  handler: (data: Record<string, string>) => void
): NotificationSubscription {
  return Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as Record<string, string> | undefined;
    if (data) handler(data);
  });
}
