---
name: TangIKO PWA web export
description: Static PWA metadata requirements for the Expo web export and production server.
---

Expo's web exporter copies the `public/` assets but does not serialize runtime
`expo-router/head` tags into the exported `index.html`.

**Why:** Browsers evaluate the manifest, Apple touch icon, display-mode metadata,
and `viewport-fit=cover` before the JavaScript bundle runs. Keeping those tags
only in the runtime layout leaves a production export not reliably installable.

**How to apply:** Keep the runtime head tags for Expo development, and preserve
the post-export document injection in the production build whenever PWA metadata
or its public asset paths change. Validate the generated static `index.html` and
manifest together, not just the development preview.