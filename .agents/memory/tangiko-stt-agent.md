---
name: TangIKO Transcription Agent (FIX-011)
description: Architecture and correctness rules for the LiveKit transcription agent and real-time caption overlay
---

## Architecture

```
Mobile participant (livekit-client room)
  ↓ audio tracks via WebRTC
artifacts/transcription-agent (Node.js @livekit/agents v1.6.4 worker)
  → AudioStream(track, 16000, 1) → openai STT({ model: 'gpt-4o-transcribe', useRealtime: true })
  → publishTranscription({ participantIdentity, trackSid: track.sid, segments: [{id, text, startTime, endTime, language:'en', final}] })
  ↓ RoomEvent.TranscriptionReceived (livekit-client)
LiveCaptionsOverlay (mobile component)
  → shows speaker + text, partial updates in-place, final → fade out after LINGER_MS=4500
```

## Key API facts

- `cli.runApp` takes `ServerOptions/WorkerOptions` with `agent: string` (file path via `fileURLToPath(import.meta.url)`), NOT an `AgentDefinition` object
- Agent definition must be `export default` from the entry file
- `SpeechEventType` lives under `stt.SpeechEventType` (not top-level export from `@livekit/agents`)
- `log` from `@livekit/agents` is `() => Logger` — call `log()` not `log.child(...)`. We avoid it; use console.log
- `track.sid` in `@livekit/rtc-node` is `string | undefined` — must guard before use
- `AudioStream(track, sampleRate, channels)` constructor — 16kHz mono for OpenAI STT
- `@livekit/rtc-node` is a peer dep of `@livekit/agents`; add as explicit dep for TS to resolve types
- Use `"moduleResolution": "bundler"` in tsconfig for the agent package (NodeNext is too strict)
- `WorkerOptions.agentName` must match `AgentDispatchClient.createDispatch(room, agentName)` exactly — use `'tangiko-transcription'`

## Dispatch

- API server (`calls.ts`) dispatches agent via `AgentDispatchClient` after `POST /api/calls` in a `setImmediate` block (non-fatal)
- Room name: `tangiko-call-${callId}`
- Agent name: `'tangiko-transcription'`
- All `req.params` access in `calls.ts` cast with `as Record<string, string>` to fix @types/express v5 breaking type change

## Mobile overlay

- `LiveCaptionsOverlay` accepts `room: Room | null` from `livekit-client` — uses state (not ref) in `room.tsx` so the effect re-runs when room connects
- Handler param type: `Participant` (not `RemoteParticipant`) — `TranscriptionReceived` event provides base `Participant`
- Interim segments (final=false): update in-place, no fade-out timer
- Final segments: linger LINGER_MS=4500ms then fade out
- No captions after UNAVAILABLE_TIMEOUT_MS=12000ms → show "Captions unavailable"
- Mock MOCK_CAPTIONS cycle ONLY when `!isLiveKitAvailable()` (Expo Go/web only)

## Language limitation

English (en) only. OpenAI gpt-4o-transcribe does NOT reliably transcribe Ibibio.

## Workflow

- Name: `Transcription Agent`
- Command: `pnpm --filter @workspace/transcription-agent run dev`
- Output type: console (no HTTP port)
- Does NOT auto-start — requires OPENAI_API_KEY

## @types/express v5 breaking change

In @types/express@5.x, `req.params[key]` is `string | string[]` not `string`.
Fix: `const { id } = req.params as Record<string, string>;` at each route handler.
