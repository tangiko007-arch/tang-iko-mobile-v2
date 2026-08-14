---
name: TangIKO Phase 3–5 architecture
description: Role-aware dashboard, call types, admin panel, call history, theme engine, accessibility, EAS config
---

## Dashboard (app/(tabs)/index.tsx)
Role-aware: `session?.user.role === 'interpreter'` → InterpreterDashboard; all others → PatientDashboard.
PatientDashboard: avatar header, status pill, stats strip, "Start Video Call" CTA (brandGreen), Pre-Call Context Modal, Quick Connect row, Recent Calls list.
InterpreterDashboard: availability toggle (Switch), incoming CallRequest queue (InterpreterCallCard), warm-up flash briefs.
Both dashboards now navigate to `/call/room` via `router.push` with roomName/category/participantName params.

## Call types (types/callTypes.ts)
Categories: medical, legal, banking, family, emergency, technical — each has color + emoji.
CallRequest: patient info + category + notes + vocabulary[] (for warm-up brief) + urgency.
CallLog: date + durationSeconds + category + counterpartName + rating? + feedback? + status.

## Components
- PreCallModal: animated bottom sheet (Animated.spring), category chips + notes textarea → onFindInterpreter callback. Category chip Pressables have accessibilityRole="button" + accessibilityState.selected.
- InterpreterCallCard: warm-up brief section (category tag, notes, vocabulary pills), Accept/Decline with haptics.
- StarRating: reusable 1-5 tappable stars (amber #F59E0B filled, #2D3F55 empty).

## Admin panel (app/admin/interpreters.tsx)
Route: registered in Stack with `animation: 'slide_from_right'`.
Access: profile screen admin button visible only in `__DEV__`.
API stubs: `approveInterpreter / rejectInterpreter` mock 800ms delay in dev; call `POST /api/admin/interpreters/:id/approve|reject` in prod.

## Call room (app/call/room.tsx — Phase 4)
Multi-party grid (1/2/3/4+ layouts), draggable PiP (PanResponder + Animated.ValueXY), call bar (Mute/Video/Flip/Pad/End).
All CallBarBtn components have accessibilityLabel, accessibilityHint, accessibilityRole="button".
LiveCaptionsOverlay: mock caption cycling in dev; RoomEvent.TranscriptionReceived in native.
CallNotepadModal: local-only text in dev; LiveKit DataChannel sync in native.
LiveKit is 100% stubbed — no @livekit/react-native anywhere; all guarded by isLiveKitAvailable() returning false.

## Theme engine (Phase 5)
ThemeContext (context/ThemeContext.tsx) provides 4 themes: dark / light / system / deafblind.
- dark: #0F172A bg, #FFFFFF text — DEFAULT
- light: #F8FAFC bg, #0F172A text
- system: resolves against useColorScheme() at runtime
- deafblind: #000000 bg, #FFFF00 text, min touch target 56pt
Persistence: saveDisplayTheme / getDisplayTheme in services/authStorage.ts using the SecureStore→AsyncStorage adapter.
ThemeProvider wraps AuthProvider in app/_layout.tsx. RootLayoutNav uses useTheme().colors.background for Stack contentStyle.
useColors() now delegates to useTheme().colors (not useColorScheme directly).

## Settings tab (app/(tabs)/settings.tsx — Phase 5)
5th tab: Settings (sliders icon). Shows 4 theme option rows with radio indicators + colour swatch previews.
DeafBlind mode shows a prominent #FFFF00 banner when active.
Accessibility info cards: VoiceOver/TalkBack, touch target sizes, captions, notepad.

## Tabs (Phase 5 update)
5 tabs: Dashboard, History, Go Live, Profile, Settings.
All Tabs.Screen entries have tabBarAccessibilityLabel.
NativeTabs SF symbols: house, clock, video, person, slider.horizontal.3.

## EAS config (Phase 5)
eas.json at artifacts/tang-iko-mobile/eas.json — cli ≥ 10.0.0, preview→apk, production→{}.
package.json script: "build:apk": "eas build -p android --profile preview --local"

**Why (theme):** Brand palette is locked for dark/light/system; deafblind deliberately overrides brand for WCAG AAA compliance (yellow-on-black = 19.1:1 contrast).
**Why (admin gate):** Admin panel behind `__DEV__` until a proper admin role/session is added to auth.
