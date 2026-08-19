/**
 * apiClient.ts
 *
 * Shared authenticated fetch wrapper for Tang Ikô.
 *
 * All protected API calls go through authedFetch so that:
 *   - The current access token is always injected automatically.
 *   - On 401: ONE refresh attempt is made (concurrent 401s share the same
 *     in-flight refresh request — no duplicate refresh calls).
 *   - On refresh success: new tokens are persisted and the original request
 *     is retried exactly once.
 *   - On refresh failure: the session is cleared and the user is returned to
 *     the login screen.
 *
 * Callers must NOT inject an Authorization header themselves — authedFetch
 * overwrites it with the current session token.
 */

import { Alert } from 'react-native';
import type { AuthSession } from './authStorage';

// ─── Base URLs — single source of truth for all API services ─────────────────

const PRODUCTION_ORIGIN = 'https://mobiles.tangiko.com';

function normalizeHttpOrigin(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export const API_ORIGIN = normalizeHttpOrigin(
  process.env.EXPO_PUBLIC_DOMAIN || PRODUCTION_ORIGIN,
);
export const BASE_URL = `${API_ORIGIN}/api`;
export const WEBSOCKET_ORIGIN = API_ORIGIN.replace(/^http/i, 'ws');

// ─── Session callbacks (wired once by AuthProvider on mount) ─────────────────

type GetSession  = () => AuthSession | null;
type SaveSession = (s: AuthSession) => Promise<void>;
type SignOut     = () => Promise<void>;

let _getSession:  GetSession  | null = null;
let _saveSession: SaveSession | null = null;
let _signOut:     SignOut     | null = null;

/**
 * Wire the API client to the auth context.
 * Called once in AuthProvider's mount effect.
 */
export function configureApiClient(opts: {
  getSession:  GetSession;
  saveSession: SaveSession;
  signOut:     SignOut;
}): void {
  _getSession  = opts.getSession;
  _saveSession = opts.saveSession;
  _signOut     = opts.signOut;
}

// ─── Refresh lock ─────────────────────────────────────────────────────────────
// All concurrent 401s share a single in-flight refresh request so we never
// send multiple simultaneous refresh calls to the server.

let refreshPromise: Promise<void> | null = null;

async function doRefresh(): Promise<void> {
  const session = _getSession?.();
  if (!session?.refreshToken) throw new Error('No refresh token available');

  const res = await fetch(`${BASE_URL}/auth/refresh`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ refreshToken: session.refreshToken }),
  });

  if (!res.ok) throw new Error('Token refresh failed');

  const data = await res.json() as { accessToken: string; refreshToken: string };

  // Preserve all user and profile fields — replace only the tokens
  await _saveSession?.({
    ...session,
    accessToken:  data.accessToken,
    refreshToken: data.refreshToken,
  });
}

// ─── authedFetch ──────────────────────────────────────────────────────────────

/**
 * Authenticated fetch.
 *
 * Reads the current access token from the session ref and injects it as the
 * Authorization header. On 401, attempts a single token refresh (shared across
 * concurrent callers) and retries the request once.
 *
 * The _retried flag is used internally to prevent infinite retry loops.
 */
export async function authedFetch(
  url: string,
  init: RequestInit = {},
  _retried = false,
): Promise<Response> {
  const session = _getSession?.();
  const token   = session?.accessToken;

  // Build headers: copy any provided headers, then inject Authorization
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined ?? {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(url, { ...init, headers });

  // Return immediately when:
  //   - Not a 401 (success or different error)
  //   - Already retried once (no infinite loops)
  //   - No refresh token to attempt a refresh with
  if (res.status !== 401 || _retried || !session?.refreshToken) return res;

  // ── 401 with a usable refresh token — attempt refresh ─────────────────────
  try {
    // Shared promise: all concurrent 401s await the same single refresh call
    if (!refreshPromise) refreshPromise = doRefresh();
    await refreshPromise;
  } catch {
    // Refresh failed — clear lock, sign user out, surface friendly message
    refreshPromise = null;
    Alert.alert('Session expired', 'Please sign in again.');
    await _signOut?.();
    return res; // return the original 401 to the caller
  } finally {
    refreshPromise = null;
  }

  // Retry the original request exactly once with the fresh token
  return authedFetch(url, init, true);
}
