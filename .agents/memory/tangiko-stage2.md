---
name: TangIKO Stage 2 features
description: Stage 2 changes — app icon, phone contact sync, ringtone, EAS build quota issue
---

## App Icon
- Source: attached_assets/abc_1786835756509.jpeg (540×1218 portrait JPEG)
- Converted to white-padded square PNG via ImageMagick → assets/icon.png, assets/adaptive-icon.png, assets/favicon.png, assets/images/icon.png
- adaptive-icon backgroundColor changed #0F172A → #FFFFFF to match white padding

## Phone Contact Auto-Sync
- Backend: POST /api/contacts/match in routes/contacts.ts — bulk phone lookup (E.164 norm + Nigerian +234 expansion, max 500 phones, excludes caller)
- Mobile: expo-contacts installed; contacts.tsx requests permission on mount, reads device contacts, calls /contacts/match, shows "Registered on Tang Ikô" FlatList header above manual contacts
- Deduplication at render time: filters userId values already in saved contacts

## Ringtone
- Generated 4-second WAV (2s 440+480Hz ring, 2s silence) → assets/sounds/ringtone.wav
- hooks/useRingtone.ts: lazy Audio.Sound.createAsync, loops, respects ringtoneSoundEnabled pref, bypasses iOS silent mode
- authStorage.ts: getRingtoneSoundEnabled / setRingtoneSoundEnabled (key: tangiko_ringtone_sound_v1), default true
- settings.tsx: SOUND section with Switch toggle between THEME and ACCESSIBILITY sections
- incoming-call.tsx: play on call load, stop in dismiss/handleAccept/handleDecline/useEffect cleanup
- room.tsx (outgoing): plays when connected && remoteParticipants.length === 0, stops when first remote joins

## EAS Build Quota
- **Why:** Free EAS plan Android build quota exhausted for August 2026. Resets Sep 1 2026.
- **How to apply:** Run `eas build -p android --profile preview --non-interactive` after Sep 1, or upgrade at https://expo.dev/accounts/tangiko007s-team/settings/billing
- All code is complete; only the EAS build step is blocked.
- expo-av Metro cache fix: added `unstable_enableSymlinks: true`, `nodeModulesPaths` (workspace root + local), and `watchFolders: [workspaceRoot]` to metro.config.js — required any time a new pnpm package is installed in this monorepo. Also: when installing new packages while Metro is running, clear /tmp/metro-* before restarting the workflow.
- expo-contacts was initially installed at wrong version (57.0.4 / future SDK); correct version for Expo SDK 54 is ~15.0.11.

## Version
- app.json: version 1.2.4 → 1.2.5, versionCode 25 → 26
- Added READ_CONTACTS Android permission, expo-contacts and expo-av plugins
