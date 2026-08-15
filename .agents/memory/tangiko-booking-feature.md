---
name: TangIKO booking feature
description: Schema, routes, and mobile screen for the Book an Interpreter feature
---

## DB Tables
- `interpreters` — TEXT pk (UUID strings), name, avatar_url, rating (float), total_reviews (int), languages (JSON text), available_slots (JSON text)
- `bookings` — UUID pk (gen_random_uuid), user_id UUID FK→users, interpreter_id TEXT FK→interpreters, service_type, preferred_language, purpose, booking_date (YYYY-MM-DD text), start_time (HH:MM text), duration (int minutes), description, special_requests, status (pending/confirmed/completed/cancelled), created_at

## Seed interpreters (fixed IDs)
- `11111111-1111-1111-1111-000000000001` Emeka I. (NSL, ASL) — 4.9★
- `11111111-1111-1111-1111-000000000002` Blessing A. (NSL, BSL) — 4.8★
- `11111111-1111-1111-1111-000000000003` John E. (NSL, ASL, Hausa SL) — 4.7★
- `11111111-1111-1111-1111-000000000004` Anita U. (NSL, Yoruba SL) — 5.0★

## API Routes
- `GET  /api/interpreters/available` — public, query params: date/startTime/duration
- `POST /api/bookings/create` — auth required, body: BookingInput
- `GET  /api/bookings/my-bookings` — auth required, returns active/upcoming bookings

## Bootstrap pattern
`interpreters.ts` uses a promise singleton (`_bootstrapPromise`) for lazy table creation + seeding. If bootstrap fails, the promise resets so the next request retries.

## Mobile
- `artifacts/tang-iko-mobile/services/bookingApi.ts` — typed API client with DEV mocks
- `artifacts/tang-iko-mobile/app/book-interpreter.tsx` — full booking screen
- Home dashboard (`app/(tabs)/index.tsx`) — "Book an Interpreter" card added to PatientDashboard

**Why:** `_bootstrapped = true` set before async work caused silent seed failures (tables created but empty). Fixed with promise singleton pattern.
