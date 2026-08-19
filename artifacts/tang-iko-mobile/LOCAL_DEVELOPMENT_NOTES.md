# Tang Ikô Local Development Notes

## Architecture boundary

| Area | Location / responsibility |
| --- | --- |
| Mobile application | React Native + Expo source in `artifacts/tang-iko-mobile` |
| Local native development | Generated Android project opened in Android Studio |
| Production backend | `https://mobiles.tangiko.com` on Replit |
| API base | `https://mobiles.tangiko.com/api` |
| Production database | Replit PostgreSQL, remote |
| Calls and media | LiveKit client in the app; rooms/tokens are managed remotely |
| Push notifications | Firebase Android client + Replit backend FCM service |
| Captions | Remote LiveKit transcription agent on Replit |
| Avatars/files | Remote object storage through the backend |

`tang-iko-mobile-local.zip` is a full **source repository** handoff. It includes
the API server and transcription-agent source for repository completeness, but
their production runtimes remain on Replit. The ZIP contains no database dump,
Replit secret store, server credential, or installed backend dependency.

## What to edit

Most product work belongs in the Expo/React Native source:

- `app/` — Expo Router screens and navigation
- `components/` — shared UI and call-room components
- `services/` — API, LiveKit, media, notifications, diagnostics, and storage
- `context/` — shared application state
- `hooks/` — reusable hooks
- `constants/` — theme and application constants
- `data/` — bundled application data
- `types/` — TypeScript types
- `assets/` — icons, splash images, and ringtone audio

Platform-specific LiveKit files are intentionally preserved:

- `services/liveKitGlobals.ts`
- `services/liveKitGlobals.native.ts`
- `services/liveKitGlobals.web.ts`
- `services/liveKitComponents.ts`
- `services/liveKitComponents.native.ts`
- `services/liveKitComponents.web.ts`

The call implementation also includes the call room, incoming-call,
find-interpreter, participant list, contact picker, and live-caption
components.

Generated files under `android/` should be changed only when a real native
issue cannot be expressed through `app.json` or an Expo config plugin. Keep a
record of any manual native changes because a clean Expo prebuild replaces the
generated directory.

## Android directory decision

**GENERATED LOCALLY**

The source repository has no tracked `android/` directory. Native Android files
are reproducibly generated from:

- `app.json`
- `package.json`
- `google-services.json`
- Expo SDK 54
- installed config plugins

No intentional manual Android source was found that needs to be preserved in
the export.

## Current dependency versions

The manifest ranges remain unchanged. These are the exact versions resolved by
the current workspace lockfile:

| Package | Resolved version |
| --- | --- |
| `expo` | `54.0.36` |
| `react` | `19.1.0` |
| `react-native` | `0.81.5` |
| `expo-router` | `6.0.24` |
| `expo-updates` | `29.0.19` |
| `expo-notifications` | `0.32.17` |
| `expo-image-picker` | `17.0.11` |
| `expo-image-manipulator` | `14.0.8` |
| `expo-secure-store` | `15.0.8` |
| `@livekit/react-native` | `2.12.0` |
| `@livekit/react-native-webrtc` | `144.1.2` |
| `livekit-client` | `2.20.2` |
| `react-native-reanimated` | `4.1.7` |
| `react-native-worklets` | `0.5.1` |
| `react-native-gesture-handler` | `2.28.0` |
| `react-native-screens` | `4.16.0` |
| `react-native-safe-area-context` | `5.6.2` |

## Configured Expo plugins

The current `app.json` plugins are:

1. `@livekit/react-native-expo-plugin`
   - Android audio type: `communication`
2. `expo-router`
3. `expo-font`
4. `expo-web-browser`
5. `expo-splash-screen`
6. `expo-secure-store`
7. `expo-contacts`
8. `expo-av`
9. `expo-notifications`
10. `expo-build-properties`

The LiveKit plugin is required and remains first in the plugin list. Removing
it can produce native startup/calling failures.

## Android permissions

The Expo configuration preserves:

- Camera
- Record audio
- Modify audio settings
- Network state
- Internet
- Bluetooth
- Bluetooth connect
- Bluetooth scan
- Vibration
- Full-screen intent
- Receive boot completed
- Post notifications
- Read contacts
- Write contacts

## Firebase configuration

`google-services.json` is included because `app.json` references it and Android
prebuild requires it. It is the Firebase **Android client configuration** for
package `mobiles.tangiko.com`.

It is not a Firebase Admin service account and contains no private key. Firebase
Admin credentials and backend notification authority remain on Replit.

## Mobile environment

The local mobile-safe template contains:

```dotenv
EXPO_PUBLIC_DOMAIN=https://mobiles.tangiko.com
EXPO_PUBLIC_LIVEKIT_URL=wss://tangiko-production-witc5d0n.livekit.cloud
```

`services/apiClient.ts` appends `/api` and normalizes bare Replit domains to
HTTPS. If `EXPO_PUBLIC_DOMAIN` is missing, the app falls back to the current
production origin rather than localhost. The LiveKit client normalizes its
public endpoint to WSS and uses the production endpoint by default.

`EXPO_PUBLIC_REPL_ID` is used only for Replit-specific diagnostics/build
metadata and is not required for local Android operation. Replit-only packager,
port, and base-path variables are intentionally absent from `.env.example`.

## Secret audit

**SAFE**

The mobile source was checked for backend credential names and private key
formats. No JWT secret, database URL, Twilio auth token, LiveKit server secret,
Firebase Admin private key, object-storage credential, Replit database
credential, or AI server key is included in the export.

The Firebase Android client configuration is intentionally included. Runtime
access/refresh tokens are created on users' devices and are not stored in the
source ZIP.

Never add these to the mobile source:

- `JWT_SECRET`
- `DATABASE_URL`
- `TWILIO_AUTH_TOKEN`
- `LIVEKIT_API_SECRET`
- Firebase Admin service-account JSON
- Private signing keystores or passwords
- Replit service/database credentials
- AI provider server keys

## Files intentionally excluded from the ZIP

- `node_modules/`
- `.expo/`
- `android/`
- `ios/`
- `.gradle/`
- `android/.gradle/`
- Android build outputs
- `dist/`, `static-build/`, and other web/build output
- coverage and temporary caches
- `.env` and local environment variants
- APK and AAB files
- signing keys and keystores
- `.git/` metadata and nested ZIP exports
- production database data
- Replit secrets and service credentials