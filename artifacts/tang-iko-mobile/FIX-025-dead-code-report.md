# TANG FIX-025 RESULT

## Status
**PASS**

---

## Audit Summary

Full workspace scan performed for: `MOCK_`, `mock`, `seed`, `SEED_`, `fake`, `simulate`, `__DEV__`, `TODO`, `FIXME`, `placeholder`, `demo`, `sample`, `stub`, `hardcoded`, `legacy`, `roomName`, `participantIdentity`, `participantName`, `mockCallHistory`, `mockInterpreters`, `MOCK_CAPTIONS`, `MOCK_PARTICIPANTS`, `SEED_REQUESTS`, `isLiveKitAvailable`, `data:image`, `localhost/api`, `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_DOMAIN`, `base64: true`, `readAsStringAsync`, `isAdminPhone`, `ADMIN_10_DIGIT`.

Every candidate classified as A (Production), B (Web/Preview Only), C (Test/DEV), D (Dead/Deleted), or E (Legacy but still routed).

---

## Files Deleted

### `data/mockCallHistory.ts`
- **Deleted**
- Was an empty stub (`MOCK_CALL_HISTORY: CallLog[] = []`) with a comment "All call history is now loaded from the real backend"
- Still imported by `app/(tabs)/index.tsx` PatientDashboard for three zero-value stats (completedTotal, weekCalls, recentCalls)
- All three usages replaced with static `0` / `[]` — no data loss since array was empty
- Real call history uses `GET /api/calls/history` (loaded in the History tab)

### `data/mockInterpreters.ts`
- **Deleted**
- Contained `MOCK_INTERPRETERS` (6 fake interpreter profiles) and duplicate type definitions `ApprovalStatus` / `InterpreterCandidate`
- Zero import references anywhere in the codebase; grep confirmed no consumer
- Types are independently redefined locally in `app/admin/interpreters.tsx` which has always fetched real data from `GET /api/admin/interpreters`
- No functionality lost

---

## Files Modified

| File | What Changed |
|---|---|
| `app/(tabs)/index.tsx` | Removed `MOCK_CALL_HISTORY` import; added `CallLog` to existing `callTypes` import; replaced `applyRecentFilters()` function with direct `const recentCalls: CallLog[] = []`; replaced `MOCK_CALL_HISTORY.filter(…).length` stats with `0`; removed obsolete client-generated `roomName: \`tangiko_${Date.now()}\`` from navigation params |
| `data/mockRooms.ts` | Added JSDoc header explicitly marking this as "Go Live streaming feature preview data — NOT part of interpreter-call system" |
| `app/room/[id].tsx` | Added JSDoc header clarifying this is the Go Live streaming viewer (not a call route) and that preview data is intentionally local |
| `components/CallNotepadModal.tsx` | Improved two TODO comments: removed stale "(native build)" qualifier; reworded to correctly describe the outstanding DataChannel sync work |

---

## Mock Call History
**Deleted.** `data/mockCallHistory.ts` was an empty array stub with zero real data. Its only consumer (`PatientDashboard` stats) now shows `0` / empty — same as before since the array was already empty. Real call history is served by `GET /api/calls/history` and rendered in `app/(tabs)/history.tsx`.

---

## Mock Interpreters
**Deleted.** `data/mockInterpreters.ts` had zero import consumers. `app/admin/interpreters.tsx` defines its own local `ApprovalStatus` / `InterpreterCandidate` types and fetches from `GET /api/admin/interpreters` unconditionally.

---

## Seed Requests
**Clean.** `SEED_REQUESTS` has zero references in the codebase. The comment at `app/(tabs)/index.tsx:54` ("FIX-016: SEED_REQUESTS removed") is accurate history; no executable seed path remains. `InterpreterDashboard` fetches from `GET /api/emergency/my-offers`.

---

