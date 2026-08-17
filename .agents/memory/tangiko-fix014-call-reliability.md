---
name: TangIKO FIX-014 Call Reliability & Audio Routing
description: Architecture decisions for audio routing, reconnection handling, and call reliability in the LiveKit call screen
---

## AudioSession configuration (FIX-014)

### API surface (@livekit/react-native v2.12.0)
- `AudioSession.configureAudio(config: AudioConfiguration)` — MUST be called BEFORE `startAudioSession`
- `AudioSession.startAudioSession()` / `stopAudioSession()` — already present
- `AudioSession.getAudioOutputs(): Promise<string[]>` — returns available device IDs as strings
- `AudioSession.selectAudioOutput(deviceId: string): Promise<void>` — selects output

### Default audio route by call type
- Audio call → `preferredOutputList: ['bluetooth', 'headset', 'earpiece', 'speaker']`, iOS `defaultOutput: 'earpiece'`
- Video call → `preferredOutputList: ['bluetooth', 'headset', 'speaker', 'earpiece']`, iOS `defaultOutput: 'speaker'`
- Configured via `audioTypeOptions: { manageAudioFocus: true, audioMode: 'inCommunication', audioFocusMode: 'gain', audioAttributesUsageType: 'voiceCommunication', audioAttributesContentType: 'speech', audioStreamType: 'voiceCall' }`
- These are the manual values equivalent to `AndroidAudioTypePresets.communication` (not imported to avoid type import friction)

### Web stub required
`liveKitComponents.web.ts` must stub all AudioSession methods including `configureAudio`, `getAudioOutputs`, `selectAudioOutput`, `showAudioRoutePicker` — TypeScript compiles the base `liveKitComponents.ts` which re-exports from `@livekit/react-native` for types.

## Reconnection (FIX-014)

### Event lifecycle
- `RoomEvent.Reconnecting` → `setConnectionState('reconnecting')` — do NOT setConnected(false), keep DB poll running
- `RoomEvent.Reconnected` → `setConnectionState('connected')` + `syncRemoteParticipants()`
- `RoomEvent.Disconnected` → check `intentionalDisconnectRef.current`:
  - If true (user ended/left): do nothing (handleEndOrLeave already called API + navigated)
  - If false (unexpected): call `apiLeaveCall`, setConnectionState('failed'), navigate after 1.8s

### intentionalDisconnectRef pattern (critical)
Set `intentionalDisconnectRef.current = true` BEFORE calling `roomRef.current?.disconnect()` in `handleEndOrLeave`.
This prevents the `RoomEvent.Disconnected` handler from firing a duplicate `apiLeaveCall()` after user-initiated end.

**Why:** `room.disconnect()` fires `RoomEvent.Disconnected` synchronously (or very quickly). If the flag is set after, there's a race condition where the handler fires first and calls the leave API again.

## Duplicate connection prevention (FIX-014)

`isConnectingRef.current` — checked at the TOP of the connect useEffect:
```ts
if (isConnectingRef.current || roomRef.current) return;
isConnectingRef.current = true;
```
Cleared in the cleanup function: `isConnectingRef.current = false`.

**Why:** React strict mode / navigation re-renders can trigger the effect twice for the same `callId`. The `cancelled` ref alone doesn't prevent a second `room.connect()` call from starting before the first one finishes.

## Duration timer (FIX-014)

Timer starts on FIRST transition to `connected === true`, using `timerStartedRef`:
```ts
useEffect(() => {
  if (!connected || timerStartedRef.current) return;
  timerStartedRef.current = true;
  // start interval
}, [connected]);
```

**Why:** The previous implementation started the timer on mount, counting the ringing period as call duration. After a reconnect, the timer must NOT reset to zero — `timerStartedRef` prevents re-starting it.

## connectionState enum

`'connecting' | 'connected' | 'reconnecting' | 'failed'`

Used for the HUD badge only. The `connected: boolean` state is kept for backward compatibility with DB poll, captions visibility, and timer guard. The two are synchronized:
- On first connect: `setConnectionState('connected')` + `setConnected(true)`
- On reconnecting: `setConnectionState('reconnecting')` only (connected stays true)
- On permanent disconnect: `setConnectionState('failed')` only (component navigates away)
