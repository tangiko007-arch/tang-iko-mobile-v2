/**
 * liveKitComponents.ts
 *
 * TypeScript base — used by `tsc --noEmit` for type resolution.
 * Metro NEVER uses this file at runtime; it always prefers the
 * platform-specific variant:
 *   .native.ts → Android / iOS  (real @livekit/react-native exports)
 *   .web.ts    → Expo Web       (no-op stubs, no native import)
 *
 * Re-exporting from @livekit/react-native here gives TypeScript the
 * correct types for VideoView and AudioSession throughout room.tsx.
 * This import is safe for tsc because it is only evaluated as types —
 * no native code is executed during type-checking.
 */

export { VideoView, AudioSession } from '@livekit/react-native';
