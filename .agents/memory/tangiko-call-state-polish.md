---
name: TangIKO FIX-015 Call State Polish
description: Missed/declined/cancelled/failed state correctness — what was added and key decisions
---

## What FIX-015 added

### Backend
- `POST /api/calls/:id/fail` — marks call `failed`, ended_at, call_failed event.
  Guards: must be participant; returns 409 if already in final state (idempotent-safe).

### Mobile callApi.ts
- `failCall(callId)` — calls `/fail`; swallows 409 silently.
- `declineCall` — now swallows 409 (stale-decline guard). Previously threw on any non-OK.

### Mobile room.tsx
- `dbCallStatus` state — seeds from initial `getCall()` in connect effect; updated in DB poll.
- `everConnectedRef` — set true at `setConnected(true)` moment. Decides fail vs leave on unexpected disconnect.
- DB poll now detects `declined`/`cancelled`/`failed` call status → sets `connectionState('failed')` + navigates away after 2.2 s.
- `handleEndOrLeave`: if `isHost && !connected` → `apiCancelCall` (not `apiEndCall`). Alert says "Cancel call".
- `RoomEvent.Disconnected`: if `everConnectedRef.current` → `apiLeaveCall`; else → `apiFailCall`.
- HUD badge: derived label — "Calling…" / "Ringing…" / "Live" / "Call declined" / "Call cancelled" / "Connection lost".
  Calling/Ringing: amber colours. Declined/Cancelled: slate colours.

### Mobile notificationService
- `dismissCallNotification(callId)` in `.native.ts` — uses `getPresentedNotificationsAsync()` + `dismissNotificationAsync()`.
- No-op stub added to `.web.ts` and re-exported from `.ts` (Metro type surface).

### Mobile incoming-call.tsx
- `dismiss()` now calls `dismissCallNotification(callId)` to clear system notification.
- `handleAccept` stale-accept: 409 response → "Call no longer available" alert + dismiss (not re-enable button).

## Key decisions

**Why `!connected` for pre-connect cancel:**
`connected` (boolean state in room.tsx) is false until LiveKit `setConnected(true)` fires.
While false, the DB status is still `calling`/`ringing`, so `/cancel` is correct.
After `setConnected(true)`, DB is `connected`, so `/end` is correct.

**Why `everConnectedRef` (not `connected` state) for Disconnected handler:**
Event handler closures capture stale state values. A ref always reflects current value.

**Why swallow 409 in failCall/declineCall:**
Both are idempotent semantics — if the call is already terminal, no action needed.
Throwing would cause noise in disconnect handlers and decline flows.

**DB poll stays gated on `connected === true`:**
The poll only matters once we're in the room (to detect removed participants).
Declined/cancelled detection is already handled by `dismiss()` poll in incoming-call.tsx (every 3 s).
For the caller's room.tsx, the DB poll is what detects remote terminal states.
