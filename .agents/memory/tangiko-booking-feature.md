---
name: TangIKO booking feature
description: FIX-018 real booking availability — architecture decisions, FK compat, overlap logic
---

# Booking Feature Architecture

## Interpreter Source
- `GET /api/interpreters/available` queries **`users` table** (not `interpreters` table) for
  `role='interpreter' AND approval_status='approved'`.
- Seed rows in `interpreters` table are FK scaffolding only — they never appear in results.
- `GET /available` now **requires auth** (uses `requireAuth` middleware).

## FK Compliance — Shadow Upsert
- `bookings.interpreter_id TEXT REFERENCES interpreters(id)` must be satisfied.
- On booking creation, the real user's UUID is shadow-upserted into `interpreters` as a minimal row.
- This satisfies the FK without changing the column type.
- **Why:** Avoids a risky schema migration (ALTER COLUMN TYPE) on a live DB; additive shadow upsert is safe.

## TIMESTAMPTZ Columns (Additive)
- Two new columns added to `bookings` via `ALTER TABLE … ADD COLUMN IF NOT EXISTS`:
  - `scheduled_start TIMESTAMPTZ`
  - `scheduled_end   TIMESTAMPTZ`
- Nigeria is UTC+1 (no DST) — all times stored as `YYYY-MM-DD HH:MM:00+01:00`.
- Overlap detection uses these columns with `IS NOT NULL` guard (old seed bookings are ignored).

## Overlap Logic
```sql
scheduled_start < requestedEnd AND scheduled_end > requestedStart
```
- Blocking statuses: `pending`, `confirmed`, `accepted`
- Non-blocking: `cancelled`, `rejected`, `completed`

## Race Condition Prevention
- `pg_advisory_xact_lock(hashtext(interpreterId))` inside a transaction.
- Serialises concurrent creates for the same interpreter.
- Returns 409 if overlap found inside the lock.

## Language Filter Gap
- `users` table has no structured `languages` column for interpreters.
- Filter is skipped rather than returning false positives.
- Documented as a remaining gap; language data lives only in `interpreters` shadow rows.

## My Bookings Screen
- New screen: `app/my-bookings.tsx`
- Entry point: profile tab SettingsRow ("My Bookings" → `/my-bookings`)
- Returns ALL bookings (past + upcoming) with `isUpcoming` boolean from backend.
- Sections: Upcoming first, Past second.

## Duration Validation
- Backend: 1–480 minutes (z.number().int().min(1).max(480))
- UI already offers: 30, 45, 60, 90, 120 minutes

## Auth
- `interpreterId` must be a UUID (z.string().uuid()); userId always from JWT.
