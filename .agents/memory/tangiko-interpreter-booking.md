---
name: TangIKO interpreter booking (FIX-021)
description: Interpreter schedule, accept/reject endpoints, FCM booking notifications, bookingRefreshBus
---

## Rules

1. **`GET /api/bookings/interpreter`** — identity from `req.user.userId` only; role + approval_status verified server-side via `SELECT FROM users`. Never accept interpreter ID from query/body.
2. **All three new routes must call `ensureTablesAndSeed()`** before any SQL — `bookings.scheduled_start/end` are added by that function and will be missing on fresh installs.
3. **Accept is atomic**: single `UPDATE … WHERE status='pending' AND interpreter_id=$2 AND scheduled_start > NOW()`. 0 rows → check ownership to return 403 vs 409.
4. **Reject is atomic**: single `UPDATE … WHERE status='pending' AND interpreter_id=$2`. Rejected status is NOT in BLOCKING_STATUSES so it releases the slot immediately.
5. **FCM non-fatal**: `getDeviceTokensForUsers([...]).then(sendXxx).catch(...)` fires after response is sent. Never awaited in the hot path.
6. **`bookingRefreshBus.ts`** mirrors `dashboardRefreshBus.ts`; `_layout.tsx` triggers it on `booking_request`, `booking_accepted`, `booking_rejected`.
7. **Classification client-side**: pending = `status==='pending'`; upcoming = accepted/confirmed AND scheduledStart > now; past = rejected/cancelled/completed OR accepted with past start.
8. **Automatic completion** (pending → completed when session ends) is NOT built — past accepted bookings are displayed as past based on timestamp only. Flagged as future task.

**Why:** Atomic UPDATE prevents TOCTOU corruption; ensureTablesAndSeed is the schema migration path for scheduled_start/end; FCM non-fatal because booking state must not roll back on push failure.

**How to apply:** Any new booking route must (1) call ensureTablesAndSeed(), (2) use atomic single-UPDATE for state transitions, (3) fire FCM in a detached .then()/.catch() after the response.