## Mock Captions
**Retained (B — Web/Preview Only).** `MOCK_CAPTIONS` in `services/liveKitClient.ts` is exported but only consumed by `components/LiveCaptionsOverlay.tsx` inside a guard block `if (!visible || isLiveKitAvailable()) return;` — meaning it runs exclusively when `isLiveKitAvailable()` is `false` (Expo Go / web). Native production builds never enter that branch. Comment improved to mark the preview-only boundary explicitly.

---

## Mock Participants
**Retained (B — Web/Preview Only).** `MOCK_PARTICIPANTS` in `services/liveKitClient.ts` is used by `app/call/room.tsx` only in the branch `!isLiveKitAvailable()` (line 950). The production branch at line 948 uses real `LiveKit RemoteParticipant[]`. No production path can reach mock participants. Existing comment block ("Present only so the call screen can show a UI preview in Expo Go") already documents this accurately.

---

## Legacy Call Routes

### `app/room/[id].tsx`
**Retained (B/E — Go Live streaming feature).** This route is navigated to by `components/RoomCard.tsx` (`router.push('/room/${room.id}')`) and registered in `app/_layout.tsx` Stack.Screen. It is the audience viewer for the Go Live / live-streaming product feature — completely separate from the interpreter-call system. Added JSDoc header making this distinction unmistakable. `SEED_MESSAGES` and simulated viewer count are preview-only features of this unfinished streaming product.

---

## Legacy Navigation Params

### `roomName: tangiko_${Date.now()}` — **Removed**
- Was passed in `PatientDashboard.handleFindInterpreter`'s `router.push` to `/call/room`
- `app/call/room.tsx` params type only declares `{ callId, participantName }` — `roomName` was silently ignored
- Removed from the navigation params; the backend is authoritative for LiveKit room naming via `tangiko-call-${callId}` (see `api-server/src/routes/calls.ts:1022`)

### `participantName` param — **Retained (A — Production)**
- `app/call/room.tsx` line 355 reads `params.participantName` as a display-name override; legitimate and used.

---

## LiveKit Platform Isolation
**Intact.** Static verification confirms:
- `services/liveKitGlobals.native.ts` — real LiveKit imports, resolved only on native
- `services/liveKitGlobals.web.ts` — no-op stub, no native import
- `services/liveKitComponents.native.ts` — real components, native only
- `services/liveKitComponents.web.ts` — no-op stubs, no native import
- `app/call/room.tsx` imports `from '@/services/liveKitComponents'` and `from '@/services/liveKitGlobals'` — platform resolution handled by Metro/bundler file extensions

No native LiveKit packages enter the web bundle. FIX-008B isolation preserved.

---

## Auth / DEV Bypasses
**Retained (C — DEV/TEST).** `__DEV__`, `123456` OTP bypass, and `IS_DEV_OR_SIM = __DEV__ || Platform.OS === 'web'` in `app/auth/phone-login.tsx` and `app/auth/verify-otp.tsx` are correctly guarded. The backend accepts `123456` only when `NODE_ENV !== 'production'` (FIX-022). Production builds compiled with `NODE_ENV=production` cannot use this path.

`__DEV__` usage in `app/_layout.tsx` and `components/ErrorFallback.tsx` is React Native's standard dev-mode error display — correct and intentional.

---

## Admin Hardcoding
**Clean.** Zero references to `isAdminPhone`, `ADMIN_10_DIGIT`, or any hardcoded admin phone. Comment in `app/admin/interpreters.tsx:96` ("The `__DEV__` stub was removed in FIX-020") is accurate history. Admin privilege is database-authoritative via `is_admin` column + `requireAdmin` middleware.

---

## API URL Cleanup
**Retained as-is.** `services/apiClient.ts`: `BASE_URL = _origin ? \`${_origin}/api\` : 'https://localhost/api'` — the localhost fallback is a legitimate dev warning path. `services/authApi.ts` logs an error when `EXPO_PUBLIC_DOMAIN` is missing in non-production builds. This is correct configuration-validation behavior, not dead code. `EXPO_PUBLIC_DOMAIN` is the canonical single source for production API base URL (baked via `eas.json build.env`).

