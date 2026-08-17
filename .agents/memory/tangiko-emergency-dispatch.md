---
name: TangIKO emergency dispatch
description: FIX-016 architecture — real backend-driven emergency interpreter dispatch system
---

## System design (FIX-016)

### State machine
`searching → accepted → connected → completed | cancelled | failed`

### Key tables
- `emergency_requests` — main request record; `status` drives all state transitions
- `emergency_offers` — per-interpreter offer row; `UNIQUE(emergency_request_id, interpreter_id)` prevents duplicate offers
- `users.availability` column — `available | busy | offline`; set to `busy` when interpreter accepts

### Atomic accept pattern
```sql
UPDATE emergency_requests
  SET status='accepted', matched_interpreter_id=$2, accepted_at=NOW()
  WHERE id=$1 AND status='searching'
  RETURNING id, user_id
```
If 0 rows returned → 409 (another interpreter already accepted). Never update differently.

### Call creation for emergency
- Call `createEmergencyCall()` in emergency.ts after atomic accept (NOT via POST /api/calls)
- Call status = `connected` immediately (both parties pre-consented)
- Both users inserted as `joined` in call_participants directly
- Transcription agent dispatched fire-and-forget with `tangiko-call-${callId}` room name
- Do NOT send `incoming_call` FCM — use `emergency_matched` FCM with callId instead

### Route ordering (critical)
All literal path routes MUST be registered BEFORE `/:id` param routes in emergency.ts:
- `POST /request-interpreter` — first
- `POST /availability` — before /:id
- `GET /my-offers` — before /:id
- Then all `/:id/*` routes

### Interpreter matching
- Eligibility: `role='interpreter' AND approval_status='approved' AND availability='available'`
- Sort: same LGA first → haversine distance (if coords) → alphabetical
- Notify top 10 (MAX_NOTIFIED_INTERPRETERS)

### FCM types added (FIX-016)
- `emergency_request` — to interpreters (suppressed from banner, dashboard polls)
- `emergency_matched` — to requester (navigates directly to /call/room via _layout.tsx)
- `emergency_taken` — to other pending interpreters (suppressed, dashboard polls)
- `emergency_cancelled` — to pending interpreters (suppressed, dashboard polls)

### Mobile polling
- `golive.tsx` polls `GET /api/emergency/:id` every 5s while in `searching` phase
- Interpreter dashboard polls `GET /api/emergency/my-offers` every 10s
- `emergency_matched` FCM via _layout.tsx provides faster navigation (FCM → direct push to /call/room)

**Why polling + FCM:** FCM is not guaranteed; polling ensures state catches up even if FCM is delayed or dropped. The two mechanisms are complementary and idempotent.

### Availability on accept
Interpreter's `availability` is set to `busy` automatically when they accept a request.
They must manually set it back to `available` via the dashboard toggle (which calls `POST /api/emergency/availability`).
