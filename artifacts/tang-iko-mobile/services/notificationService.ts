/**
 * notificationService.ts
 *
 * Manages FCM push notifications for Tang Ikô:
 *   1. Create high-priority incoming-call Android notification channel
 *   2. Request notification permission
 *   3. Obtain the device's native FCM push token
 *   4. Register the token with the backend (via deviceApi)
 *
 * All code is guarded by Platform.OS so web / Replit preview is unaffected.
 * Requires google-services.json in the Expo project root for Android builds.
 */

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { registerDeviceToken } from '@/services/deviceApi';

// ─── Foreground notification handler ─────────────────────────────────────────
// While the app is in the foreground we suppress the system notification
// banner for incoming_call — the NotificationGate in _layout.tsx shows the
// native /incoming-call screen instead.
// For any other notification type show the default system alert.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const type = notification.request.content.data?.type as string | undefined;
    const isCall = type === 'incoming_call' || type === 'call_cancelled';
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

/**
 * Create (or re-assert) the high-priority incoming-call channel.
 * Must be called before the first notification arrives.
 * Safe to call multiple times — Android is idempotent on existing channels.
 */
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

export type PermissionResult = 'granted' | 'denied' | 'unsupported';

/**
 * Request notification permission.
 * Returns 'unsupported' on web so callers can skip gracefully.
 */
export async function requestNotificationPermissions(): Promise<PermissionResult> {
  if (Platform.OS === 'web') return 'unsupported';

  // expo-notifications v57 PermissionResponse type loses the `granted` field
  // through its re-export chain from `'expo'`. Cast to recover the runtime shape.
  type PR = { granted: boolean };

  const existing = (await Notifications.getPermissionsAsync()) as unknown as PR;
  if (existing.granted) return 'granted';

  const requested = (await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  })) as unknown as PR;

  return requested.granted ? 'granted' : 'denied';
}

// ─── Token registration ───────────────────────────────────────────────────────

/**
 * Obtain the device's native FCM push token and register it with the backend.
 * Returns the token string so the caller can store it for deregistration.
 *
 * Must only be called after:
 *   - Notification permission is granted
 *   - The user session is active (authedFetch needs a valid JWT)
 *
 * On Android: requires google-services.json at the Expo project root.
 */
export async function registerPushToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  try {
    // getDevicePushTokenAsync returns the raw FCM (Android) / APNs (iOS) token.
    // This is what the backend sends to directly via Firebase Admin SDK.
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