---

## Dead API Helpers
**None found.** All exported functions in `authApi.ts`, `callApi.ts`, `bookingApi.ts`, `emergencyApi.ts`, `adminApi.ts`, `transcriptApi.ts`, `apiClient.ts` have at least one consumer. No removal performed.

---

## Dead Components
**None found.** All components in `components/` are imported by at least one route file or another component. `RoomCard.tsx` is used in the Go Live feature (tabs index or future discovery screen). `CallNotepadModal.tsx`, `ParticipantListSheet.tsx`, `LiveCaptionsOverlay.tsx`, `PreCallModal.tsx`, `ContactPickerModal.tsx`, `InterpreterCallCard.tsx`, `ErrorFallback.tsx`, `LiveBadge.tsx`, `StarRating.tsx` all have consumers.

---

## Backend Dead Routes
**None removed.** All mounted routes serve active mobile clients. Backward compatibility with installed builds takes priority. The dev stub token path in `calls.ts` lines 1025–1031 is a properly guarded `NODE_ENV !== 'production'` branch.

---

## Database Seed Logic

### `SEED_INTERPRETERS` in `api-server/src/routes/interpreters.ts`
**Retained (A — FK Scaffolding).** These 3 seed rows are upserted into the shadow `interpreters` table on startup. They exist solely to satisfy the `bookings.interpreter_id → interpreters.id` foreign key for legacy bookings. They are never returned by `GET /api/interpreter/available` (only `users` table interpreter records with `role='interpreter'` and `approval_status='approved'` are returned). Removing them would break booking inserts that reference these IDs.

---

## Shadow Interpreter Table
**Retained.** The legacy `interpreters` shadow table (TEXT primary key) is kept because `bookings.interpreter_id` foreign-keys to it. Schema cleanup (migrating the FK to point at `users.id`) is a future migration task beyond FIX-025 scope.

---

## Legacy Avatar Compatibility
**Retained (A — Backward compat).** `api-server/src/services/avatarStorage.ts:107`: `if (avatarUrl.startsWith('data:')) return;` — preserves read-rendering compatibility for any users whose rows still contain base64 avatar strings from before FIX-023. Production writes now go to GCS object storage only.

---

## Obsolete Base64 Writes
**Already clean.** Grep found zero occurrences of `base64: true`, `readAsStringAsync(…base64)`, or old base64 write logic in mobile production code. FIX-023 already removed the write path. Legacy read compatibility retained above is the only remaining base64 reference.

---

## Dependencies Removed
**None.** No packages removed. All dependencies have at least one live consumer. LiveKit, FCM/notification, and Expo plugin packages explicitly retained per Parts 25–26.

---

## TODO/FIXME Cleanup

| Location | Action |
|---|---|
| `components/CallNotepadModal.tsx` lines 65, 73 | Improved wording: removed "(native build)" qualifier; reworded to accurately describe outstanding DataChannel shared-notepad work |
| All other TODOs | Audited — all are genuine outstanding work items, not completed tasks. Retained as-is. |

---

## Production Mock Fallback Test

Verified by code inspection: every production screen has an error state and an empty state. None fall back to mock data on API failure:

- PatientDashboard: `recentCalls` is now a hard `[]` (no mock fallback)
- History tab: errors show retry banner; empty shows "No calls yet"
- Emergency/GoLive: errors surface in UI; no fake emergency created
- Admin dashboard: error banner + retry
- Transcripts: error state + retry

---

## Real Data Verification

| Screen | Data Source |
|---|---|
| Contacts | `GET /api/contacts` (real) |
| Call initiation | `POST /api/calls` → LiveKit token (real) |
| Call History | `GET /api/calls/history` (real) |
| Live Captions | LiveKit `RoomEvent.TranscriptionReceived` / STT agent (real native) |
| Transcripts | `GET /api/transcripts` (real) |
| Emergency dispatch | `GET /api/emergency/my-offers`, `POST /api/emergency/accept` (real) |
| Interpreter offers | `GET /api/interpreter` (real) |
| Bookings | `GET /api/bookings/my`, `POST /api/bookings` (real) |
| Admin | `GET /api/admin/interpreters`, `GET /api/admin/metrics` (real) |
| Profile avatar | Object storage (GCS via Replit sidecar) (real) |

