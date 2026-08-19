---
name: TangIKO call recovery
description: Structured conflicts, stale-call transitions, connection diagnostics, retry UI, and pre-warmed media ownership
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
Treat every active call as a lease backed by persisted activity. A background sweep and the pre-create sweep must use the same timeout rule, transition the call and participants atomically, and leave an audit event.

**Why:** Per-caller sweep in POST /api/calls only runs when the SAME caller makes a new attempt. Crash/kill/network-drop leaves a ghost call that blocks future calls indefinitely.

**How to apply:** Keep room heartbeats comfortably more frequent than the stale threshold. Force cleanup is destructive and must run only after explicit user confirmation, never automatically when a screen focuses.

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

**How to apply:** Entry flows own prepared media until they transfer it to the room immediately before route replacement. Cleanup must not release room-owned tracks. Reject native tracks whose ready state is ended, and recapture if media was superseded or becomes unusable before publication. Keep initialization failures retryable until the user exits the error screen; then finalize the unfinished backend call.

## Stale-call transition safety
The caller-side pre-create sweep may fail active calls whose persisted activity exceeds the current server timeout. Lifecycle transitions that can revive a call must serialize on the call row or use conditional updates that cannot overwrite a final state.

**Why:** A stale sweep interleaved with accept or ringing can otherwise create contradictory records such as `connected` with an end timestamp, or resurrect `failed` back to `ringing`, causing repeated active-call conflicts.

**How to apply:** Lock the call row before multi-step acceptance changes, keep participant/event changes in the same transaction, and require late ringing updates to still match active call and participant states. Never select stale candidates in a separate unlocked step before updating them.

## Phase 13 — Native API verification
All `AudioSession` methods used in room.tsx confirmed present in `@livekit/react-native@2.12.0`:
- `configureAudio`, `startAudioSession`, `stopAudioSession`, `getAudioOutputs`, `selectAudioOutput` ✅
No mismatch found.
