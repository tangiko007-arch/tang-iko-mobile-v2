/**
 * liveKitGlobals.ts
 *
 * TypeScript base — used by `tsc --noEmit` for type resolution.
 * Metro NEVER uses this file at runtime; it always prefers the
 * platform-specific variant:
 *   .native.ts → Android / iOS
 *   .web.ts    → Expo Web / Replit preview
 *
 * The signature here must match both platform variants exactly.
 */

export function initializeLiveKitGlobals(): void {}
