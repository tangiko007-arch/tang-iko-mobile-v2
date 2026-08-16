/**
 * liveKitGlobals.web.ts
 *
 * Metro resolves this file for the Expo Web / Replit preview bundle.
 * Native LiveKit WebRTC is intentionally unavailable on web — this is
 * a deliberate no-op so the app can boot and render normally without
 * @livekit/react-native-webrtc ever entering the web bundle.
 */

export function initializeLiveKitGlobals(): void {
  // No-op on web. Native WebRTC globals are only needed in the
  // Android / iOS native build (see liveKitGlobals.native.ts).
}
