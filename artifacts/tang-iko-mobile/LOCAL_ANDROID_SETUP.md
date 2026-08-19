# Tang Ikô Local Android Setup

This guide is for the full-source `tang-iko-mobile-local.zip` handoff. The
mobile app in `artifacts/tang-iko-mobile` runs locally, while the production
API, PostgreSQL database, LiveKit token service, FCM server, transcription
agent, and object storage stay active on Replit.

The archive includes backend and transcription-agent **source code** so the
repository structure is complete. It does not include production data, server
secrets, installed dependencies, or running backend services, and local mobile
development does not require starting those backend projects.

## Verified project identity

| Setting | Current value |
| --- | --- |
| App version | `1.2.12` |
| Android `versionCode` | `32` |
| Runtime version policy | `appVersion` |
| Effective runtime version | `1.2.12` |
| Android package/application ID | `mobiles.tangiko.com` |
| Expo SDK manifest range | `~54.0.27` |
| Expo SDK resolved version | `54.0.36` |
| React Native | `0.81.5` |
| New Architecture | Enabled |
| Expo Updates URL | `https://u.expo.dev/9f62d0bf-16d3-4e49-b8c0-6d546d7f1c18` |
| Preview update channel | `preview` |
| Production backend | `https://mobiles.tangiko.com` |
| API base URL | `https://mobiles.tangiko.com/api` |

Do not change the package ID, dependency versions, Expo Updates URL, runtime
policy, or release numbers merely to open the project locally.

## Required tools

Use these versions to match the verified CI and generated Expo SDK 54 Android
project:

| Tool | Required/recommended version |
| --- | --- |
| Node.js | Node.js 20 LTS |
| pnpm | `10.26.1` |
| JDK | Temurin/OpenJDK 17 |
| Android Studio | Current stable release with Android SDK Manager |
| Android SDK Platform | API 35 |
| Android target SDK | 35 |
| Android minimum SDK | 24 |
| Android SDK Build Tools | `36.0.0` |
| Android NDK (Side by side) | `27.1.12297006` |
| Gradle wrapper | `8.14.3` |
| Android Gradle Plugin | `8.11.0` |
| Kotlin Gradle plugin | `2.1.20` |

The app explicitly overrides compile and target SDK to 35 in `app.json`.
Build Tools, NDK, Gradle, Android Gradle Plugin, and Kotlin versions are derived
from the Expo SDK 54 / React Native 0.81.5 generated project.

## 1. Install Node.js and pnpm

Install Node.js 20 LTS, then enable Corepack and activate the workspace pnpm
version:

```bash
corepack enable
corepack prepare pnpm@10.26.1 --activate
node --version
pnpm --version
```

Expected major versions are Node `20` and pnpm `10.26.1`.

## 2. Install JDK 17

Install Temurin/OpenJDK 17 and configure `JAVA_HOME`.

Verify:

```bash
java -version
```

Android Studio may use its bundled JDK, but command-line Gradle must also resolve
a JDK 17 installation.

## 3. Install Android Studio and Android SDK components

Install Android Studio, then open **Tools → SDK Manager**.

Under **SDK Platforms**, install:

- Android SDK Platform 35

Under **SDK Tools**, install:

- Android SDK Build-Tools 36.0.0
- Android SDK Platform-Tools
- Android SDK Command-line Tools (latest)
- NDK (Side by side) 27.1.12297006

Gradle downloads its own wrapper and Java/Kotlin dependencies during sync. Do
not manually replace the generated Gradle, Android Gradle Plugin, or Kotlin
versions.

## 4. Unzip and identify the workspace root

After downloading `tang-iko-mobile-local.zip` to the Mac Downloads folder, run:

```bash
mkdir -p ~/Developer/tang-iko-mobile-local
ditto -x -k ~/Downloads/tang-iko-mobile-local.zip ~/Developer/tang-iko-mobile-local
cd ~/Developer/tang-iko-mobile-local
```

