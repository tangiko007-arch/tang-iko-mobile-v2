/**
 * notificationService.web.ts  (Expo Web / Replit preview)
 *
 * Metro selects this file at bundle time for web targets.
 * All functions are no-ops so the web bundle never imports the native
 * expo-notifications module, which would crash with
 * "requireNativeComponent is not a function".
 */

export type PermissionResult = 'granted' | 'denied' | 'unsupported';
export type NotificationSubscription = { remove(): void };

const noop = async () => {};
const noopSync = () => ({ remove: () => {} } as NotificationSubscription);

export const setupNotificationChannel            = noop;
export const registerPushToken: () => Promise<string | null> = async () => null;

export async function requestNotificationPermissions(): Promise<PermissionResult> {
  return 'unsupported';
}

export function addIncomingCallListener(
  _handler: (data: Record<string, string>) => void
): NotificationSubscription {
  return noopSync();
}

export function addNotificationResponseListener(
  _handler: (data: Record<string, string>) => void
): NotificationSubscription {
  return noopSync();
}

// FIX-015: no-op on web (expo-notifications not available in web bundle)
export const dismissCallNotification: (_callId: string) => Promise<void> = noop;
