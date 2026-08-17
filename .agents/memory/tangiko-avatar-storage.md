---
name: TangIKO avatar storage
description: FIX-023 — avatar upload architecture using Replit Object Storage (GCS). Replaces base64-in-JSON with multipart upload to GCS.
---

## Architecture

- **Service:** `artifacts/api-server/src/services/avatarStorage.ts`
  - GCS client uses Replit sidecar at `http://127.0.0.1:1106` (external_account credentials, no manual API keys)
  - `uploadAvatarToStorage(userId, buffer, mimeType)` → uploads, calls `file.makePublic()`, returns public GCS URL
  - `deleteAvatarIfOwned(url)` → only deletes if URL starts with `https://storage.googleapis.com/<bucketId>/avatars/`; silently skips base64 URLs, external URLs, wrong bucket
  - GCS path: `avatars/<userId>/<uuid>.<ext>` — client cannot control path (derived from JWT userId only)
  - Public URL format: `https://storage.googleapis.com/<DEFAULT_OBJECT_STORAGE_BUCKET_ID>/avatars/<userId>/<uuid>.<ext>`

- **Endpoint:** `POST /api/user/avatar` (in `src/routes/user.ts`)
  - `requireAuth` → multer memory storage 2 MB limit → MIME type check (jpeg/png/webp) → GCS upload → DB UPDATE → cleanup old object
  - Multer errors handled via callback-style middleware (`runAvatarUpload`): LIMIT_FILE_SIZE → 415 → 413; fileFilter rejection → 415
  - If GCS upload fails → 500, DB unchanged
  - If DB update fails → 500, attempt GCS orphan cleanup (non-fatal)
  - Old object deleted only AFTER successful DB commit (non-fatal)

- **Removed:** `avatarUrl` field removed from `UpdateProfileSchema` in `update-profile` endpoint — backend no longer accepts base64 via JSON

- **Body limit:** Global Express body limit reduced from 10 MB to 1 MB (avatars no longer go through JSON body)

## Mobile

- `expo-image-manipulator@~14.0.8` — must install via `npx expo install` (not `pnpm add`) to get SDK-54-compatible version; `pnpm add` installs v57 which fails expo-doctor
- `uploadAvatar(imageUri)` in `authApi.ts` — uses `authedFetch` with FormData (no Content-Type header set manually — RN sets multipart boundary automatically)
- `profile.tsx` flow: pick (no base64) → `manipulateAsync(uri, [{resize:{width:512,height:512}}], {compress:0.7, format:JPEG})` → optimistic show local URI → `uploadAvatar()` → persist GCS URL in session
- Rollback on failure: revert `localAvatarUri` + `avatarDataUrl` to previous values; `data:` URLs map to `null` for `localAvatarUri`

## Backward compatibility

- Existing `data:image/` avatar URLs in `users.avatar_url` still render — mobile `Image` component handles both data: and https: URIs
- No DB migration needed for legacy base64 avatars
- `deleteAvatarIfOwned()` skips them (startsWith `data:` guard)

**Why:**
Replit Object Storage (GCS-backed) was the correct fit — already provisioned, no extra credentials, sidecar handles auth.
Base64-in-JSON was causing 8 MB payloads, high memory pressure, and security surface (8 MB body limit).
`makePublic()` on GCS objects avoids backend proxy overhead for avatar display in React Native Image.
