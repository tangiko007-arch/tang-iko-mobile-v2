---
name: TangIKO dead-code inventory
description: FIX-025 audit outcomes — what was deleted, what looks suspicious but must be kept, and why.
---

## Deleted (safe to remove)
- `data/mockCallHistory.ts` — was an empty `[]` stub; all usages in PatientDashboard replaced with static 0/[].
- `data/mockInterpreters.ts` — MOCK_INTERPRETERS never imported; types locally re-declared in admin/interpreters.tsx.

## Must NOT delete (intentionally retained)
- `data/mockRooms.ts` + `app/room/[id].tsx` — Go Live streaming viewer feature, navigated from RoomCard. Not a call route.
- `MOCK_PARTICIPANTS` / `MOCK_CAPTIONS` in `services/liveKitClient.ts` — web/Expo Go preview only, guarded by `!isLiveKitAvailable()`. Native builds never reach.
- `isLiveKitAvailable()` — production platform guard used in 10+ places. Essential.
- `SEED_INTERPRETERS` in `api-server/src/routes/interpreters.ts` — FK scaffolding for shadow interpreters table; removing breaks booking inserts.
- Base64 avatar read path in `avatarStorage.ts` — backward compat for existing user rows.

## Key rules
- `roomName` client-generated param was removed from PatientDashboard router.push — backend is authoritative (`tangiko-call-${callId}`).
- PatientDashboard "recent calls" section now shows [] permanently; real data lives in History tab only.
- `__DEV__` / `123456` OTP bypass: DEV/TEST only, guarded by `NODE_ENV !== 'production'` on backend.

**Why:** These items look like dead code but removing them breaks FK constraints, web preview, or production call routing.
