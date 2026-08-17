---
name: TangIKO Security Hardening
description: FIX-022 security hardening decisions — middleware, auth, rate limits, UUID validation, error handling
---

## Key decisions and rules

### Rate limiting (express-rate-limit v8)
- Custom `keyGenerator` functions that use `req.ip` must use `ipKeyGenerator` from `express-rate-limit` instead, or the library throws `ERR_ERL_KEY_GEN_IPV6` at startup.
- Import: `import rateLimit, { ipKeyGenerator } from 'express-rate-limit';`
- Limiters live in `src/middleware/security.ts` and are imported by each route file individually (route-level for auth-sensitive routes; global for general ceiling).

### NODE_ENV in dev vs. production scripts
- The `start` script sets `NODE_ENV=production` inline: `NODE_ENV=production node ...`
- The `dev` script must NOT call `pnpm run start` — it must run the node command directly: `NODE_ENV=development pnpm run build && NODE_ENV=development node ...`
- If `dev` calls `start` as a sub-script, the inline `NODE_ENV=production` in `start` overrides the `export NODE_ENV=development` from `dev`.

### Refresh session table (server-side token tracking)
- Table: `refresh_sessions(id UUID, user_id UUID, token_hash TEXT UNIQUE, created_at, expires_at, revoked, revoked_at)`
- `token_hash = SHA-256(rawRefreshToken)` — never store the raw token
- Rotation: mark old session revoked + insert new session in a DB transaction (atomic)
- Reuse detection: if a revoked token is presented, revoke ALL sessions for that user and return 401
- `POST /api/auth/logout` revokes by token hash (idempotent, always returns 200)

### OTP security rules
- OTP value is NEVER logged in production; only logged to console in development behind `!isProduction` guard
- Universal bypass code "123456" is blocked in production — the code path falls through to real DB/Twilio checks
- Rate limiters: 5 send-otp/IP/15min, 3/phone/15min; 10 verify-otp/(IP+phone)/15min

### CORS setup
- Mobile clients (no Origin header) → always allowed
- Known browser origins (`tangiko.com`, CORS_ALLOWED_ORIGINS env var) → allowed in any environment
- `localhost` and `*.replit.dev` → allowed only in non-production
- Unknown browser origins → 403 via error handler
- `app.set('trust proxy', 1)` is required for correct client IP behind Replit's proxy

### Error handler
- `app.ts` global error handler reads `err.status ?? err.statusCode ?? 500`
- Without this, body-parser's `PayloadTooLargeError` (status=413) becomes a 500
- For 4xx (client errors): always expose `err.message`; for 5xx in production: use "Internal server error"

### UUID validation
- `validateUuidParam(...params)` middleware in `src/middleware/security.ts`
- Applied after `requireAuth` on all `:id` URL params — unauthenticated callers get 401 (correct), authenticated callers with bad IDs get 400
- Prevents raw PostgreSQL "invalid input syntax for type uuid" errors from leaking

### Duplicate guards
- Emergency: before INSERT in POST /request-interpreter, check `status IN ('searching','accepted','connected')` for same user → 409
- Call: before INSERT in POST /calls, check for active call between same caller+invitees → 409

**Why:** Prevents unauthenticated fingerprinting, OTP brute force, refresh token theft, session replay, and double-create spam.

**How to apply:** When adding new routes with `:id` params or state-change mutations, always apply `validateUuidParam` and add a duplicate-guard check if the operation creates a new record.
