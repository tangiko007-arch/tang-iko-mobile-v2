---
name: TangIKO production deployment
description: FIX-026 findings about production deployment behavior, correct API paths, and platform quirks.
---

## Production URL
- Primary: `https://mobiles.tangiko.com` (autoscale)
- Additional: `https://tangiko-mobile.replit.app`
- API base: `https://mobiles.tangiko.com/api`

## Stale deployment root cause
The production binary can fall behind the current source code. Symptoms of a stale deployment:
- OTP bypass (`123456`) works in production (isProduction evaluates false)
- Routes added in recent fixes return 404 (logout, avatar upload, etc.)
- Rate limiters don't fire
- Log format for verify-otp shows `code: <value>` (old binary logs OTP plaintext)
**Fix: republish only — no code changes needed. artifact.toml already sets NODE_ENV=production.**

## Correct API route paths (production)
- `POST /api/auth/logout` (not a GET; body: `{refreshToken}`)
- `POST /api/user/avatar` (multipart, auth-required)
- `POST /api/devices/token` (not `/api/devices`)
- `GET /api/interpreters/available` (not `/api/interpreter/available`)
- `GET /api/bookings/my-bookings` (not `/api/bookings/my`)
- `GET /api/bookings/interpreter` (not `/api/bookings/interpreter/bookings`)
- `GET /api/admin/dashboard` (not `/api/admin/metrics`)

## CORS platform behavior
Replit's reverse proxy injects `access-control-allow-origin: *` on all responses,
overriding the app's CORS policy (allowlist + 403 for unknown origins). Cannot be fixed
at app level. Low impact — native app clients don't enforce CORS.

**Why:** App-level CORS is correctly coded; the wildcard comes from the platform, not Express.
**How to apply:** Don't interpret `*` from curl as a CORS bug in app code; verify Express behavior in isolation.

## Body limit caveat
The `express.json({ limit: "1mb" })` limit is enforced by the app, but the Replit proxy
may buffer/transform bodies differently. Always test body limit POST-republish against
the new binary, not the old one.

## Test account cleanup
If OTP bypass fires during testing against production (phone +2348000000000 inadvertently
created during FIX-026 body-limit test), run:
`DELETE FROM users WHERE phone = '+2348000000000';` on production DB.
(refresh_sessions cascade-delete via ON DELETE CASCADE)

## FCM device tokens
`devices` table starts at 0 rows. Tokens are only registered when users log in on a real
device. If devices=0 after republish + real login, check `POST /api/devices/token` path.

## Emergency requests column
The requester FK column is `user_id` (not `requester_id`) in the `emergency_requests` table.
