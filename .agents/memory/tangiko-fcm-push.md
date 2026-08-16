---
name: TangIKO FCM push notifications
description: FIX-009 real incoming call via FCM — devices table, backend push service, mobile notification service platform split
---

# TangIKO FCM Push Notifications (FIX-009)

## Architecture

Direct FCM via Firebase Admin SDK (not Expo Push proxy). Backend sends FCM
data-only messages directly to device tokens; credential stays backend-only.

## Backend

- `api-server/src/services/pushNotifications.ts` — lazy Firebase Admin init from
  `FIREBASE_SERVICE_ACCOUNT` env (JSON string). Exports:
  `sendIncomingCallNotification`, `sendCallCancelledNotification`,
  `getDeviceTokensForUsers`. Dead tokens auto-marked `invalid=true`.
- `api-server/src/routes/devices.ts` — mounted at `/api/devices`.
  `POST /token` — upsert (ON CONFLICT push_token) so device transfer works.
  `DELETE /token` — own tokens only (user_id check).
  `ensureTable()` creates `devices` table lazily on first request.
- `api-server/src/routes/calls.ts` — after COMMIT in POST /api/calls, calls
  `sendIncomingCallNotification` via `setImmediate` (non-blocking).
  After cancel route updates call status, calls `sendCallCancelledNotification`
  via `setImmediate` — participant statuses still `invited/ringing` at that point.

**Why:** `setImmediate` ensures HTTP response is never delayed by notification latency.
**How to apply:** All FCM sends after a committed transaction must use setImmediate.

## Mobile

- Platform-split pattern (same as LiveKit FIX-008B):
  - `services/notificationService.native.ts` — real impl (imports expo-notifications)
  - `services/notificationService.web.ts` — no-op stubs (Metro web bundle)
  - `services/notificationService.ts` — re-exports native impl (TypeScript reference)
- `services/deviceApi.ts` — `registerDeviceToken`, `unregisterDeviceToken`
  (calls `/api/devices/token`)
- `app/incoming-call.tsx` — route `/incoming-call?callId=...`
  Stale-call guard: fetches call on mount, rejects terminal statuses.
  Poll every 3s for cancellation. Double-tap guard via `actionedRef`.
  Accept → `acceptCall(callId)` → navigate `/call/room`. Decline → `declineCall`.
- `app/_layout.tsx` — `NotificationGate` component (renders null):
  Requests permission + registers token after auth. Listens via
  `addIncomingCallListener` and `addNotificationResponseListener`.
  `shownCallId` ref deduplicates rapid FCM re-delivers of same callId.
  Imperative `router` (from `expo-router`) used for navigation — works outside Stack context.

## FCM Message Types

`incoming_call` data: `{ type, callId, callType, callerUserId, callerName }`
`call_cancelled` data: `{ type, callId }`

## Secrets / Files Required for Build

- `FIREBASE_SERVICE_ACCOUNT` — Replit secret (JSON string of service account key) ✅ set
- `google-services.json` — must be at `artifacts/tang-iko-mobile/google-services.json`
  (not committed; user uploads before each EAS build)

## Build State

- Version bumped: 1.1.7 → 1.1.8, versionCode 18 → 19
- New native module: `expo-notifications` (requires new EAS build)
- `google-services.json` NOT yet placed — blocks EAS Android build

## SEED_REQUESTS Status

`InterpreterDashboard` SEED_REQUESTS remain for demo UI. Real incoming calls
arrive via FCM → /incoming-call screen, bypassing SEED_REQUESTS entirely.

**Why:** Spec says do not fully redesign interpreter dashboard in FIX-009.
