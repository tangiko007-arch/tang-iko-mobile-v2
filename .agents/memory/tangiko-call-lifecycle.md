---
name: TangIKO call lifecycle
description: DB schema, API shape, key correctness rules, and LiveKit integration for the call system (FIX-007 + FIX-008)
---

## Tables (all UUID PKs, created via CREATE TABLE IF NOT EXISTS on module load)

**calls** — authoritative call record
- `id`, `call_type` (audio|video), `status`, `created_by` (FK users), `created_at`
- `ringing_at`, `connected_at`, `ended_at`, `ended_by` (FK users)

**call_participants** — one row per user per call
- `id`, `call_id` (FK), `user_id` (FK), `participant_status`, `invited_at`, `joined_at`, `left_at`
- UNIQUE INDEX on (call_id, user_id)

**call_events** — immutable audit trail
- `id`, `call_id` (FK), `actor_user_id` (FK, nullable), `event_type`, `created_at`, `metadata` (JSONB)

## Call statuses
calling → ringing → connected → completed / missed / declined / cancelled / failed

## Participant statuses
invited → ringing → (joined | declined) → left / removed

## Critical correctness rules

1. `accept` and `decline` endpoints must allow action on a `connected` call.
   In a group call, the call becomes `connected` as soon as the FIRST invitee accepts.
   Remaining invited participants must still be able to accept or decline.
   — allowed statuses for accept: calling, ringing, connected
   — allowed statuses for decline: calling, ringing, connected

2. `decline` closes the call only when ALL non-creator participants are inactive AND
   call.status is in (calling, ringing). If already connected, single decline never closes it.

3. `leave` auto-completes the call when ≤1 active participant (joined|accepted) remains.

4. `cancel` is creator-only; only allowed in (calling, ringing) states.

5. `GET /api/calls/history` MUST be registered before `GET /api/calls/:id` in the router.

6. Caller is inserted with `participant_status='joined'`, `joined_at=NOW()` at call creation.
   Invitees start as `participant_status='invited'`.

## LiveKit integration (FIX-008)

**Token endpoint** (POST /api/calls/token) — secured:
- Requires `requireAuth` (401 if unauthenticated)
- Takes `{ callId: uuid }` — client NEVER supplies roomName or identity
- Verifies participant status in [joined, invited, ringing, accepted] → 403 otherwise
- Room name = `tangiko-call-<callId>` (deterministic, one per DB call)
- Identity = `userId` (from JWT, server-controlled)
- Returns `{ token, wsUrl, roomName }`

**isLiveKitAvailable()** — returns true in native dev-client + standalone APK; false in Expo Go (StoreClient) and web. Uses `expo-constants` ExecutionEnvironment.

**registerGlobals()** — called once at module level in `app/_layout.tsx` (wrapped in try-catch for Expo Go).

**VideoView API** (from `@livekit/react-native@2.12.0`):
- `VideoView` (deprecated but simpler) takes `videoTrack?: VideoTrack` — the raw track object from `pub.videoTrack`
- `VideoTrack` (new) takes `trackRef: TrackReference` from `@livekit/components-react`
- Use `VideoView` with `pub.videoTrack` to avoid web library dependency

**room.tsx connection flow**:
callId → getCall() → requestPermissions → fetchCallToken(callId) → Room.connect(wsUrl, token) → enableCameraAndMicrophone/setMicrophoneEnabled → event listeners → setConnected(true)

**AudioSession** — `startAudioSession()` before connect, `stopAudioSession()` on cleanup.

**Camera flip** — `setCameraEnabled(false)` then `setCameraEnabled(true, { facingMode })`.

## Packages installed (mobile)
- `@livekit/react-native@2.12.0`
- `@livekit/react-native-webrtc@144.1.2`
- `livekit-client@2.20.2`
- `@types/dom-mediacapture-record@^1` (devDep)

## Mobile service
`services/callApi.ts` — all 11 functions use `authedFetch` from `apiClient`.
`services/liveKitClient.ts` — `fetchCallToken(callId)` now uses `authedFetch`.

## FIX-008A — Call Initiation Wiring

### contacts.ts backend bug (fixed)
`contacts.contact_user_id` was created as `TEXT` but `users.id` is `UUID`.
The `GET /contacts` LEFT JOIN failed with `operator does not exist: uuid = text`.
Fix: added `DO $$ ... ALTER COLUMN contact_user_id TYPE UUID USING contact_user_id::uuid ... END $$` migration block inside `ensureTable()`. Runs once after CREATE TABLE IF NOT EXISTS, handles both fresh and existing databases.

### contacts.tsx call initiation
- `callingKey: string | null` state (key = `${contactId}-${callType}`) prevents double-tap
- Guard 1: `contact.userId` null → Alert (non-registered contact)
- Guard 2: `contact.userId === session?.user.id` → Alert (self-call)
- Calls `createCall(callType, [contact.userId])` — real DB call before room entry
- On success: `router.push({ pathname: '/call/room', params: { callId: call.id } })`
- On failure: Alert + no navigation
- `ContactCard` receives `audioLoading`/`videoLoading` props, shows ActivityIndicator + disables both buttons

### Call entry points audit (FIX-008A)
- `contacts.tsx` handleAudioCall / handleVideoCall → **WIRED** to real call creation
- `index.tsx` InterpreterDashboard.handleAccept → mock queue (seeded SEED_REQUESTS, no real userId) — NOT wired, FCM deferred
- `index.tsx` PatientDashboard.handleFindInterpreter → interpreter matching queue — NOT wired, FCM deferred
- `app/room/[id].tsx` → legacy streaming room (MOCK_ROOMS), no relation to call system, not referenced by call initiation

### Self-call protection (both layers)
- UI: `contact.userId === session?.user.id` check before createCall
- Backend: deduplicates participantIds, filters caller → 400 if empty
