---
name: TangIKO backend config
description: Express limits, key endpoints, and admin-phone logic used across the API server
---

## Express body parser limit
Must be `10mb` (not the Express default 100kb) because profile avatar uploads are base64 data-URLs (~600KB+ per JPEG).
Set in `artifacts/api-server/src/app.ts`:
```ts
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
```
**Why:** Base64-encoded JPEGs at quality 0.3–0.75 range from ~150 KB to ~1 MB. Without this, Express silently drops the body and the route handler receives `{}`, producing a "Failed to update profile" crash with no visible error.

## GET /api/user/me
Lives in `artifacts/api-server/src/routes/user.ts`, mounted at `/api/user/me`.
Used by the mobile Profile screen `useFocusEffect` to re-sync `isAdmin` and profile data on every screen focus without requiring a full sign-out/sign-in cycle.
Returns: `{ id, phone, fullName, lga, state, avatarUrl, role, approvalStatus, isOnboarded, isAdmin }`.

## isAdminPhone helper
Defined in BOTH `auth.ts` and `user.ts` (duplicated intentionally — no shared util module yet):
```ts
function isAdminPhone(phone: string): boolean {
  const ADMIN_10_DIGIT = ['8034365232', '8138269899'];
  const digits = phone.replace(/^\+?234/, '').replace(/^0/, '').replace(/\D/g, '');
  return ADMIN_10_DIGIT.includes(digits);
}
```
**Why:** Flexible match regardless of how the number was stored (E.164, local 08xxx, or 234xxx). Both `GET /me` and `POST /update-profile` call this and force `is_admin = true` in the DB + always return `isAdmin: true` in the JSON.

## Startup admin grant
`artifacts/api-server/src/index.ts` runs on every boot:
```sql
UPDATE users SET is_admin = true WHERE phone LIKE '%8138269899'
```
Idempotent — retroactively upgrades any pre-existing row.

## APK build history (recent)
| Version | versionCode | Build ID |
|---|---|---|
| 1.1.3 | 14 | e107ccd9-61ed-44e5-82f2-f17689cb8b26 |
| 1.1.4 | 15 | 7596ed70-4259-4b67-aa3f-e86c912a75ab |
