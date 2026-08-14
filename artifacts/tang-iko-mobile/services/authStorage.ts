/**
 * authStorage.ts
 *
 * Hybrid storage adapter for auth sessions.
 *
 * Priority:
 *   1. expo-secure-store  — used in standalone / native dev-client builds (iOS & Android)
 *   2. AsyncStorage       — fallback for Expo Go and web, where the SecureStore
 *                           native module is absent or throws at runtime
 *
 * All three public functions keep identical signatures so callers never need to
 * know which backend is active.
 */

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DisplayTheme } from '@/constants/colors';

const SESSION_KEY      = 'tangiko_auth_session_v1';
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

// ─── Internal adapter ────────────────────────────────────────────────────────
//
// SecureStore is never available on web. On Expo Go (and some CI sandboxes) the
// JS module exists but the native bridge is missing, so calls throw
// "ExpoSecureStore.default.setValueWithKeyAsync is not a function".
// We catch that at call-time and transparently retry with AsyncStorage.

const IS_WEB = Platform.OS === 'web';

async function adapterSet(key: string, value: string): Promise<void> {
  if (!IS_WEB) {
    try {
      await SecureStore.setItemAsync(key, value);
      return;
    } catch {
      // Native module unavailable — fall through to AsyncStorage
    }
  }
  await AsyncStorage.setItem(key, value);
}

async function adapterGet(key: string): Promise<string | null> {
  if (!IS_WEB) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      // Fall through
    }
  }
  return AsyncStorage.getItem(key);
}

async function adapterDelete(key: string): Promise<void> {
  if (!IS_WEB) {
    try {
      await SecureStore.deleteItemAsync(key);
      return;
    } catch {
      // Fall through
    }
  }
  await AsyncStorage.removeItem(key);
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
  } catch {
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

/**
 * Persist the user's chosen display theme (dark / light / system / deafblind).
 * Theme preference is not sensitive data; the SecureStore → AsyncStorage adapter
 * is used for consistency with the session storage pattern.
 */
export async function saveDisplayTheme(theme: DisplayTheme): Promise<void> {
  try {
    await adapterSet(DISPLAY_THEME_KEY, theme);
  } catch {
    // Non-critical — silently ignore write failures
  }
}

/**
 * Load the persisted display theme. Returns 'dark' if nothing is stored.
 */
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
