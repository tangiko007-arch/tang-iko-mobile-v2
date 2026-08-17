---
name: TangIKO Find Interpreter flow
description: HOTFIX-003 — real immediate interpreter discovery replacing the fake 1800ms stub
---

## What was wrong (DIAG-003)

`handleFindInterpreter` in `app/(tabs)/index.tsx` was a placeholder: 1800ms fake spinner → `router.push('/call/room', { category, participantName })` with NO callId and NO interpreter selection. `room.tsx` received `callId = ''` → `getCall('')` → API error.

## Fix (HOTFIX-003)

### Backend
`GET /api/interpreters/immediate` added to `artifacts/api-server/src/routes/interpreters.ts` (before `export default router`).
- Auth: `requireAuth`
- Query: `users WHERE role='interpreter' AND approval_status='approved' AND availability='available'`
- Returns: `{ id, fullName, avatarUrl, lga, state, availability }` — id is `users.id` UUID
- Does NOT require date/startTime/duration (that's the booking endpoint)
- Does NOT filter on `is_onboarded`

**Why NOT `/available`:** that endpoint requires date/startTime/duration and is for scheduled bookings only. Never repurpose it.

### Mobile API
New file `artifacts/tang-iko-mobile/services/interpreterApi.ts`
- `ImmediateInterpreter` type
- `getImmediateInterpreters()` → `authedFetch ${BASE_URL}/interpreters/immediate`

### Mobile Screen
New file `artifacts/tang-iko-mobile/app/find-interpreter.tsx`
- `useFocusEffect` fetch on every focus
- Loading / error / empty states
- Cards: avatar initials, fullName, lga/state, availability pill
- Audio Call + Video Call buttons per card
- Double-tap guard: `callingId` + `callingType` state; both buttons disabled while any call is in progress
- 409 → specific "Call Already Active" Alert
- On success: `createCall(type, [interpreter.id])` → `router.push('/call/room', { callId: call.id })`
- FIX-024 accessibility: `accessibilityRole`, `accessibilityLabel`, `accessibilityState`, `accessibilityLiveRegion`

### Dashboard
`artifacts/tang-iko-mobile/app/(tabs)/index.tsx`:
- Removed `searching` + `lastContext` state
- Removed fake 1800ms setTimeout block
- Removed searching overlay JSX + its styles
- `handleFindInterpreter` now just `router.push('/find-interpreter' as any)`
- Dashboard NEVER navigates to /call/room without a callId

### room.tsx guard
`artifacts/tang-iko-mobile/app/call/room.tsx` — HOTFIX-003 guard added before FIX-014 guard:
- If `!callId`: `Alert.alert('Unable to start call.', ...)` + `router.back()`
- Prevents `getCall('')` API call entirely

## Stale calls note
After this fix, the 14 stale `calling` rows from prior test sessions are no longer a problem for NEW call creation involving different caller/interpreter pairs. The duplicate-guard is per-pair, not per-user. Recommend periodic cleanup of stale `calling` rows older than 1 hour via a maintenance script (NOT mass delete).

## Test IDs used (not to be confused with real users)
- User A: Edidiong Udoma, `fe0a34ec-42fe-48fd-bf19-1cb38c9501de`, role=doctor_nurse
- Interpreter C: FIX022 Interp, `72fdc74f-e593-4b15-9ac8-c51977163f06`, role=interpreter
- Test call: `101855c6-f9ef-4558-b4d1-690ec79ced18`, status=calling (created during testing, not cleaned up)

## AuthGate rule (HOTFIX-004 — must keep current)
Any new top-level app route (segments[0]) added under `app/` MUST be added to both:
1. The `inXxx` constant block in `AuthGate` (`app/_layout.tsx`)
2. The `!inXxx` condition in the authenticated-user else-branch
3. A `<Stack.Screen name="..." />` entry in `RootLayoutNav`

Omitting any of these causes immediate silent redirect to `/(tabs)` for authenticated users.
`find-interpreter` was the first route to be missed after initial launch.

## OTA Update history
- HOTFIX-003: branch `preview`, runtimeVersion `1.2.3`, update group `88b2b585-e987-4bc9-8956-a85ca232b505`
- HOTFIX-004: branch `preview`, runtimeVersion `1.2.3`, update group `f3bd7861-ac8e-4473-88ba-e07ca2c63f88`

## Backend
New endpoint requires backend republish. `dist/index.mjs` rebuilt. User must click Publish on API Server artifact.

## FCM caveat
All 5 approved test interpreters have no FCM device token (`devices` table is empty for them). Calls can be created and LiveKit tokens issued, but no incoming-call notification will reach the interpreter until they onboard on a physical device and register a push token.
