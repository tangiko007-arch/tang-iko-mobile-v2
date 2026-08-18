---
name: TangIKO EAS Update setup
description: expo-updates and babel-preset-expo requirements for OTA updates; saveProfile onboarding auth fix; account migration notes
---

## EAS Update prerequisites (learned during HOTFIX-001)

`eas update` triggers `expo install expo-updates` automatically on first run. After that:

- `expo-updates` lands in `dependencies` (correct)
- `app.json` gets `updates.url` and `runtimeVersion: { policy: "appVersion" }` (required)
- **`babel-preset-expo` MUST be in tang-iko-mobile's own `devDependencies`** — even though it exists in the monorepo pnpm store via another package, the EAS Metro worker cannot resolve it through hoisting. Without an explicit declaration, the EAS bundle fails with `Cannot find module 'babel-preset-expo'`.

**Why:** EAS bundling runs Metro in an isolated worker that resolves packages from the package's own manifest, not from monorepo siblings.

**How to apply:** Any time `eas update` or `eas build` fails with `Cannot find module 'babel-preset-expo'`, add `"babel-preset-expo": "~54.0.0"` (match SDK version) to tang-iko-mobile devDependencies and run `pnpm install`.

## saveProfile onboarding auth token (HOTFIX-001)

`saveProfile` in `services/authApi.ts` MUST NOT use `authedFetch` — at onboarding time `saveSession` has not yet been called so the AuthContext session ref is null, and `authedFetch` sends no `Authorization` header → 401 → "Profile not saved".

**Fix:** `saveProfile` uses a plain `fetch` with explicit `Authorization: Bearer <accessToken>` from the passed argument. All other post-onboarding functions (`updateProfile`, `uploadAvatar`, etc.) correctly continue using `authedFetch`.

## EAS account migration (Stage 2)

- Old account: `tangiko007s-team` / old projectId: `31195a10-e3b3-4090-8a21-3e12743a53f1`
- **Current account: `tangiko007s-team2`** / **current projectId: `9f62d0bf-16d3-4e49-b8c0-6d546d7f1c18`**
- updates.url must be: `https://u.expo.dev/9f62d0bf-16d3-4e49-b8c0-6d546d7f1c18`
- Keystore: Build Credentials `-loqmWyU2s` (default, stored on EAS server)
- Build profile: `preview` / channel: `preview` / distribution: `internal`

**Why:** Team migrated EAS account mid-project; both account names look similar. Always confirm projectId matches `9f62d0bf` in app.json before triggering a build.

## v1.2.6 build (versionCode 27)

- EAS Build ID: `6fc58213-5fcc-495d-bbec-7ed5889f25b2`
- Started: 2026-08-18 23:39:26 UTC
- Changes in this build:
  - App icon updated to Tang Ikô logo (two speech bubbles, white background)
  - incoming-call.tsx now passes `callType` param when navigating to `/call/room`
  - updates.url corrected to new projectId
