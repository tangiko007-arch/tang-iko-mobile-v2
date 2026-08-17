---
name: TangIKO interpreter booking (FIX-021 + FIX-022)
description: Full booking lifecycle — create, accept/reject, cancel, reschedule; FCM events; bookingRefreshBus
---

## Status enum & blocking

- `pending | confirmed | accepted | cancelled | rejected | completed`
- `BLOCKING_STATUSES = ['pending', 'confirmed', 'accepted']` — cancelled/rejected/completed release slot
- `CANCELLABLE_STATUSES = RESCHEDULABLE_STATUSES = ['pending', 'confirmed', 'accepted']`

## Rules

### All new booking routes
1. Call `ensureTablesAndSeed()` before any SQL — `scheduled_start`/`scheduled_end` columns are added by this function and missing on fresh installs.
2. Identity always comes from `req.user.userId` only — never from body/query.

### Cancel (`POST /api/bookings/:id/cancel`)
- Only the booking owner (user_id) may cancel.
- Atomic single UPDATE: `WHERE id=$1 AND user_id=$2 AND status=ANY($3) AND scheduled_start>NOW()`
- 0 rows → inspect row to return 403 (wrong owner), 409 (past start), or 409 (terminal status)
- FCM `booking_cancelled` to interpreter non-fatally after response

### Reschedule (`POST /api/bookings/:id/reschedule`)
- Only the booking owner may reschedule.
- Pre-checks: future start, reschedulable status, not past start, interpreter still approved.
- **Transaction + advisory lock** (`pg_advisory_xact_lock(hashtext(interpreterId))`) — same as create.
- **Overlap check excludes current booking** (`AND b.id <> currentBookingId`) — critical to prevent self-conflict.
- **Status rule**: pending → pending; accepted/confirmed → pending (interpreter must re-approve new slot).
- FCM `booking_rescheduled` to interpreter non-fatally after response.

### FCM non-fatal pattern
```typescript
getDeviceTokensForUsers([recipientId])
  .then((tokens) => sendXxxNotification({ deviceTokens: tokens, bookingId }))
  .catch(() => {});
```
Fire after response is sent. Never awaited in hot path.

### Mobile refresh
- `bookingRefreshBus` used by all booking FCM types.
- `_layout.tsx` triggers `triggerBookingRefresh()` on: `booking_request | booking_accepted | booking_rejected | booking_cancelled | booking_rescheduled`.
- `my-bookings.tsx` subscribes via `subscribeToBookingRefresh`.

### my-bookings.tsx UX rules (FIX-022)
- Cancel button shows only when `booking.isUpcoming && ACTIONABLE_STATUSES.includes(booking.status)`.
- Cancel requires `Alert.alert` confirmation ("Keep Booking" / "Confirm Cancellation") before API call.
- `actionLoading: string | null` (bookingId) prevents duplicate requests per card.
- Reschedule opens full-screen `RescheduleModal` — date (next 14 days), time (07:00–19:00 30-min slots), duration (30/45/60/90/120 mins) — same patterns as book-interpreter.tsx.
- Past cards have no action buttons at all; backend enforces the same rule independently.
- After success: `fetchBookings(true)` — server-authoritative refresh, never optimistic.

**Why:** Atomic UPDATE prevents TOCTOU; advisory lock on reschedule prevents race-condition double-booking; self-exclusion in overlap check prevents false conflict when rescheduling to the same slot; status revert ensures interpreter consent for new times.

**How to apply:** Any future booking state mutation must (1) ensureTablesAndSeed, (2) use atomic conditional UPDATE or transaction+lock, (3) fire FCM non-fatally after response, (4) trigger bookingRefreshBus on both sides.
