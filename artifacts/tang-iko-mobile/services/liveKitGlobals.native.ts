/**
 * liveKitGlobals.native.ts
 *
 * Metro resolves this file on Android / iOS.
 * Calls registerGlobals() from @livekit/react-native-webrtc so that
 * the WebRTC native primitives (RTCPeerConnection, getUserMedia, …)
 * are available in the JS global scope before any LiveKit SDK call.
 *
 * HOTFIX-002: wrapped in try/catch so a JS-level linking failure (e.g.
 * native module not found) sets globalsRegistered=false rather than
 * crashing the module boundary. True native SIGABRT/SIGSEGV cannot be
 * caught here — those require newArchEnabled=false (see app.json).
 */

import { registerGlobals } from '@livekit/react-native-webrtc';

let registered = false;

/** True only if registerGlobals() completed without throwing. */
export let globalsRegistered = false;

export function initializeLiveKitGlobals(): void {
  if (registered) return;
  registered = true; // mark attempted regardless, to avoid retry storms
  try {
    registerGlobals();
    globalsRegistered = true;
  } catch (err) {
    console.error('[LiveKit] registerGlobals() failed — native WebRTC module may not be linked:', err);
    globalsRegistered = false;
  }
}
