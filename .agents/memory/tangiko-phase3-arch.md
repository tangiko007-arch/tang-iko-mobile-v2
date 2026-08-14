---
name: TangIKO Phase 3 architecture
description: Role-aware dashboard, call types, admin panel, call history screen layout decisions
---

## Dashboard (app/(tabs)/index.tsx)
Role-aware: `session?.user.role === 'interpreter'` → InterpreterDashboard; all others → PatientDashboard.
PatientDashboard: avatar header, status pill, stats strip, "Start Video Call" CTA (brandGreen), Pre-Call Context Modal, Quick Connect row, Recent Calls list.
InterpreterDashboard: availability toggle (Switch), incoming CallRequest queue (InterpreterCallCard), warm-up flash briefs.

## Call types (types/callTypes.ts)
Categories: medical, legal, banking, family, emergency, technical — each has color + emoji.
CallRequest: patient info + category + notes + vocabulary[] (for warm-up brief) + urgency.
CallLog: date + durationSeconds + category + counterpartName + rating? + feedback? + status.

## Components
- PreCallModal: animated bottom sheet (Animated.spring), category chips + notes textarea → onFindInterpreter callback.
- InterpreterCallCard: warm-up brief section (category tag, notes, vocabulary pills), Accept/Decline with haptics.
- StarRating: reusable 1-5 tappable stars (amber #F59E0B filled, #2D3F55 empty).

## Admin panel (app/admin/interpreters.tsx)
Route: registered in Stack with `animation: 'slide_from_right'`.
Access: profile screen admin button visible only in `__DEV__`.
API stubs: `approveInterpreter / rejectInterpreter` mock 800ms delay in dev; call `POST /api/admin/interpreters/:id/approve|reject` in prod.
Local state mirrors changes immediately after API resolves.

## Tabs
4 tabs: Dashboard (home), History (clock), Go Live (radio/video), Profile (user).
NativeTabs SF symbols: house, clock, video, person.

**Why:** Admin panel is accessible via `__DEV__` guard until a proper admin role/session is added to the auth system.
