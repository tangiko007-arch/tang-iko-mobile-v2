---
name: TangIKO auth & roles
description: Auth flow, role enum, SecureStore session, dev mock codes, pending-approval gate
---

## Role enum
Defined in `services/authStorage.ts` (USER_ROLES) and mirrored in `lib/db/src/schema/index.ts` (userRoleEnum / userRoleSchema).
Roles: `deaf_user | doctor_nurse | interpreter | family_member | hearing_user`
Only `interpreter` gets `approvalStatus: 'pending_approval'`; all others get `'approved'` immediately.

## Auth flow
phone-login → verify-otp → role-selection → AuthGate routing:
- No session → phone-login
- interpreter + pending_approval → pending-approval
- Otherwise → (tabs)

## Dev mocks
Any phone works in `__DEV__`. OTP code `123456` always succeeds (in `services/authApi.ts`).
Pending-approval screen has dev shortcut to simulate admin approval via Alert + saveSession.

## Storage
`expo-secure-store` via `services/authStorage.ts`. Keys: `auth_session`.
`AuthContext` exposes: `session`, `isLoading`, `saveSession`, `signOut`.

**Why:** LiveKit requires a native build; Expo Go can't run it. All LiveKit calls are stubbed with `__DEV__` guards.
