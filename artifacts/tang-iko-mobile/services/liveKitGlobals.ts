/**
 * liveKitGlobals.ts  (web / Expo Go fallback)
 *
 * No-op on platforms where @livekit/react-native-webrtc is not bundled.
 */

export let globalsRegistered = false;

export function initializeLiveKitGlobals(): void {
  // No-op — WebRTC globals are not needed outside native builds.
}