The archive expands directly into the full repository workspace:

```text
.
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── lib/
├── scripts/
└── artifacts/
    ├── api-server/
    ├── transcription-agent/
    └── tang-iko-mobile/
```

Run dependency installation from the extracted top-level directory, not from
`artifacts/tang-iko-mobile`. The mobile package has a TypeScript project
reference to `lib/api-client-react`, and the lockfile belongs to the workspace
root.

The archive intentionally excludes ignored `.env` files. Its tracked
`artifacts/tang-iko-mobile/.env.example` contains the required public endpoints;
create `.env.local` from it in step 6.

## 5. Install dependencies

From the extracted top-level directory:

```bash
pnpm install --frozen-lockfile
```

Do not use npm or Yarn. Do not delete or regenerate `pnpm-lock.yaml`.

## 6. Configure the production API

From the mobile directory:

```bash
cd artifacts/tang-iko-mobile
```

Copy the public environment template:

Linux/macOS:

```bash
cp .env.example .env.local
```

Windows PowerShell:

```powershell
Copy-Item .env.example .env.local
```

The required local mobile variables are:

```dotenv
EXPO_PUBLIC_DOMAIN=https://mobiles.tangiko.com
EXPO_PUBLIC_LIVEKIT_URL=wss://tangiko-production-witc5d0n.livekit.cloud
```

These are public build-time values, not backend credentials. The API client
appends `/api`, so local Android builds continue to call:

```text
https://mobiles.tangiko.com/api
```

LiveKit media connects to:

```text
wss://tangiko-production-witc5d0n.livekit.cloud
```

Do not configure `localhost` for physical-device testing. No local PostgreSQL,
Express API, LiveKit secret, Firebase Admin key, or Replit credential is needed.

## 7. Validate the source project

From the extracted top-level directory:

```bash
pnpm --filter @workspace/tang-iko-mobile run typecheck
pnpm --filter @workspace/tang-iko-mobile exec expo-doctor
```

If `expo-doctor` is not already available through the installed dependency
tree, run it as a temporary diagnostic without adding it to `package.json`:

```bash
pnpm dlx expo-doctor
```

Expo Doctor may report newer compatible patch versions. Do not automatically
upgrade them while reproducing this exported build; investigate each change
separately.

### Current Expo Doctor baseline

The clean exported project currently passes **16 of 18** Expo Doctor checks.
The two reported checks are:

1. `metro.config.js` sets `resolver.unstable_enableSymlinks: true`. This is the
   existing pnpm-workspace symlink configuration and has not been removed.
2. Expo Doctor offers newer SDK 54 patch releases:
   - `expo`: installed `54.0.36`, expected `~54.0.37`
   - `expo-updates`: installed `29.0.19`, expected `~29.0.20`
   - `expo-constants`: installed `18.0.13`, expected `~18.0.14`

These findings are reproduced from the source workspace and are not caused by
the ZIP. This export intentionally preserves the current lockfile and package
versions, so Expo Doctor exits with status 1 until those compatibility changes
are reviewed in a separate upgrade task.

## 8. Generate the Android project

The current repository does not commit `android/`. It is generated from
`app.json`, Expo config plugins, and the installed package versions.

From `artifacts/tang-iko-mobile`:

```bash
pnpm exec expo prebuild --platform android
```

This creates:

```text
artifacts/tang-iko-mobile/android/
```

The LiveKit Expo plugin, Firebase client file, permissions, icons, Expo Updates,
SDK versions, and package ID are applied during this step.

Do not start with `--clean`. The clean form deletes and regenerates native
projects:

```bash
pnpm exec expo prebuild --clean --platform android
```

Use it only when you intentionally want to discard all generated Android
changes. If you later make a necessary manual Kotlin/Java/Gradle change, commit
or back it up before using `--clean`.

## 9. Open the Android project