---

## Security Regression Check
**Intact.** Verified:
- `requireAuth` middleware in all protected routes
- `requireAdmin` middleware on admin routes
- Refresh token rotation + session revocation in `POST /api/auth/refresh` and `POST /api/auth/logout`
- OTP production protection: `NODE_ENV !== 'production'` guard on `123456` bypass
- Rate limiting (Helmet, CORS allowlist) unchanged
- UUID guards on all UUID parameters

---

## Web Preview
`expo-image-manipulator` web bundle error is **pre-existing from FIX-023** (native-only package used in `profile.tsx` for avatar resizing, present before FIX-025). FIX-025 made no changes to `profile.tsx` or any package dependencies. This is a known limitation of the avatar feature on web. No new resolution errors introduced.

---

## Backend Boot
✅ API server starts clean: `Server listening port: 8080, nodeEnv: "development"`. Environment validation passes. No missing imports. No deleted route errors.

---

## API Server TypeScript
✅ **0 errors**

## Mobile TypeScript
✅ **0 errors**

## Transcription Agent TypeScript
✅ **0 errors**

## Expo Doctor
✅ **18/18 checks passed. No issues detected.**

---

## NEW APK REQUIRED
**YES** — `app/(tabs)/index.tsx` changed (removed obsolete `roomName` param from navigation, replaced mock data references). The change is cosmetic/correctness-only (the param was already ignored by room.tsx and the stats were already 0), but a new OTA update is appropriate before production E2E testing.

## EAS Update
**YES** — Ship as an OTA update; no new native modules added so no full store build required.

## Backend Republish
**NO** — No backend changes made in FIX-025.

---

## Remaining Intentionally-Retained Legacy Items

| Item | Classification | Reason Retained |
|---|---|---|
| `data/mockRooms.ts` | B — Preview only | Go Live streaming feature; only used by `app/room/[id].tsx` which is navigated from `RoomCard`. Not part of call system. |
| `app/room/[id].tsx` + `SEED_MESSAGES` | B/E — Streaming feature | Go Live viewer. Has valid navigation from RoomCard. Preview data is intentional while streaming backend is in development. |
| `MOCK_PARTICIPANTS` in `liveKitClient.ts` | B — Preview only | Guarded by `!isLiveKitAvailable()`; Expo Go / web UI preview only. Native builds never reach this code. |
| `MOCK_CAPTIONS` in `liveKitClient.ts` | B — Preview only | Same guard as above. Only cycles through preview captions in Expo Go / web. |
| `isLiveKitAvailable()` | A — Production | Platform guard used in 10+ places in `call/room.tsx` and `LiveCaptionsOverlay.tsx` to separate native vs web behavior. Essential. |
| `SEED_INTERPRETERS` (backend) | A — FK Scaffolding | Shadow table FK requirement for bookings. Documented in `src/routes/interpreters.ts`. |
| `dev_stub_token` (backend calls.ts) | C — DEV only | Properly guarded: `if (process.env.NODE_ENV !== 'production')`. Production returns 503 when LiveKit credentials are missing. |
| `__DEV__` OTP bypass | C — DEV only | `IS_DEV_OR_SIM = __DEV__ \|\| Platform.OS === 'web'`. Backend also guards with `NODE_ENV !== 'production'`. |
| Legacy base64 avatar read in `avatarStorage.ts` | A — Backward compat | Users with old base64 rows must still see their avatar. Writes are object-storage-only. |
| `localhost/api` fallback in `apiClient.ts` | C — DEV warning | Intentional dev-time configuration error; `authApi.ts` logs an error when `EXPO_PUBLIC_DOMAIN` is missing. |

---

STOP. FIX-026 not begun.
