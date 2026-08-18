/**
 * authStorage.ts
 *
 * Hybrid storage adapter for auth sessions.
 *
 * Storage strategy by platform:
 *   Android  → AsyncStorage PRIMARY  (hardware keystore TEE init failures on
 *              cold boot make SecureStore unreliable as a first attempt;
 *              AsyncStorage is pure JS and never throws on first access)
 *   iOS      → SecureStore PRIMARY   (Secure Enclave is stable from first boot)
 *   Web      → AsyncStorage only     (SecureStore is unavailable on web)
 *
 * Fallback chain on failure:
 *   Primary fails → AsyncStorage → in-memory Map (session-scoped, last resort)
 *
 * All public functions are identical to callers regardless of which tier is active.
 */

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DisplayTheme } from '@/constants/colors';

const SESSION_KEY          = 'tangiko_auth_session_v1';
const DISPLAY_THEME_KEY    = 'tangiko_display_theme_v1';
const RINGTONE_ENABLED_KEY = 'tangiko_ringtone_sound_v1';

// ─── Types ────────────────────────────────────────────────────────────────────

export const USER_ROLES = [
  'deaf_user',
  'doctor_nurse',
  'interpreter',
  'family_member',
  'hearing_user',
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export interface SessionUser {
  id: string;
  phone: string;
  role: UserRole;
  approvalStatus: 'approved' | 'pending_approval' | null;
  gender?: 'male' | 'female';
  lga?: string;
  state?: string;
  fullName?: string;
  pronouns?: string;
  emergencyContact?: string;
  dialectTags?: string[];
  isAdmin?: boolean;
  avatarUrl?: string | null;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

// ─── In-memory fallback cache ─────────────────────────────────────────────────
// Last resort when both native stores are unavailable.
// Values survive the JS session but NOT a full process restart.
const memoryCache = new Map<string, string>();

// ─── Platform flags ───────────────────────────────────────────────────────────
// Android: skip SecureStore as primary to avoid hardware TEE exceptions on
// cold boot. iOS and other native platforms use SecureStore first.
const IS_WEB     = Platform.OS === 'web';
const IS_ANDROID = Platform.OS === 'android';

// SecureStore is safe as primary only on iOS (Secure Enclave, stable from boot).
const USE_SECURE_STORE_PRIMARY = !IS_WEB && !IS_ANDROID;

// ─── AsyncStorage helper ──────────────────────────────────────────────────────

async function asyncSet(key: string, value: string): Promise<boolean> {
  try {
    await AsyncStorage.setItem(key, value);
    memoryCache.set(key, value);
    return true;
  } catch (e) {
    console.warn('[authStorage] AsyncStorage.set failed:', e);
    return false;
  }
}

async function asyncGet(key: string): Promise<string | null | undefined> {
  // Returns: string = found, null = not found, undefined = error
  try {
    const val = await AsyncStorage.getItem(key);
    if (val !== null) memoryCache.set(key, val);
    return val;
  } catch (e) {
    console.warn('[authStorage] AsyncStorage.get failed:', e);
    return undefined; // signals error (distinct from null = key-not-found)
  }
}

async function asyncDelete(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
  } catch (e) {
    console.warn('[authStorage] AsyncStorage.delete failed (cache already cleared):', e);
  }
}

// ─── SecureStore helper ───────────────────────────────────────────────────────

async function secureSet(key: string, value: string): Promise<boolean> {
  try {
    await SecureStore.setItemAsync(key, value);
    memoryCache.set(key, value);
    return true;
  } catch (e) {
    console.warn('[authStorage] SecureStore.set failed:', e);
    return false;
  }
}

async function secureGet(key: string): Promise<string | null | undefined> {
  try {
    const val = await SecureStore.getItemAsync(key);
    if (val !== null && val !== undefined) memoryCache.set(key, val);
    return val ?? null;
  } catch (e) {
    console.warn('[authStorage] SecureStore.get failed:', e);
    return undefined;
  }
}

async function secureDelete(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch (e) {
    console.warn('[authStorage] SecureStore.delete failed (cache already cleared):', e);
  }
}

// ─── Unified adapter ──────────────────────────────────────────────────────────

async function adapterSet(key: string, value: string): Promise<void> {
  if (USE_SECURE_STORE_PRIMARY) {
    // iOS path: SecureStore → AsyncStorage → memory
    if (await secureSet(key, value)) return;
    if (await asyncSet(key, value)) return;
  } else {
    // Android / web path: AsyncStorage first → memory
    if (await asyncSet(key, value)) return;
    // On Android, SecureStore is a secondary upgrade (best-effort)
    if (!IS_WEB) {
      await secureSet(key, value).catch(() => {});
    }
  }

  // Last resort: in-memory only (session-scoped, non-persistent)
  console.warn('[authStorage] All persistent stores failed — using memory cache only');
  memoryCache.set(key, value);
}

async function adapterGet(key: string): Promise<string | null> {
  if (USE_SECURE_STORE_PRIMARY) {
    // iOS path
    const sv = await secureGet(key);
    if (sv !== undefined) return sv; // null = not found, string = found
    // SecureStore threw → fall through
    const av = await asyncGet(key);
    if (av !== undefined) return av;
  } else {
    // Android / web path: AsyncStorage is primary
    const av = await asyncGet(key);
    if (av !== undefined) return av;
    // AsyncStorage threw (pathological) → try SecureStore on Android
    if (!IS_WEB) {
      const sv = await secureGet(key);
      if (sv !== undefined) return sv;
    }
  }

  // Memory cache as absolute fallback
  return memoryCache.get(key) ?? null;
}

async function adapterDelete(key: string): Promise<void> {
  memoryCache.delete(key); // always clear cache first

  if (USE_SECURE_STORE_PRIMARY) {
    await secureDelete(key);
    await asyncDelete(key);
  } else {
    await asyncDelete(key);
    if (!IS_WEB) await secureDelete(key);
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function saveAuthSession(session: AuthSession): Promise<void> {
  await adapterSet(SESSION_KEY, JSON.stringify(session));
}

export async function getAuthSession(): Promise<AuthSession | null> {
  try {
    const raw = await adapterGet(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthSession;
  } catch (e) {
    console.warn('[authStorage] getAuthSession parse error — treating as signed-out:', e);
    return null;
  }
}

export async function clearAuthSession(): Promise<void> {
  try {
    await adapterDelete(SESSION_KEY);
  } catch {
    // Already cleared or never set — safe to ignore
  }
}

// ─── Ringtone sound preference ───────────────────────────────────────────────

/**
 * Returns true (default) when the in-app ringtone is enabled.
 * Callers should silence audio output when this returns false.
 */
export async function getRingtoneSoundEnabled(): Promise<boolean> {
  try {
    const raw = await adapterGet(RINGTONE_ENABLED_KEY);
    // Any stored value of 'false' → disabled; everything else (incl. null) → enabled
    return raw !== 'false';
  } catch {
    return true; // default: ringtone on
  }
}

export async function setRingtoneSoundEnabled(enabled: boolean): Promise<void> {
  try {
    await adapterSet(RINGTONE_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Non-critical — silently ignore
  }
}

// ─── Display theme preference ─────────────────────────────────────────────────

export async function saveDisplayTheme(theme: DisplayTheme): Promise<void> {
  try {
    await adapterSet(DISPLAY_THEME_KEY, theme);
  } catch {
    // Non-critical — silently ignore
  }
}

export async function getDisplayTheme(): Promise<DisplayTheme> {
  try {
    const raw = await adapterGet(DISPLAY_THEME_KEY);
    if (raw === 'dark' || raw === 'light' || raw === 'system' || raw === 'deafblind') {
      return raw;
    }
  } catch {
    // Fall through to default
  }
  return 'system'; // default: follow the device's appearance setting
}