In Android Studio choose **Open** and select:

```text
artifacts/tang-iko-mobile/android
```

Allow Gradle sync and SDK downloads to finish. If Android Studio asks for an
SDK path, select your local Android SDK. Use JDK 17 for the Gradle JDK.

React Native/Expo application code remains primarily in:

- `app/`
- `components/`
- `services/`
- `context/`
- `hooks/`
- `constants/`
- `data/`
- `types/`

Generated Kotlin, Java, and Gradle files should be edited only for a confirmed
native issue. After opening `android/`, Gemini in Android Studio can help with
native code navigation, Gradle diagnostics, and Logcat interpretation.

## 10. Connect a physical Android device

On the phone:

1. Open **Settings → About phone**.
2. Tap **Build number** seven times to enable Developer Options.
3. Enable **USB debugging**.
4. Connect the phone by USB.
5. Approve the computer authorization prompt on the phone.

Verify from a terminal:

```bash
adb devices
```

The device should appear with status `device`, not `unauthorized`.

## 11. Compile and install the app

From `artifacts/tang-iko-mobile`:

```bash
pnpm exec expo run:android
```

This compiles the native development build and installs it on the selected
device. It is not Expo Go; Tang Ikô requires its native LiveKit/WebRTC modules.

You may also select the `app` run configuration in Android Studio and press
**Run** after Gradle sync completes.

## Debugging video calls

Open **Android Studio → View → Tool Windows → Logcat** and select the connected
device and Tang Ikô process.

Start with this package filter:

```text
package:mobiles.tangiko.com
```

Useful keywords:

```text
AndroidRuntime
ReactNativeJS
LiveKit
WebRTC
Camera
AudioSession
FATAL EXCEPTION
SIGABRT
SIGSEGV
```

For a black or white call screen, capture logs from before entering the room
until after the failure. Check camera permission, camera device selection,
WebRTC track publication/subscription, surface rendering, LiveKit connection
state, and native crash lines. Do not paste access tokens into bug reports.

## Build a debug APK

A debug APK is sufficient for physical-device testing and does not require a
private release keystore.

Android Studio:

1. Open the generated `android/` directory.
2. Choose **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

Command line from `artifacts/tang-iko-mobile/android`:

Linux/macOS:

```bash
./gradlew assembleDebug
```

Windows:

```powershell
.\gradlew.bat assembleDebug
```

Output:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

## Build a locally signed release APK

**LOCAL RELEASE SIGNING CREDENTIALS REQUIRED**

A production release APK requires a private Android keystore, alias, and
passwords. They are not included in this export. Do not put signing passwords
in source files, commit them, or reuse Firebase/Expo credentials as signing
credentials.

The generated Expo Android template may use a debug signing configuration for
local release-style builds. That is not production signing. Configure Android
Gradle signing locally through secure environment/Gradle properties before
using:

Linux/macOS:

```bash
./gradlew assembleRelease
```

Windows:

```powershell
.\gradlew.bat assembleRelease
```

Expected output after proper signing:

```text
android/app/build/outputs/apk/release/app-release.apk
```

Cloud-managed signing credentials are not exported. The documented Gradle and
Android Studio paths are the supported local build methods for this handoff.

## Local video call test

Use two physical Android phones with the same locally generated APK.

1. Phone A signs in as a normal approved user.
2. Phone B signs in as an approved interpreter.
3. On Phone A: **Find Interpreter → select Phone B → Video Call**.
4. On Phone B: accept the incoming call.
5. Confirm local and remote video, microphone audio, speaker routing, captions,
   participant state, and hang-up behavior.
6. Watch Logcat for the phone connected to Android Studio.
7. Repeat with the second phone connected if device-specific evidence is
   needed.

The registration, profiles, contacts, calls, FCM signaling, bookings,
emergency, admin, and transcript flows continue using the Replit production
backend and database. No backend process runs on the local computer.