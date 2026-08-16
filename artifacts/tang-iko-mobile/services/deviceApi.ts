/**
 * deviceApi.ts
 *
 * Register / unregister the device's FCM push token with the Tang Ikô backend.
 *
 * Security: tokens are sent only to our own authenticated backend endpoint.
 * They are never logged to the console or exposed in any UI.
 */

import { authedFetch, BASE_URL } from '@/services/apiClient';

/**
 * Register (or refresh) the device's FCM push token.
 * Called after login succeeds and whenever the token rotates.
 */
export async function registerDeviceToken(
  pushToken: string,
  platform: 'android' | 'ios' = 'android'
): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/devices/token`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ pushToken, platform }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `registerDeviceToken failed (HTTP ${res.status})`);
  }
}

/**
 * Remove the device token on explicit logout.
 * Non-fatal: if it fails the token will expire naturally or be cleaned up
 * when FCM reports it as unregistered.
 */
export async function unregisterDeviceToken(pushToken: string): Promise<void> {
  try {
    await authedFetch(`${BASE_URL}/devices/token`, {
      method:  'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ pushToken }),
    });
  } catch (err) {
    console.warn('[deviceApi] unregisterDeviceToken failed (non-fatal):', err);
  }
}
