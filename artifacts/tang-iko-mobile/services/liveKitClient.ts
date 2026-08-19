/**
 * liveKitClient.ts
 *
 * Thin abstraction over LiveKit for the TangIKO call system.
 *
 * Runtime behaviour
 * ─────────────────
 * • Expo Go / web (Replit preview)
 *     isLiveKitAvailable() → false
 *     Call screens render with mock participants / captions for UI preview.
 *
 * • Native dev-client or standalone APK build
 *     isLiveKitAvailable() → true
 *     fetchCallToken() calls the authenticated backend endpoint.
 *     Room connection is handled directly in app/call/room.tsx.
 */

import Constants, { ExecutionEnvironment } from 'expo-constants';
import { NativeModules, Platform } from 'react-native';
import { authedFetch, BASE_URL } from '@/services/apiClient';

const PRODUCTION_LIVEKIT_URL =
  'wss://tangiko-production-witc5d0n.livekit.cloud';

function normalizeLiveKitUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^http/i, 'ws');
  }
  return `wss://${trimmed}`;
}

export const LIVEKIT_URL = normalizeLiveKitUrl(
  process.env.EXPO_PUBLIC_LIVEKIT_URL || PRODUCTION_LIVEKIT_URL,
);

// ─── Availability flag ────────────────────────────────────────────────────────
//
// Returns true only when:
//   1. Not running in a web or Expo Go context.
//   2. Both native modules are actually linked in the binary.
//      (HOTFIX-002: guards against silent linking failures that would
//       otherwise let the call path proceed into unlinked native code.)
export function isLiveKitAvailable(): boolean {
  if (Platform.OS === 'web') return false;
  // ExecutionEnvironment.StoreClient = Expo Go
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return false;
  // Verify native modules are present — avoids proceeding into call
  // initialization if the binary was built without them linked correctly.
  if (!NativeModules.LivekitReactNativeModule) return false;
  if (!NativeModules.WebRTCModule) return false;
  return true;
}

// ─── Sign-language-optimised video config ─────────────────────────────────────
//
// High frame rate (30 fps) keeps hand shapes crisp; 1.5 Mbps fits 3G.
// Pass these values to Room videoCaptureDefaults in room.tsx.
export const SL_VIDEO_CONFIG = {
  width:      960,
  height:     540,
  frameRate:   30,          // high FPS → smooth signing
  maxBitrate:  1_500_000,   // 1.5 Mbps → stable on 3G / 4G
  simulcast:   true,
};

// ─── Token types ──────────────────────────────────────────────────────────────

export interface TokenResponse {
  token:    string;
  wsUrl:    string;
  roomName: string;
}

// ─── Token fetcher ────────────────────────────────────────────────────────────
//
// FIX-008: fetchCallToken now takes a callId (not arbitrary room/identity) and
// routes through authedFetch so the JWT is attached automatically.
// The backend verifies participant membership and derives identity from the JWT.

export async function fetchCallToken(callId: string): Promise<TokenResponse> {
  if (!isLiveKitAvailable()) {
    // Expo Go / web: return a stub so the UI can render without native LiveKit
    await new Promise((r) => setTimeout(r, 300));
    return {
      token:    'dev_mock_token',
      wsUrl:    LIVEKIT_URL,
      roomName: `tangiko-call-${callId}`,
    };
  }

  const res = await authedFetch(`${BASE_URL}/calls/token`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ callId }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Token request failed: ${res.status}`);
  }

  const payload = await res.json() as TokenResponse;
  return {
    ...payload,
    wsUrl: payload.wsUrl?.trim()
      ? normalizeLiveKitUrl(payload.wsUrl)
      : LIVEKIT_URL,
  };
}

// ─── Mock data (Expo Go / UI preview only) ────────────────────────────────────
//
// NOT used in the real production call path (isLiveKitAvailable() === true).
// Present only so the call screen can show a UI preview in Expo Go.

export const MOCK_PARTICIPANTS = [
  {
    sid:             'p_interpreter',
    identity:        'interpreter_1',
    name:            'Indifreke Imeh',
    role:            'interpreter',
    isSpeaking:      true,
    isCameraEnabled: true,
    isMicEnabled:    true,
  },
  {
    sid:             'p_doctor',
    identity:        'doctor_1',
    name:            'Dr. Ekemini Ekanem',
    role:            'doctor_nurse',
    isSpeaking:      false,
    isCameraEnabled: true,
    isMicEnabled:    true,
  },
] as const;

export type MockParticipant = (typeof MOCK_PARTICIPANTS)[number];

export const MOCK_CAPTIONS = [
  { speaker: 'Dr. Ekemini Ekanem', text: 'Your echocardiogram results show normal sinus rhythm.' },
  { speaker: 'Indifreke Imeh',     text: 'The doctor says your heart rhythm is normal.' },
  { speaker: 'Dr. Ekemini Ekanem', text: 'I am prescribing a low-dose beta blocker for the palpitations.' },
  { speaker: 'Indifreke Imeh',     text: 'He is giving you a low-dose medication for the heart flutters.' },
];
