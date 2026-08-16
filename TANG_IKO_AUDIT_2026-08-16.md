# Tang Ikô — Full Project Audit
**Date:** 2026-08-16  
**Auditor:** Replit Agent (read-only; no files were modified)  
**App Version:** 1.1.5 (versionCode 16)  
**Scope:** Full monorepo — mobile (Expo), API server (Express), shared DB schema

---

## Table of Contents
1. [Project Overview](#1-project-overview)
2. [Repository & Monorepo Structure](#2-repository--monorepo-structure)
3. [Mobile App — Entry Points & Navigation](#3-mobile-app--entry-points--navigation)
4. [Authentication Flow](#4-authentication-flow)
5. [Role System](#5-role-system)
6. [Dashboard Screens](#6-dashboard-screens)
7. [Call / Video Feature](#7-call--video-feature)
8. [LiveKit Integration](#8-livekit-integration)
9. [Emergency Dispatch Feature](#9-emergency-dispatch-feature)
10. [Contacts Feature](#10-contacts-feature)
11. [Booking Feature](#11-booking-feature)
12. [Call History Feature](#12-call-history-feature)
13. [Admin Panel](#13-admin-panel)
14. [Profile & Avatar](#14-profile--avatar)
15. [Settings & Theme System](#15-settings--theme-system)
16. [Storage & Session Management](#16-storage--session-management)
17. [Backend — Express API Server](#17-backend--express-api-server)
18. [Database Schema & Migrations](#18-database-schema--migrations)
19. [Environment Variables & Configuration](#19-environment-variables--configuration)
20. [Error Handling & Logging](#20-error-handling--logging)
21. [Security Audit](#21-security-audit)
22. [Code Quality & Duplication](#22-code-quality--duplication)
23. [Build Health — expo-doctor](#23-build-health--expo-doctor)
24. [TypeScript Diagnostics — tsc --noEmit](#24-typescript-diagnostics--tsc---noemit)
25. [EAS Build Configuration](#25-eas-build-configuration)
26. [Accessibility](#26-accessibility)
27. [Known Mock / Stub Data vs Real Data](#27-known-mock--stub-data-vs-real-data)
28. [Prioritised Remediation Checklist](#28-prioritised-remediation-checklist)

---

## 1. Project Overview

**Tang Ikô** is a Nigerian sign-language interpreter dispatch and communication app targeting deaf, deafblind, and hard-of-hearing users in Akwa Ibom State.

**Core user roles:** Patient · Interpreter · Caregiver · Medical Professional · Educator  
**Core features:** Phone OTP auth → role onboarding → role-aware dashboard → audio/video calls (LiveKit) · emergency interpreter dispatch (GPS) · booking · contacts · admin panel

**Live production domain:** `https://mobiles.tangiko.com`  
**EAS Project ID:** `31195a10-e3b3-4090-8a21-3e12743a53f1`  
**EAS Owner slug:** `tangiko007s-team`  
**Latest APK build ID:** `49619920-3ced-4faa-88ee-eecc5d5d0df4`  
APK URL: `https://expo.dev/artifacts/eas/eE112xMpWVZpeKJzhMZ47Wp-KVCUmZDte721WIt-0w0.apk`

---

## 2. Repository & Monorepo Structure

**Type:** pnpm workspace monorepo

```
/
├── artifacts/
│   ├── tang-iko-mobile/     Expo 54 / React Native 0.81.5 / React 19 (expo-router v6)
│   ├── api-server/          Express 5 + Drizzle ORM (raw SQL used instead)
│   └── mockup-sandbox/      Component preview server (design only)
├── lib/
│   └── db/src/schema/       Drizzle schema (decorative — not used for migrations)
└── pnpm-workspace.yaml
```

**Configured EAS/Expo workflows:**
- `artifacts/tang-iko-mobile: expo` → `pnpm --filter @workspace/tang-iko-mobile run dev`
- `artifacts/api-server: API Server` → `pnpm --filter @workspace/api-server run dev`

**Key package versions:**
| Package | Version |
|---------|---------|
| Expo SDK | ~54 |
| React Native | 0.81.5 |
| React | 19.1.0 |
| expo-router | ~6 |
| TanStack Query | v5 |
| Pino (backend) | latest |
| Drizzle ORM | latest |

---

## 3. Mobile App — Entry Points & Navigation

**File:** `app/_layout.tsx`

**Boot sequence:**
1. `RootErrorBoundary` wraps everything
2. Frame-1 Hermes guard prevents double-render
3. `SplashGate` (custom splash logic)
4. `AuthGate` — checks session; redirects to `auth/phone-login` if unauthenticated

**Router:** expo-router v6 (file-based routing). Tabs defined in `app/(tabs)/_layout.tsx`.

**5 visible tabs:**
| Tab | Route | Notes |
|-----|-------|-------|
| Dashboard | `(tabs)/index` | Role-aware; differs for Interpreter vs all other roles |
| Contacts | `(tabs)/contacts` | Real API |
| Emergency | `(tabs)/golive` | Real API + GPS |
| Profile | `(tabs)/profile` | Real API + avatar upload |
| Settings | `(tabs)/settings` | Persisted theme picker |

**Hidden tab (href: null):** `(tabs)/history` — exists but is not reachable from the tab bar by design.

**Extra routes (not tabs):**
- `auth/phone-login`, `auth/verify-otp`, `auth/role-selection`, `auth/pending-approval`
- `call/room` — current call UI
- `room/[id]` — appears to be a legacy/parallel call route (possibly dead)
- `admin/interpreters` — admin panel (whitelisted; no tab)
- `book-interpreter` — booking screen (whitelisted; no tab)
- `+not-found` — 404 handler

**⚠️ Issue:** `app/room/[id].tsx` coexists with `app/call/room.tsx`. It is unclear which is canonical. The legacy route should be audited and removed if unused.

---

## 4. Authentication Flow

**Files:** `app/auth/phone-login.tsx`, `app/auth/verify-otp.tsx`, `app/auth/role-selection.tsx`, `app/auth/pending-approval.tsx`, `artifacts/api-server/src/routes/auth.ts`

### 4.1 OTP send
- Country-code picker: +234 (default), +1, +44, +49, +33, +27
- `POST /api/auth/send-otp` → Twilio Verify
- Dev fallback code: `123456` (backend side; `__DEV__` hint shown on-screen)

### 4.2 OTP verify
- 6-box input; auto-submits on last digit
- Resend with 2-minute countdown
- On success: new users → `role-selection`; returning users → `tabs`
- Backend: `POST /api/auth/verify-otp` → Twilio → `upsertUser()` → sign JWT

### 4.3 Role onboarding (`role-selection.tsx`)
- 5 roles selectable
- LGA dropdown: 31 Akwa Ibom LGAs only (state is hardcoded — not configurable)
- `saveProfile` → `POST /api/user/profile`
- **⚠️ SILENT FAILURE:** If backend `saveProfile` fails, the catch block only logs a warning. The user's session is saved locally with data that may not be persisted to the database. The user will see the app as if onboarding succeeded.

### 4.4 Pending approval gate (`pending-approval.tsx`)
- Shown when interpreter's `approvalStatus !== 'approved'`
- "Check Status" button: **⚠️ CRITICAL** — in production, shows an `Alert` saying "still pending." It does NOT re-fetch from the backend. The only path out of this screen in production is a hard app restart.
- Dev shortcut correctly simulates approval.
- **TypeScript error:** `saveSession` is referenced but not in scope (TSC reports `TS2304: Cannot find name 'saveSession'`).

### 4.5 Token lifecycle
- `accessToken` expires in 30 days (hard-coded in `auth.ts`)
- `refreshToken` is stored in `authStorage` but **never consumed** — no refresh logic anywhere in the codebase
- When the access token expires, `requireAuth` returns 401; the app silently fails API calls with no logout or re-auth prompt

---

## 5. Role System

**Roles:** `patient` · `interpreter` · `caregiver` · `medical_professional` · `educator`  
**Admin:** not a role — it is a boolean flag (`is_admin`) on the `users` table, set for specific phone numbers via `isAdminPhone()` helper

**`isAdminPhone()` location:** Defined identically in BOTH `routes/auth.ts` and `routes/user.ts`.  
**⚠️ Duplication:** Any change to admin phone numbers must be made in two places.

**Admin phone logic:**
- Hardcoded phone suffix check (`endsWith('8138269899')`)
- `index.ts` runs a super-admin SQL `UPDATE` on startup to force `is_admin = true` for this number

**Interpreter approval states:** `pending_approval` · `approved` · `rejected`  
Stored in `users.interpreter_status` column.

---

## 6. Dashboard Screens

**File:** `app/(tabs)/index.tsx` (848 lines)

### 6.1 Interpreter Dashboard
- Renders a call-request queue
- Queue data comes from `SEED_REQUESTS` — **hardcoded static mock data** in the file
- There is no real-time or polled backend endpoint feeding this queue
- Accept/decline buttons: no backend call observed

### 6.2 Patient/other-role Dashboard
- Shows recent contacts (real API)
- Shows upcoming bookings (real API via `getMyBookings`)
- Renders a call-history section from `MOCK_CALL_HISTORY` — always an empty array
- Filter/tab UI for call history is fully built but displays nothing

**⚠️ File size warning:** 848 lines. Recommend splitting into `InterpreterDashboard` and `PatientDashboard` sub-components.

---

## 7. Call / Video Feature

**File:** `app/call/room.tsx`, `services/liveKitClient.ts`

### 7.1 Call initiation flow
1. Contact screen's Audio/Video button → `router.push('/call/room', { params })`
2. `room.tsx` calls `isLiveKitAvailable()` (from `liveKitClient.ts`)
3. **⚠️ CRITICAL:** `isLiveKitAvailable()` is **hardcoded `return false`** — always falls back to mock mode

### 7.2 Mock mode (current production behaviour)
- Displays `MOCK_PARTICIPANTS` (static array)
- Displays `MOCK_CAPTIONS` (static array, NSL-themed captions)
- Fake timer counts up
- No audio, no video, no network connection of any kind

### 7.3 Token fetch path
- `fetchCallToken()` detects `!isLiveKitAvailable()` → returns a dev stub object without calling the backend
- `POST /api/calls/token` backend route exists and generates a real LiveKit JWT when credentials are present — but it is never reached in the current mobile build

### 7.4 Real LiveKit wiring (TODO state)
- `@livekit/react-native` is **not installed** (`package.json` does not list it)
- Multiple `// TODO (native build)` comments throughout `room.tsx`
- `SL_VIDEO_CONFIG` (30fps / 1.5Mbps, NSL-optimised) is defined but never applied
- **Summary:** The video call feature is entirely non-functional in all builds, including production APKs.

---

## 8. LiveKit Integration

**File:** `services/liveKitClient.ts`

**Backend credentials:** `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_URL` are available as workspace secrets and are used in `routes/calls.ts` to generate tokens. The backend side is working.

**Mobile-side blockers:**
1. `isLiveKitAvailable()` returns `false` unconditionally
2. `@livekit/react-native` not installed
3. The env var used in `liveKitClient.ts` for the API URL is `EXPO_PUBLIC_API_URL` — **different from** `EXPO_PUBLIC_DOMAIN` used everywhere else in the app. In all EAS builds, `EXPO_PUBLIC_API_URL` is not set in `eas.json`, so it will be `undefined`.

**Fix path:**
1. Install `@livekit/react-native` + native peer deps
2. Set `EXPO_PUBLIC_API_URL` in `eas.json` (or unify the variable name)
3. Remove the `return false` stub and wire real SDK

---

## 9. Emergency Dispatch Feature

**File:** `app/(tabs)/golive.tsx`, `artifacts/api-server/src/routes/emergency.ts`

**Mobile flow:**
1. GPS coords fetched best-effort (`expo-location`); proceeds even if denied
2. `POST /api/emergency/request-interpreter` with location + description + priority
3. Animated 4-step status sequence plays after submission

**Backend behaviour:**
- Inserts row into `emergency_requests` table (UUID PK, timestamp, coords, status `'pending'`)
- **⚠️ No actual dispatch mechanism** — no SMS, no push notification, no interpreter notification. The record is written to the database and nothing else happens.
- No endpoint to poll or update request status

**State machine gap:** The animated steps (`Searching` → `Matched` → `Connecting` → `En Route`) are purely cosmetic. No interpreter is ever notified. Status never updates in real time.

---

## 10. Contacts Feature

**File:** `app/(tabs)/contacts.tsx`, `artifacts/api-server/src/routes/contacts.ts`

**Status: Real API — mostly correct**

- `GET /api/contacts` — returns contacts owned by the authenticated user
- `POST /api/contacts/add` — searches users table by phone (E.164 or without +), adds row
- `DELETE /api/contacts/:id` — deletes a single contact

**⚠️ Schema issue:** `contacts.owner_id` is defined as `TEXT NOT NULL` but there is no foreign-key constraint to `users.id`. If a user is deleted, their contacts are not cascade-deleted; orphaned rows accumulate.

**UX:** Audio/Video call buttons on each contact card. Both route to `/call/room` (which falls back to mock). The feature appears real but calls do nothing (see §7).

---

## 11. Booking Feature

**Files:** `app/book-interpreter.tsx` (1009 lines), `services/bookingApi.ts`, `artifacts/api-server/src/routes/bookings.ts`, `routes/interpreters.ts`

**Status: Partially real**

### What works
- `GET /api/interpreters/available` → returns list (5 seeded interpreters)
- `POST /api/bookings/create` → inserts into `bookings` table; returns booking ID
- Confirmation overlay displays on success

### What is broken / incomplete
- **Date/time filtering is ignored:** `interpreters.ts` accepts `date`, `startTime`, `duration` query params but ignores them entirely — returns all interpreters regardless
- **5 seed interpreters** are upserted on every server start (not real registered interpreters)
- **`getMyBookings()`** exists in `bookingApi.ts` and backend responds correctly, but **no screen calls it** — users cannot see their own booking history anywhere in the app
- **TypeScript error in `book-interpreter.tsx` line 480:** `router.replace("/(tabs)/")` — route string `"/(tabs)/"` is not assignable to the strict typed route union (`TS2345`)
- **File size:** 1009 lines — largest file in the project. Recommend splitting form, confirmation, and date-picker into sub-components.

---

## 12. Call History Feature

**Files:** `app/(tabs)/history.tsx`, `data/mockCallHistory.ts`

**Status: Non-functional (intentionally stubbed)**

- `MOCK_CALL_HISTORY` is defined as an empty array with a comment: *"kept as canonical empty seed"*
- `history.tsx` reads from this array; filter/search/rating UI is complete but displays nothing
- The History tab is hidden (`href: null`) from the tab bar — users cannot reach it via normal navigation
- **No backend endpoint** stores or retrieves call records. `routes/calls.ts` only generates tokens; it does not log call events.
- Rating saves are in-memory only (lost on app restart)

---

## 13. Admin Panel

**File:** `app/admin/interpreters.tsx` (727 lines)

The admin panel has two tabs:

### Tab 1: Interpreter Approval
| Aspect | Reality |
|--------|---------|
| Initial data source | `MOCK_INTERPRETERS` static array (6 hardcoded names) |
| Backend load | **Never called on mount** |
| Approve action | Calls `POST /api/admin/approve-interpreter` (real backend) |
| Reject action | Calls `POST /api/admin/reject-interpreter` (real backend) |
| **Net effect** | Admins see fake names; approvals/rejections affect the real DB but are applied to non-existent users |

### Tab 2: User Role Management
| Aspect | Reality |
|--------|---------|
| In `__DEV__` | Uses mock user array — real users never visible |
| In production | Calls `GET /api/admin/users` (real backend) |
| Toggle role | Calls `POST /api/admin/toggle-role` (real backend) |

**⚠️ CRITICAL (Tab 1):** The interpreter approval workflow is broken at the UI layer. The admin never sees real pending interpreters. Approvals hit the backend but reference mock IDs (`'i1'`, `'i2'`, etc.) that do not correspond to real user UUIDs.

---

## 14. Profile & Avatar

**File:** `app/(tabs)/profile.tsx`

- Avatar: `expo-image-picker` at quality 0.4 → base64 → `POST /api/user/update-profile`
- Backend body limit was raised to `50mb` in `app.ts` (was 10mb per memory; current audit found 50mb)
- `useFocusEffect` re-fetches `/api/user/me` on every tab focus in production
- **⚠️ Dev skip:** `useFocusEffect` is guarded by `if (__DEV__) return` — profile does not refresh in dev builds; `isAdmin` status will not update during development
- Edit Profile modal patches fields via `COALESCE` update (backend correctly merges only provided fields)

---

## 15. Settings & Theme System

**Files:** `app/(tabs)/settings.tsx`, `context/ThemeContext.tsx`, `constants/colors.ts`, `hooks/useColors.ts`

**Themes:** `dark` · `light` · `system` · `deafblind`

**DEAFBLIND palette:**
- Background: `#000000` (black)
- Accent: `#FFFF00` (yellow)
- Min touch target: 56pt (vs standard 44pt)

**Brand colours:** `#008A44` (green), `#F36F21` (orange)

**Persistence:** Theme choice stored via `authStorage` (AsyncStorage / SecureStore) — persists across sessions.

**`system` resolution:** Delegates to device `useColorScheme()` at runtime.

**`isHighContrast`:** Exposed from `ThemeContext`; component code can adapt layout for the deafblind mode.

**Status:** Fully functional. No issues found.

---

## 16. Storage & Session Management

**File:** `services/authStorage.ts`

**Hybrid storage strategy:**

| Platform | Primary | Fallback |
|----------|---------|---------|
| Android | AsyncStorage | In-memory |
| iOS | SecureStore | AsyncStorage → In-memory |
| Web | AsyncStorage | In-memory |

**Stored keys:**
- `session` — `{ userId, phone, accessToken, refreshToken, role, interpreterStatus, isAdmin, displayName, avatarBase64 }`
- `displayTheme` — one of the 4 theme strings

**⚠️ Token refresh:** `refreshToken` is stored but there is no code anywhere that uses it. When `accessToken` expires (30-day TTL), backend returns 401 and the user receives no feedback — API calls silently fail.

**⚠️ No auto-logout on 401:** No global interceptor catches 401 responses and triggers re-authentication. The user remains on the home screen with a stale session.

---

## 17. Backend — Express API Server

**Files:** `artifacts/api-server/src/`

### 17.1 Server setup (`app.ts`, `index.ts`)
- Framework: Express (v5 implied by project standards)
- Body limit: `50mb` (configured for base64 avatar uploads)
- CORS: enabled globally (no explicit origin whitelist observed)
- Logging: `pino-http` (structured JSON)
- Port: reads `PORT` env var

### 17.2 Routes
| Route | Method | Auth | Notes |
|-------|--------|------|-------|
| `/api/auth/send-otp` | POST | none | Twilio Verify; dev fallback `123456` |
| `/api/auth/verify-otp` | POST | none | Issues JWT on success |
| `/api/user/me` | GET | JWT | Returns full user record |
| `/api/user/profile` | POST | JWT | Onboarding upsert |
| `/api/user/update-profile` | POST | JWT | COALESCE patch |
| `/api/admin/users` | GET | JWT + admin | All users |
| `/api/admin/toggle-role` | POST | JWT + admin | Change role |
| `/api/admin/approve-interpreter` | POST | JWT + admin | Sets status `approved` |
| `/api/admin/reject-interpreter` | POST | JWT + admin | Sets status `rejected` |
| `/api/interpreters/available` | GET | JWT | Returns all 5 seeds (ignores date/time params) |
| `/api/contacts` | GET | JWT | User's contacts |
| `/api/contacts/add` | POST | JWT | Phone lookup + insert |
| `/api/contacts/:id` | DELETE | JWT | Owns check + delete |
| `/api/emergency/request-interpreter` | POST | JWT | Inserts row; no dispatch |
| `/api/calls/token` | POST | JWT | LiveKit JWT (real when creds present) |
| `/api/bookings/create` | POST | JWT | Inserts booking |
| `/api/bookings/my-bookings` | GET | JWT | Returns user's bookings |
| `/api/health` | GET | none | Health check |

### 17.3 Middleware
- `requireAuth`: verifies Bearer JWT via `JWT_SECRET`, attaches `{ userId, phone }` to `req.user`
- `requireAdmin`: additional DB check for `is_admin = true`

### 17.4 Database pattern
- All routes use raw SQL (`pg` client or similar) — NOT Drizzle ORM at runtime
- Lazy table creation: each route bootstraps its own table if missing (`CREATE TABLE IF NOT EXISTS`)
- No migration runner; no version tracking

---

## 18. Database Schema & Migrations

**File:** `lib/db/src/schema/index.ts`

**Tables defined in Drizzle schema (decorative only):**
- `users` — id (text/uuid), phone, display_name, role, interpreter_status, is_admin, lga, avatar_base64, created_at
- `emergency_requests` — id (text/uuid), user_id, coords, description, priority, status, created_at
- `interpreters` — id, name, phone, languages, is_available
- `bookings` — id, interpreter_id, user_id, service_type, language, scheduled_at, duration_minutes, status

**⚠️ Schema / runtime mismatch:**
- Drizzle schema declares `users.id` as `text` PK, but runtime SQL inserts UUIDs via `gen_random_uuid()`
- `bookings.id` is `text` in schema but raw SQL uses `UUID` type
- The schema is **not used for migrations** — it is documentation only
- There is no migration runner (no Drizzle `drizzle-kit`, no Flyway, no custom script)
- Table creation happens lazily per route; production database state depends on which routes have been hit

**⚠️ Missing FK constraints:**
- `contacts.owner_id` is TEXT, no FK to `users.id`
- `bookings.user_id` / `interpreter_id` — FK enforcement not confirmed in raw SQL
- No cascade-delete anywhere

---

## 19. Environment Variables & Configuration

### Mobile (`eas.json` + `app.json`)

| Variable | Set in EAS | Used by | Notes |
|----------|-----------|---------|-------|
| `EXPO_PUBLIC_DOMAIN` | ✅ `https://mobiles.tangiko.com` (both profiles) | `authApi.ts`, `bookingApi.ts`, `contacts.tsx`, `admin/interpreters.tsx` | Correct |
| `EXPO_PUBLIC_API_URL` | ❌ Not set | `liveKitClient.ts` | Will be `undefined` in all builds |

**⚠️ Variable name split:** Two different env var names are used for the same concept (backend domain). `liveKitClient.ts` uses `EXPO_PUBLIC_API_URL`; everything else uses `EXPO_PUBLIC_DOMAIN`. This causes the LiveKit token fetch to point to `undefined` even if `isLiveKitAvailable()` were fixed.

### Backend (Workspace Secrets)
| Secret | Status | Used by |
|--------|--------|---------|
| `JWT_SECRET` | ✅ Available | `requireAuth`, `signJwt` |
| `SESSION_SECRET` | ✅ Available | (likely express-session, if used) |
| `TWILIO_ACCOUNT_SID` | ✅ Available | OTP send/verify |
| `TWILIO_AUTH_TOKEN` | ✅ Available | OTP send/verify |
| `TWILIO_VERIFY_SERVICE_SID` | ✅ Available | OTP send/verify |
| `LIVEKIT_API_KEY` | ✅ Available | `routes/calls.ts` token generation |
| `LIVEKIT_API_SECRET` | ✅ Available | `routes/calls.ts` token generation |
| `LIVEKIT_URL` | ✅ Available | `routes/calls.ts` token generation |
| `EXPO_TOKEN` | ✅ Available | EAS CLI auth |

---

## 20. Error Handling & Logging

### Mobile
- `RootErrorBoundary` in `_layout.tsx` catches unhandled render errors
- Individual screens use try/catch with `Alert.alert()` for user-facing errors
- **⚠️ Silent failures:** `role-selection.tsx` silently swallows backend errors; `pending-approval.tsx` "check status" is a no-op
- No global 401 interceptor; no automatic re-auth on token expiry
- TanStack Query v5 used for some queries; error states handled per-query

### Backend
- Pino logger via `pino-http` — structured JSON logs on every request
- Route errors: most use try/catch → `res.status(500).json({ error: '...' })`
- No global Express error middleware observed (unhandled route errors may bubble to Express default handler)
- No request ID propagation for tracing across services

---

## 21. Security Audit

### ✅ Positive findings
- JWT verification in middleware; tokens signed with `JWT_SECRET` secret
- Admin check is a DB query (not just a JWT claim) — cannot be forged
- Twilio Verify used for OTP — not rolling your own crypto
- Secrets managed via Replit secrets (not committed to source)
- Avatar upload size-limited (50mb is generous but bounded)

### ⚠️ Issues

**HIGH**
- **No CORS origin whitelist** — `cors()` is applied globally without an explicit `origin` list. Any origin can make credentialed requests to the API.
- **Dev OTP code `123456`** is active in the deployed backend whenever `NODE_ENV !== 'production'` (need to verify the condition). If the production server runs with `NODE_ENV` unset, `123456` bypasses Twilio entirely.
- **Token expiry with no refresh** — 30-day JWTs with no rotation path. A stolen token is valid for 30 days.

**MEDIUM**
- `isAdminPhone()` is a phone-suffix check — any phone number ending in `8138269899` will be treated as admin (unlikely but a design smell)
- `contacts.owner_id` has no FK — a user could theoretically manipulate contact ownership if the DELETE endpoint doesn't verify ownership (need to confirm ownership check in `routes/contacts.ts`)
- `base64` avatar stored directly in the `users` table — large payloads in a relational DB column; should use object/blob storage

**LOW**
- No rate limiting on OTP send — Twilio has its own limits, but no application-layer rate limit
- No input validation library (zod/joi) on backend routes — raw `req.body` property access
- `pino-http` logs full request/response bodies potentially including sensitive fields

---

## 22. Code Quality & Duplication

### Duplications
1. **`isAdminPhone()`** — identical function in `routes/auth.ts` AND `routes/user.ts`. Should be extracted to `lib/admin.ts`.
2. **`BASE_URL` construction** — independently assembled in `authApi.ts`, `bookingApi.ts`, `app/(tabs)/contacts.tsx`, and `app/admin/interpreters.tsx`. Should be a shared constant or Axios/Fetch client in `services/apiClient.ts`.
3. **`isAdminPhone()` env suffix** — duplicated logic and hardcoded phone suffix in two files.

### Large files (> 700 lines)
| File | Lines | Recommended action |
|------|-------|-------------------|
| `book-interpreter.tsx` | 1009 | Split form, date-picker, confirmation into sub-components |
| `(tabs)/index.tsx` | 848 | Extract `InterpreterDashboard` and `PatientDashboard` |
| `auth/role-selection.tsx` | 733 | Extract LGA picker and role card into sub-components |
| `admin/interpreters.tsx` | 727 | Extract approval card and user-role row components |

### Dead code
- `app/room/[id].tsx` — likely dead route alongside `app/call/room.tsx`
- `MOCK_CALL_HISTORY` — always-empty array imported and consumed by filtering logic
- `getMyBookings()` in `bookingApi.ts` — implemented on both sides; never called from UI
- `SL_VIDEO_CONFIG` in `liveKitClient.ts` — defined but never applied
- `MOCK_PARTICIPANTS` / `MOCK_CAPTIONS` — used only while `isLiveKitAvailable()` is `false`

---

## 23. Build Health — expo-doctor

**Command run:** `npx expo-doctor` (v1.20.2)  
**Result:** ✅ **18/18 checks passed. No issues detected.**

This confirms:
- SDK compatibility matrix is clean
- Native module versions are aligned
- `app.json` / `eas.json` structure is valid
- No known package conflicts

---

## 24. TypeScript Diagnostics — tsc --noEmit

**Command run:** `npx tsc -p tsconfig.json --noEmit`  
**Result:** 2 errors

### Error 1 — `app/auth/pending-approval.tsx:43`
```
TS2304: Cannot find name 'saveSession'.
```
`saveSession` is called but is not imported or in scope. The correct function from `useAuth()` context should be used here (or the call is stale from a refactor). The pending-approval screen is broken at the type level.

### Error 2 — `app/book-interpreter.tsx:480`
```
TS2345: Argument of type '"/(tabs)/"' is not assignable to parameter of type '...'
```
`router.replace("/(tabs)/")` uses a string that does not match the typed route union generated by expo-router's typed routes. Fix: use `router.replace('/')` or the correct typed path.

---

## 25. EAS Build Configuration

**File:** `eas.json`

```jsonc
{
  "build": {
    "preview": {
      "android": { "buildType": "apk" },
      "env": { "EXPO_PUBLIC_DOMAIN": "https://mobiles.tangiko.com" }
    },
    "production": {
      "env": { "EXPO_PUBLIC_DOMAIN": "https://mobiles.tangiko.com" }
    }
  }
}
```

**Observations:**
- Both profiles bake `EXPO_PUBLIC_DOMAIN` — correct
- `preview` profile produces APK (sideloadable) — correct for testing
- `production` profile produces AAB by default — correct for Play Store
- `EXPO_PUBLIC_API_URL` is **missing from both profiles** (breaks LiveKit client)
- No `channel` declared for OTA updates — updates will not be delivered via EAS Update without it
- iOS credentials not configured (no `apple` section) — required for the iOS / TestFlight task

**`app.json` key settings:**
- `scheme: "tang-iko"` — deep-link scheme
- `android.minSdkVersion: 24` (Android 7.0+)
- `newArchEnabled: true` — React Native New Architecture is ON
- `versionCode: 16`, `version: "1.1.5"`
- `owner: "tangiko007s-team"`, `projectId: "31195a10-..."`

---

## 26. Accessibility

### DEAFBLIND mode
- Dedicated colour palette (black + high-contrast yellow)
- 56pt minimum touch targets (vs 44pt standard)
- Reachable from Settings tab

### Screen reader (TalkBack / VoiceOver)
- No explicit `accessibilityLabel` props observed in audited screens (not exhaustively checked)
- Recommend audit of all icon-only buttons (call/delete/edit icons in contacts and admin)

### NSL video optimisation
- `SL_VIDEO_CONFIG`: 30fps / 1.5Mbps defined in `liveKitClient.ts` — correctly optimised for sign language (high frame rate, lower bitrate than standard video)
- **Not applied** because LiveKit is not enabled, but the config is ready

### Font / text scale
- Not observed — no `maxFontSizeMultiplier` props found; if users have system large text enabled, UI may overflow

---

## 27. Known Mock / Stub Data vs Real Data

This is a consolidated map of every fake data source in the codebase:

| Feature | Data Source | Status | Backend endpoint? |
|---------|-------------|--------|------------------|
| Interpreter call queue (dashboard) | `SEED_REQUESTS` hardcoded in `index.tsx` | 🔴 Always fake | None |
| Call history | `MOCK_CALL_HISTORY = []` | 🔴 Always empty | None |
| Interpreter approval list (admin) | `MOCK_INTERPRETERS` (6 names) | 🔴 Always fake in prod | Exists but never called |
| User roles list (admin dev) | Mock array | 🟡 Fake in `__DEV__` | Real in production |
| Call room participants | `MOCK_PARTICIPANTS` | 🔴 Always fake | Backend token real; mobile never calls it |
| Call captions | `MOCK_CAPTIONS` | 🔴 Always fake | None |
| OTP code | `123456` | 🟡 Dev fallback | Real Twilio in production (if `NODE_ENV` set) |
| Available interpreters | 5 seeded rows (always all returned) | 🟡 Seed data, no real filtering | Endpoint exists; ignores date/time |

---

## 28. Prioritised Remediation Checklist

### 🔴 CRITICAL — Breaks core user journeys

1. **Fix LiveKit in mobile**
   - Install `@livekit/react-native` + native deps
   - Remove `return false` from `isLiveKitAvailable()`
   - Set `EXPO_PUBLIC_API_URL` in `eas.json` (or rename to `EXPO_PUBLIC_DOMAIN`)
   - Wire SDK to `room.tsx` in place of mock participants

2. **Fix pending-approval "Check Status" button**
   - Replace fake `Alert` with a real `GET /api/user/me` call
   - Update session/interpreter status from response
   - Fix `TS2304` (`saveSession` not in scope)

3. **Fix admin interpreter approval tab**
   - On mount, call `GET /api/admin/interpreter-candidates` (create endpoint if missing)
   - Replace `MOCK_INTERPRETERS` initialisation
   - Ensure approve/reject pass real UUIDs from the backend response

4. **Fix TypeScript error in `book-interpreter.tsx`**
   - Change `router.replace("/(tabs)/")` to the correct typed route

### 🟠 IMPORTANT — Significant feature gaps

5. **Implement call history persistence**
   - Backend: add call log insert to `routes/calls.ts` on room join/leave
   - Mobile: implement `GET /api/calls/history` and wire to `history.tsx`
   - Unhide the History tab

6. **Implement token refresh**
   - Backend: add `POST /api/auth/refresh` route
   - Mobile: use `refreshToken` from storage; add 401 interceptor to re-auth silently

7. **Implement emergency interpreter dispatch notification**
   - Backend: on insert to `emergency_requests`, notify available interpreters (push or SMS)
   - Add status polling endpoint so mobile can track real state

8. **Fix interpreter availability filtering**
   - `routes/interpreters.ts`: actually filter by `date` + `startTime` + `duration`

9. **Wire interpreter dashboard to real data**
   - Create `GET /api/calls/queue` endpoint for pending call requests
   - Replace `SEED_REQUESTS` in `index.tsx`

10. **Show user's bookings**
    - Add a "My Bookings" section to the dashboard or profile screen that calls `getMyBookings()`

### 🟡 IMPROVEMENTS — Code quality and reliability

11. **Deduplicate `isAdminPhone()`** — extract to shared `lib/admin.ts`

12. **Create shared API client** — `services/apiClient.ts` with `BASE_URL`, JWT header injection, 401 handler; replace 4 independent `fetch` call sites

13. **Add CORS origin whitelist** in `app.ts`

14. **Confirm `NODE_ENV=production`** on deployed backend to ensure dev OTP bypass is disabled

15. **Add database migrations** — replace lazy `CREATE TABLE IF NOT EXISTS` with a proper migration runner (Drizzle Kit or custom SQL files)

16. **Add FK constraints** — especially `contacts.owner_id → users.id` with cascade delete

17. **Move avatar storage to object storage** — do not store base64 blobs in Postgres columns

18. **Fix `role-selection.tsx` silent failure** — show error toast/modal if `saveProfile` fails; do not silently use local-only state

19. **Add input validation** on backend routes (zod or joi)

20. **Audit and remove dead routes** — confirm `app/room/[id].tsx` is dead; delete if so

21. **Split large files** — `book-interpreter.tsx` (1009 lines), `index.tsx` (848 lines), `role-selection.tsx` (733 lines), `admin/interpreters.tsx` (727 lines)

22. **Add rate limiting** on `POST /api/auth/send-otp`

23. **Add `accessibilityLabel`** to all icon-only buttons for screen reader users

24. **Add EAS `channel`** in `eas.json` production profile to enable OTA updates

---

---

# HANDOFF TO CHATGPT

> **Paste everything below this line into a new session to bring a new developer or AI up to speed instantly.**

---

## Tang Ikô — Developer Handoff Briefing

**Date of audit:** 2026-08-16  
**Current version:** 1.1.5 (Android versionCode 16)  
**Live backend:** `https://mobiles.tangiko.com`  
**EAS project:** `tangiko007s-team` / `31195a10-e3b3-4090-8a21-3e12743a53f1`

---

### What the app is
A Nigerian sign-language interpreter dispatch and communication app for deaf, deafblind, and hard-of-hearing users in Akwa Ibom State. Five user roles: Patient, Interpreter, Caregiver, Medical Professional, Educator. Core flows: phone OTP auth → role onboarding → role-aware dashboard → audio/video calls → emergency dispatch → booking interpreters.

---

### Stack
- **Mobile:** Expo SDK 54, React Native 0.81.5, React 19, expo-router v6, TanStack Query v5, pnpm monorepo
- **Backend:** Express (API-server artifact), Pino logging, raw SQL (Drizzle ORM schema exists but is decorative), Twilio Verify for OTP, LiveKit for video calls, JWT auth (30-day tokens)
- **DB:** PostgreSQL (Replit-managed). No migration runner — tables created lazily with `CREATE TABLE IF NOT EXISTS` inside each route file.

---

### Current broken features (as of audit date)

1. **Video/audio calls are 100% non-functional.** `isLiveKitAvailable()` in `services/liveKitClient.ts` hardcodes `return false`. `@livekit/react-native` is not installed. The call screen always shows mock participants. The backend LiveKit token endpoint works; the mobile never calls it.

2. **Pending-approval screen is a dead end.** "Check Status" shows an Alert in production but does NOT call the backend. Interpreters are permanently stuck until they restart the app and the backend data has been updated externally.

3. **Admin interpreter approval list uses hardcoded mock data** (`data/mockInterpreters.ts` — 6 fake names). Admins cannot see real pending interpreters. Approve/reject actions call the real backend but pass mock IDs.

4. **Call history is empty by design.** `data/mockCallHistory.ts` exports `[]`. No backend endpoint logs calls. History tab is hidden from navigation.

5. **Emergency dispatch does not dispatch.** A row is written to `emergency_requests`; no interpreter is notified. The animated "Matched → En Route" sequence is purely cosmetic.

6. **Interpreter booking date/time filtering is ignored.** The `/api/interpreters/available` endpoint accepts but ignores `date`, `startTime`, `duration` params — always returns all 5 seeded interpreters.

7. **User bookings are never shown.** `getMyBookings()` exists in `bookingApi.ts` and the backend endpoint works, but no screen displays the result.

8. **Token refresh never happens.** `refreshToken` is stored but unused. After 30 days, JWTs expire and API calls silently return 401 with no re-auth prompt.

---

### Key file map

```
artifacts/tang-iko-mobile/
  app/
    _layout.tsx                — Root layout, AuthGate, SplashGate
    (tabs)/
      _layout.tsx              — 5 tabs; History hidden
      index.tsx                — Dashboard (848 lines; SEED_REQUESTS is hardcoded)
      contacts.tsx             — Real API
      golive.tsx               — Emergency dispatch (cosmetic post-submit)
      profile.tsx              — Avatar + profile edit
      settings.tsx             — Theme picker
      history.tsx              — Empty (wired to MOCK_CALL_HISTORY = [])
    auth/
      phone-login.tsx          — OTP send
      verify-otp.tsx           — OTP verify
      role-selection.tsx       — Onboarding (733 lines; silent fail on backend error)
      pending-approval.tsx     — Interpreter gate (CHECK STATUS IS A NO-OP in prod)
    call/
      room.tsx                 — Call UI (always mock; LiveKit TODO)
    room/
      [id].tsx                 — Possibly dead legacy route
    admin/
      interpreters.tsx         — Admin panel (727 lines; approval tab uses mock data)
    book-interpreter.tsx       — Booking form (1009 lines)
  services/
    authApi.ts                 — API calls; uses EXPO_PUBLIC_DOMAIN
    authStorage.ts             — Hybrid SecureStore/AsyncStorage/memory storage
    bookingApi.ts              — Booking API (getMyBookings exists; never called from UI)
    liveKitClient.ts           — isLiveKitAvailable() = false; uses EXPO_PUBLIC_API_URL (not set in eas.json)
  context/
    AuthContext.tsx            — Session load on mount; saveSession, signOut
    ThemeContext.tsx           — 4 themes including deafblind
  data/
    mockCallHistory.ts         — MOCK_CALL_HISTORY = [] (intentional empty seed)
    mockInterpreters.ts        — 6 hardcoded fake interpreters (used by admin panel)

artifacts/api-server/src/
  app.ts                       — Express setup; 50mb body limit; CORS (no origin whitelist)
  index.ts                     — Port binding; super-admin SQL on startup
  middleware/requireAuth.ts    — JWT verify
  routes/
    auth.ts                    — OTP send/verify; isAdminPhone() helper (duplicated in user.ts)
    user.ts                    — /me, /profile, /update-profile; isAdminPhone() duplicate
    admin.ts                   — User list; toggle role; approve/reject interpreter
    interpreters.ts            — Available interpreters (ignores date params; upserts 5 seeds on boot)
    contacts.ts                — CRUD contacts (no FK constraint on owner_id)
    emergency.ts               — Insert to emergency_requests (no actual dispatch)
    calls.ts                   — LiveKit token (real; never reached by mobile)
    bookings.ts                — Create + my-bookings
    health.ts                  — Health check

lib/db/src/schema/index.ts     — Drizzle schema (decorative; not used for migrations)
```

---

### Environment variables
- `EXPO_PUBLIC_DOMAIN=https://mobiles.tangiko.com` — set in eas.json for both profiles; used by most of the app
- `EXPO_PUBLIC_API_URL` — NOT set anywhere; used only by `liveKitClient.ts`; will be `undefined` in all builds
- Backend secrets (all set in Replit): `JWT_SECRET`, `SESSION_SECRET`, `TWILIO_*`, `LIVEKIT_*`, `EXPO_TOKEN`

---

### TypeScript errors (as of 2026-08-16)
```
app/auth/pending-approval.tsx(43,21): TS2304 — Cannot find name 'saveSession'
app/book-interpreter.tsx(480,38): TS2345 — "/(tabs)/" not assignable to typed route union
```

---

### Top 5 tasks to do next (in priority order)

1. **Enable LiveKit** — install `@livekit/react-native`, remove `return false` from `isLiveKitAvailable()`, add `EXPO_PUBLIC_API_URL` to `eas.json`, wire SDK in `room.tsx`
2. **Fix pending-approval screen** — replace fake Alert with real `GET /api/user/me` call; fix `saveSession` TS error
3. **Fix admin interpreter approval tab** — create `GET /api/admin/interpreter-candidates` if needed; replace `MOCK_INTERPRETERS` with real API call
4. **Implement call history** — add call log endpoint + storage in backend; wire to `history.tsx`; unhide History tab
5. **Implement token refresh** — add `POST /api/auth/refresh` backend route; add 401 interceptor in mobile; use stored `refreshToken`

---

*End of handoff briefing.*
