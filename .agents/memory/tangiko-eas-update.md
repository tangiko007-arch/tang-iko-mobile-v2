---
name: TangIKO EAS Update setup
description: expo-updates and babel-preset-expo requirements for OTA updates; saveProfile onboarding auth fix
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

## EAS update channel

- Preview channel update group: `33b39ad8-9915-4626-b29b-cc5d1c938ea3`
- Runtime version policy: `appVersion` (updates tied to `1.2.2`)
- EAS project: `tangiko007s-team/tang-iko-mobile`
- Updates URL: `https://u.expo.dev/31195a10-e3b3-4090-8a21-3e12743a53f1`
