---
name: TangIKO group calls
description: FIX-010 group call management — backend FCM/kick additions, new mobile components, room.tsx polling and grid fix
---

# TangIKO Group Calls (FIX-010)

## Architecture

All group call infrastructure (add/remove participant routes, token route) existed before FIX-010. Only the notification and kick wiring, mobile UI, and grid cap were missing.

## Backend additions (calls.ts)

- `POST /:id/participants` — after `res.status(201)`, fires `setImmediate` to send FCM `incoming_call` to newly-added user. Requires `call_type` in the SELECT (query was extended from `id, status, created_by` → added `call_type`).
- `DELETE /:id/participants/:targetId` — after `res.json({ ok: true })`, fires `setImmediate` to: (1) send FCM `call_cancelled` to removed user via `sendCallCancelledNotification`, (2) kick from LiveKit room via `RoomServiceClient.removeParticipant(roomName, targetId)`. LIVEKIT_URL is `wss://` — must replace with `https://` for RoomServiceClient (REST API endpoint). Non-fatal: participant may not be in the room yet.
- `RoomServiceClient` imported from `livekit-server-sdk` (already a dep).

## Firebase Admin v14 — correct imports

Old (broken) pattern: `import admin from 'firebase-admin'`, then `admin.app.App`, `admin.credential.cert()`, `admin.messaging()`.

Correct pattern for firebase-admin v14+:
```typescript
import { initializeApp, cert } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import type { App, ServiceAccount } from 'firebase-admin/app';
import type { Messaging } from 'firebase-admin/messaging';
```

**Why:** v14 dropped the namespace API; modular subpath imports are the only supported path.

## Mobile additions

**New components:**
- `components/call/ParticipantListSheet.tsx` — bottom-sheet Modal showing all DB participants with status badges, host/You markers, Remove buttons (host-only on active participants), Add Participant button (host-only)
- `components/call/ContactPickerModal.tsx` — contact picker with search, filters out non-Tang-Ikô contacts (userId === null) and already-in-call users (by excludeUserIds prop), per-row add spinner

**room.tsx changes:**
- `ParticipantGrid` 5+: removed `slice(0,4)` cap. For n===4 uses existing `gridFour` (flex wrap). For n≥5 uses `ScrollView` with `gridFivePlus: { flexDirection: 'row', flexWrap: 'wrap' }` and `tileFivePlus: { width: '50%', height: SH*0.3 }`.
- Added state: `hostUserId`, `dbParticipants: CallParticipant[]`, `showParticipants`, `showAddPicker`, `removingUserId`
- Connection effect: after `setIsHost()`, also calls `setHostUserId(callData.createdBy)` and `setDbParticipants(callData.participants ?? [])`.
- DB poll: `useEffect` on `[callId, connected]`, polls `getCall(callId)` every 8s. Detects self-removal (participantStatus === 'removed') — alerts + disconnects + router.back().
- `handleRemoveParticipant`: calls `removeParticipant(callId, userId)`, optimistic update sets status to 'removed'.
- `handleAddParticipant`: calls `addParticipant(callId, userId)`, optimistic update inserts `invited` participant. DB poll confirms within 8s.
- "People" CallBarBtn (icon: users) added before End button — opens ParticipantListSheet.

## Known deferred items

- `handleAccept` and `handleFindInterpreter` in `app/(dashboard)/index.tsx` still use SEED_REQUESTS / client-generated roomNames — FCM bypassed. (Task #40)
- FIX-008D backend republish still PENDING (Task #39 / user action).
- Two-device E2E test not yet done (Task #41).
