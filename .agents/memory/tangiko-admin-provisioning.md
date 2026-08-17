---
name: TangIKO Admin Provisioning
description: FIX-020 — how admin privilege is granted/revoked; what was removed and what remains.
---

# Admin Provisioning (FIX-020)

## Rule
`is_admin` is DB-authoritative only. No phone number, OTP code, or app-level field can grant admin.

## What Was Removed
- `isAdminPhone()` helper — existed in `auth.ts` AND `user.ts`, set `is_admin=true` for hardcoded digits
- Server-startup `UPDATE users SET is_admin = true WHERE phone LIKE '%8138269899'` in `index.ts`
- `upsertUser()` in `auth.ts` no longer infers or writes `is_admin` from phone; new users always register with `is_admin = false`
- `GET /api/user/me` no longer has a force-admin side-effect
- `POST /api/user/update-profile` no longer has a force-admin side-effect
- `__DEV__` stub in mobile `toggleRole()` that silently swallowed the API call in development

## Only Admin-Change Path
`POST /api/admin/toggle-role` — protected by `requireAuth + requireAdmin` (DB-checked per request).
- Self-revoke blocked: `targetUserId === requestingUserId` → 400
- Last-admin protection: `makeAdmin=false` with only 1 admin remaining → 409 "Cannot remove the last administrator."
- Logs: `admin_granted` / `admin_revoked` with actor and target IDs

## DB Column
`users.is_admin` has `DEFAULT false` (enforced on startup via `ALTER TABLE IF EXISTS users ALTER COLUMN is_admin SET DEFAULT false`).

## Backward Compatibility
Existing `is_admin=true` rows are preserved — FIX-020 only prevents future automatic elevation.

## Session Revocation
`requireAdmin` queries DB on every request — revoked admin loses access immediately; no logout required.

## Mobile
- `toggleRole()` in `interpreters.tsx` calls real API on all builds (DEV stub removed)
- Uses server-returned `isAdmin` value, never manufactures admin state locally

**Why:** Phone-pattern admin was a privilege escalation vector. Any user who knew the hardcoded number could register with it and become admin. DB-only control closes this completely.
