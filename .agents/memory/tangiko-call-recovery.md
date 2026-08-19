---
name: TangIKO call recovery — Phase 5–10 implementation
description: Structured 409, global stale sweep, CallActiveError, Phase 6 UX, Phase 8 checkpoints, Phase 9 pre-connect overlay, Phase 10 persistent error screen
---

## Structured 409 (Phase 5)
`POST /api/calls` duplicate guard now returns:
```json
{ "error": "CALL_ALREADY_ACTIVE", "callId": "<uuid>", "status": "calling|ringing|connected" }
```
The SELECT was changed from `SELECT 1` to `SELECT c.id, c.status` to carry the blocking call's identity.

## CallActiveError (mobile service layer)
`callApi.ts` exports `class CallActiveError extends Error` with `.callId` and `.callStatus`.
`createCall()` checks `res.status === 409` before calling `throwOnError` and throws `CallActiveError` when `body.error === 'CALL_ALREADY_ACTIVE'`.

## Phase 6 — find-interpreter.tsx UX
`handleCall()` catches `CallActiveError` and shows a 3-button Alert:
- **Return to Call** → `router.push('/call/room', { callId: activeCallId, callType: type })`
- **Cancel Previous Call** → `cancelCall(activeCallId)` then retry `handleCall`
- **Dismiss** — no-op
`router.push` now always includes `callType: type` so room.tsx can show the correct label before `getCall()` resolves.

## Global stale sweep (index.ts)
`sweepStaleCalls()` runs on startup AND every 5 minutes:
- UPDATEs `calling|ringing` + `connected_at IS NULL` + `age > 90s` → `failed`
- Moves all participants on those calls to `left`
- This is the fix for stuck production records that the per-caller sweep never reaches (user abandoned call, never retried)

**Why:** Per-caller sweep in POST /api/calls only runs when the SAME caller makes a new attempt. Crash/kill/network-drop leaves a ghost call that blocks future calls indefinitely.

## Phase 8 — CALLROOM checkpoints (room.tsx)
Checkpoints added throughout the connect effect:
`MOUNT` → `CALL_ID_OK` → `GET_CALL_START` → `GET_CALL_OK` → `PERMISSIONS_START` → `PERMISSIONS_OK` → `TOKEN_START` → `TOKEN_OK` → `AUDIO_SESSION_START` → `AUDIO_SESSION_OK` → `CONNECT_START` → `CONNECT_OK` → `CAMERA_OK|MIC_OK` → `CONNECTED`

On failure: `INIT_FAILED phase=connect — <message>` with full error string.
On reconnect events: `RECONNECTING`, `RECONNECTED`, `DISCONNECTED_UNEXPECTED`.

These checkpoints are the mechanism to resolve Phase 7 (physical device logcat) — they must be deployed in an OTA before Phase 7 data can be collected.

## Phase 9 — Pre-connect overlay (room.tsx)
When `connectionState === 'connecting'`:
- Absolute-fill dark overlay (`#0B0F17`, `zIndex: 200`) appears over the grid
- Shows "Starting video call…" or "Starting audio call…" (from `callTypeParam` nav param)
- Shows `ActivityIndicator` and "Cancel Call" button that calls `router.back()`
- Disappears immediately when LiveKit reaches `connected`

`callTypeParam` comes from navigation params set by find-interpreter.tsx at call creation — available BEFORE `getCall()` resolves.

## Phase 10 — Persistent error screen (room.tsx)
`initError` state `{ phase: string; message: string }` renders a full dark screen:
- "Unable to start call" heading
- Error message from the caught exception
- **Try Again** keeps the server call active, resets the local initialization state, and starts a fresh connection attempt.
- **Go Back** button: `router.back()`

`initError` is set instead of `Alert.alert` for pre-connect failures (`!everConnectedRef.current`).
Post-connect failures (e.g. mid-call network drop) still use Alert (less disruptive to an already-active session).

## Pre-warmed local media lifecycle
Capture audio/video before waiting for call creation, acceptance, a token, or the LiveKit WebSocket. Bind the prepared tracks to the real call once its ID is known, show the local video preview while connecting, and publish each retained track exactly once after `Room.connect()` resolves.

**Why:** Creating tracks only after connection makes the caller's local video appear late and can leave capture active if the user abandons an initiation or a connection attempt times out.

**How to apply:** Entry flows must transfer media ownership only after a successful route handoff, clean up abandoned async results, and the room must disconnect a failed attempt before retrying. Keep initialization failures retryable until the user exits the error screen; then finalize the unfinished backend call.

## Phase 13 — Native API verification
All `AudioSession` methods used in room.tsx confirmed present in `@livekit/react-native@2.12.0`:
- `configureAudio`, `startAudioSession`, `stopAudioSession`, `getAudioOutputs`, `selectAudioOutput` ✅
No mismatch found.

## Publishing sequence required
1. **Publish backend** — startup sweep clears stuck production records (`fc377bf8`, `88da4f2e`) on first cold start.
2. **Publish OTA** — deploys Phase 8 checkpoints + Phase 9/10 screens to existing APK (versionCode 25).
3. **No new APK needed** — all changes are JS-only.
4. **Phase 7** — after OTA is live, the next failing physical call will emit `[CALLROOM] INIT_FAILED` to logcat with the exact exception.
