/**
 * liveKitClient.ts
 *
 * Thin abstraction over LiveKit for the TangIKO call system.
 *
 * Runtime behaviour
 * ─────────────────
 * • Expo Go / web (current Replit preview)
 *     isLiveKitAvailable() → false
 *     All call screens render with mock participants, captions & notepad.
 *
 * • Native dev-client or standalone build
 *     Install: pnpm add @livekit/react-native @livekit/react-native-webrtc
 *     Run:     npx expo run:ios  /  eas build
 *     Flip:    set LIVEKIT_READY = true and swap the stubs for real LiveKit calls
 *              where the TODO comments indicate below.
 */

// ─── Availability flag ────────────────────────────────────────────────────────
// Always false until @livekit/react-native is installed in a native build.
export function isLiveKitAvailable(): boolean {
  return false;
}

// ─── Sign-language-optimised video config ─────────────────────────────────────
//
// High frame rate (30 fps) keeps hand shapes crisp; 1.5 Mbps fits 3G.
// Pass these values to VideoPreset / LocalVideoTrack options in the native path.
export const SL_VIDEO_CONFIG = {
  width:      960,
  height:     540,
  frameRate:   30,          // high FPS → smooth signing
  maxBitrate:  1_500_000,   // 1.5 Mbps → stable on 3G / 4G
  simulcast:   true,
};

// ─── Token fetcher ────────────────────────────────────────────────────────────

export interface TokenRequest {
  roomName:            string;
  participantIdentity: string;
  participantName:     string;
}

export interface TokenResponse {
  token: string;
  wsUrl: string;
}

const API_BASE =
  typeof process !== 'undefined'
    ? (process.env.EXPO_PUBLIC_API_URL ?? '')
    : '';

export async function fetchCallToken(req: TokenRequest): Promise<TokenResponse> {
  // Dev stub — no real API call while LiveKit is not installed
  if (__DEV__ || !isLiveKitAvailable()) {
    await new Promise((r) => setTimeout(r, 500));
    return { token: 'dev_mock_token', wsUrl: 'wss://dev.livekit.example' };
  }
  const res = await fetch(`${API_BASE}/api/calls/token`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(req),
  });
  if (!res.ok) throw new Error(`Token request failed: ${res.status}`);
  return res.json() as Promise<TokenResponse>;
}

// ─── Mock participants (used when LiveKit is unavailable) ─────────────────────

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
  {
    sid:             'p_family',
    identity:        'family_1',
    name:            'Obonguko Bassey',
    role:            'family_member',
    isSpeaking:      false,
    isCameraEnabled: false,
    isMicEnabled:    true,
  },
] as const;

export type MockParticipant = (typeof MOCK_PARTICIPANTS)[number];

// ─── Mock captions cycled in dev preview ──────────────────────────────────────

export const MOCK_CAPTIONS = [
  { speaker: 'Dr. Ekemini Ekanem', text: 'Your echocardiogram results show normal sinus rhythm.' },
  { speaker: 'Indifreke Imeh',     text: 'The doctor says your heart rhythm is normal.' },
  { speaker: 'Dr. Ekemini Ekanem', text: 'I am prescribing a low-dose beta blocker for the palpitations.' },
  { speaker: 'Indifreke Imeh',     text: 'He is giving you a low-dose medication for the heart flutters.' },
  { speaker: 'Obonguko Bassey',    text: 'Should she avoid any strenuous activities?' },
  { speaker: 'Dr. Ekemini Ekanem', text: 'Moderate exercise is fine — avoid caffeine and stress triggers.' },
];
