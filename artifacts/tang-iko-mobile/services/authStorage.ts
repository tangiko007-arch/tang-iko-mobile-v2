/**
 * authStorage.ts
 *
 * Hybrid storage adapter for auth sessions.
 *
 * Fallback chain (tried in order on every operation):
 *   1. expo-secure-store  — hardware-backed keystore (native builds)
 *   2. AsyncStorage       — JS-layer storage (Expo Go, web, SecureStore failures)
 *   3. In-memory Map      — last resort when BOTH native stores fail on cold boot
 *                           (corrupted Android keystore + AsyncStorage not ready)
 *
 * All public functions keep identical signatures so callers never need to know
 * which backend is active.
 */

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DisplayTheme } from '@/constants/colors';

const SESSION_KEY       = 'tangiko_auth_session_v1';
const DISPLAY_THEME_KEY = 'tangiko_display_theme_v1';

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
  fullName?: string;
  pronouns?: string;
  emergencyContact?: string;
  dialectTags?: string[];
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

// ─── In-memory fallback cache ─────────────────────────────────────────────────
// Used as a last resort when both SecureStore and AsyncStorage are unavailable.
// Values survive the JS session but not a full process restart — acceptable
// because this path only activates on pathological cold-boot failures.
const memoryCache = new Map<string, string>();

// ─── Internal adapter ────────────────────────────────────────────────────────
//
// SecureStore is never available on web. On Expo Go (and some CI sandboxes) the
// JS module exists but the native bridge is missing, so calls throw
// "ExpoSecureStore.default.setValueWithKeyAsync is not a function".
//
// On Android standalone builds, the hardware keystore can throw on first cold
// boot due to incomplete TEE initialisation. AsyncStorage can also fail on the
// very first access if the underlying SQLite file is locked.
//
// We catch every level and fall through — app boot NEVER fails due to storage.

const IS_WEB = Platform.OS === 'web';

async function adapterSet(key: string, value: string): Promise<void> {
  // 1 — SecureStore (native only)
  if (!IS_WEB) {
    try {
      await SecureStore.setItemAsync(key, value);
      memoryCache.set(key, value); // keep cache warm on success
      return;
    } catch (e) {
      console.warn('[authStorage] SecureStore.set failed, falling back to AsyncStorage:', e);
    }
  }

  // 2 — AsyncStorage
  try {
    await AsyncStorage.setItem(key, value);
    memoryCache.set(key, value);
    return;
  } catch (e) {
    console.warn('[authStorage] AsyncStorage.set failed, falling back to memory cache:', e);
  }

  // 3 — Memory cache (session-scoped, non-persistent)
  memoryCache.set(key, value);
}

async function adapterGet(key: string): Promise<string | null> {
  // 1 — SecureStore (native only)
  if (!IS_WEB) {
    try {
      const val = await SecureStore.getItemAsync(key);
      if (val !== null) memoryCache.set(key, val); // warm the cache
      return val;
    } catch (e) {
      console.warn('[authStorage] SecureStore.get failed, falling back to AsyncStorage:', e);
    }
  }

  // 2 — AsyncStorage
  try {
    const val = await AsyncStorage.getItem(key);
    if (val !== null) memoryCache.set(key, val);
    return val;
  } catch (e) {
    console.warn('[authStorage] AsyncStorage.get failed, falling back to memory cache:', e);
  }

  // 3 — Memory cache
  return memoryCache.get(key) ?? null;
}

async function adapterDelete(key: string): Promise<void> {
  memoryCache.delete(key); // always clear cache first

  // 1 — SecureStore (native only)
  if (!IS_WEB) {
    try {
      await SecureStore.deleteItemAsync(key);
      return;
    } catch (e) {
      console.warn('[authStorage] SecureStore.delete failed, falling back to AsyncStorage:', e);
    }
  }

  // 2 — AsyncStorage
  try {
    await AsyncStorage.removeItem(key);
  } catch (e) {
    // Memory cache already cleared above — silently swallow
    console.warn('[authStorage] AsyncStorage.delete failed (cache cleared):', e);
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
  return 'dark';
}
