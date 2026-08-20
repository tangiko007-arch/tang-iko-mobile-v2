---
name: Expo Router web chunking
description: Static rendering and platform-split constraints for TangIKO's Expo web export.
---

For fast static web exports, enable Expo Router static output with web async routes.
Use platform-specific *components* for dependencies that should differ between web
and native, especially inside the root layout; do not add a second
`app/_layout.web.tsx` alongside a generic root layout.

**Why:** Expo Router's development lazy route context can register both root layout
files as route modules, then attempt to require an unloaded generic layout. The
result is an opaque “Requiring unknown module” Metro error even when the static
export itself succeeds.

**How to apply:** Keep exactly one root layout route. Put native-only root providers
behind normal `.native.tsx` / `.web.tsx` component resolution, and validate both a
static web export and the live Expo preview after changing routing or bundle
configuration.