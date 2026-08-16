/**
 * liveKitGlobals.native.ts
 *
 * Metro resolves this file on Android / iOS.
 * Calls registerGlobals() from @livekit/react-native-webrtc so that
 * the WebRTC native primitives (RTCPeerConnection, getUserMedia, …)
 * are available in the JS global scope before any LiveKit SDK call.
 */

import { registerGlobals } from '@livekit/react-native-webrtc';

let registered = false;

export function initializeLiveKitGlobals(): void {
  if (registered) return;
  registerGlobals();
  registered = true;
}
