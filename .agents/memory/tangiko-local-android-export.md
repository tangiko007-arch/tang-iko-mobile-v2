---
name: TangIKO local Android export
description: Durable handoff conventions for a clean, locally reproducible Tang Ikô Android Studio export.
---

The local Android Studio handoff is a minimal pnpm workspace, not a standalone
mobile folder. Keep the workspace root package/lock/workspace files, root
TypeScript base config, the mobile package, and `lib/api-client-react` together.

**Why:** The mobile TypeScript configuration references the shared API client,
and a physical Android build needs the public production API domain rather than
the development localhost fallback.

**How to apply:** Include the mobile-safe `EXPO_PUBLIC_DOMAIN` example and the
Firebase Android client configuration, but exclude backend artifacts, server
credentials, local `.env` files, signing keys, build outputs, `node_modules`,
and caches.

Android native files are generated locally with Expo prebuild rather than
exported as source.

**Why:** The project intentionally keeps generated `android/` and `ios/`
directories out of version control; no manual native source needs preserving.

**How to apply:** Document the tested Node/pnpm/JDK/SDK toolchain and Android
Studio path. Do not add a generated native directory to the export unless
intentional native changes are later introduced and reviewed.

Do not depend on ignored Expo route-type cache files for clean typechecking.

**Why:** `.expo` is intentionally excluded from the handoff; generated typed
route definitions can make source type checks appear to pass only in a warmed
development workspace.

**How to apply:** Verify typechecking from a fresh extracted ZIP after frozen
installation, and keep any routing code compatible with its non-cached type
shape.