---
name: TangIKO LiveKit native setup
description: Required Expo plugin for LiveKit on Android — missing plugin causes process-level crash on first call
---

## The crash (HOTFIX-002 — P0)

"Tang Ikô has stopped" when entering any call room on a physical Android device.
Native process death (SIGABRT-class). JS try/catch cannot intercept it.

## Root cause

`@livekit/react-native` requires `LiveKitReactNative.setup(application, audioType)` to be called in `Application.onCreate()` BEFORE any React Native initialization. If it is not called:

- `LiveKitReactNative.audioDeviceModule` is null
- `AudioSession.configureAudio()` (called as step 6 of the room.tsx connection effect) throws `IllegalStateException: Audio device module is not initialized!`
- Under React Native New Architecture (bridgeless JSI), this native exception propagates up the stack without being caught by the JS promise rejection handler → process death

**Why it wasn't caught:** `configureAudio` is a `@ReactMethod` with no Promise parameter (fire-and-forget). Under New Architecture bridgeless mode, uncaught native exceptions on the UI thread kill the process.

## Fix

Install `@livekit/react-native-expo-plugin` and add it to `app.json` plugins:

```json
["@livekit/react-native-expo-plugin", { "android": { "audioType": "communication" } }]
```

This package is both an **Expo module** and a **config plugin**:
- As an Expo module: `LiveKitExpoPackage` → `LiveKitApplicationLifecycleListener` → calls `LiveKitReactNative.setup(application, audioType)` via Expo's `ApplicationLifecycleListener` interface (auto-called at `Application.onCreate()` by expo-modules-core)
- As a config plugin (`app.plugin.js`): injects `audioType` metadata into `AndroidManifest.xml`

The plugin MUST appear **first** in the plugins array (before expo-router, etc.) to ensure setup runs before any other React Native initialization.

**Why:** `newArchEnabled: false` is NOT a viable alternative — Expo SDK 54 core modules require New Architecture and Gradle fails.

## Version

`@livekit/react-native-expo-plugin@1.0.2` compatible with `@livekit/react-native@2.12.0`.

## Required for every new APK

This is a **native change** — the fix is baked into the binary. Any new APK must include the plugin. OTA updates alone cannot fix this.

## Defensive secondary fixes (HOTFIX-002 co-changes)

- `services/liveKitGlobals.native.ts`: `registerGlobals()` wrapped in try/catch; `globalsRegistered` flag exported
- `services/liveKitClient.ts`: `isLiveKitAvailable()` now also checks `NativeModules.LivekitReactNativeModule && NativeModules.WebRTCModule` — falls back to mock mode if either is unlinked
- `app/call/room.tsx`: validates `token` and `wsUrl` are non-empty after `fetchCallToken()` before passing to `room.connect()`
