/**
 * liveKitGlobals.web.ts
 *
 * No-op on the web target. @livekit/react-native-webrtc is never bundled
 * for web; WebRTC is available natively in browsers.
 */

export let globalsRegistered = false;

export function initializeLiveKitGlobals(): void {
  // No-op on web.
}
