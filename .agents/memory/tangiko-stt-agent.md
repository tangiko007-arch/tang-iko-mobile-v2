---
name: TangIKO Transcription Agent (FIX-011) + Transcript Storage (FIX-012)
description: Architecture and correctness rules for the LiveKit transcription agent, real-time caption overlay, and persistent transcript storage
---

## FIX-011: LiveKit Transcription Agent

### Architecture

```
Mobile participant (livekit-client room)
  ↓ audio tracks via WebRTC
artifacts/transcription-agent (Node.js @livekit/agents v1.6.4 worker)
  → AudioStream(track, 16000, 1) → openai STT({ model: 'gpt-4o-mini-transcribe', useRealtime: false })
  → publishTranscription({ participantIdentity, trackSid: track.sid, segments: [{id, text, startTime, endTime, language:'en', final}] })
  ↓ RoomEvent.TranscriptionReceived (livekit-client)
LiveCaptionsOverlay (mobile component) — ephemeral display only
room.tsx finalSegmentsRef — accumulates FINAL segments for optional save
```

### Agent API facts

- `cli.runApp` takes `WorkerOptions({ agent: fileURLToPath(import.meta.url), agentName:'tangiko-transcription' })`
- `agent` field takes a file path string, NOT an AgentDefinition object
- `SpeechEventType` lives under `stt.SpeechEventType` (not top-level from `@livekit/agents`)
- `track.sid` in `@livekit/rtc-node` is `string | undefined` — must guard before use
- `useRealtime: false` required when routing through Replit AI Integration proxy (Realtime WebSocket not supported by proxy)
- `agentName: 'tangiko-transcription'` must match `AgentDispatchClient.createDispatch(room, agentName)` exactly
- Language: English (`en`) only — OpenAI does not reliably transcribe Ibibio

### Integration
- Uses Replit AI Integration proxy: `AI_INTEGRATIONS_OPENAI_BASE_URL` + `AI_INTEGRATIONS_OPENAI_API_KEY`
- Workflow: `Transcription Agent` → `pnpm --filter @workspace/transcription-agent run dev` (console type, no port)
- API dispatch: `POST /api/calls` fires non-fatal `AgentDispatchClient.createDispatch('tangiko-call-${callId}', 'tangiko-transcription')` via setImmediate

## FIX-012: Persistent Transcript Storage

### DB Tables (created lazily via `initTranscriptTables()` in `src/transcriptDb.ts`)

```sql
call_transcripts (
  id UUID PK, call_id UUID UNIQUE FK→calls, created_by UUID FK→users,
  created_at TIMESTAMPTZ, saved_at TIMESTAMPTZ
)
transcript_segments (
  id UUID PK, transcript_id UUID FK→call_transcripts ON DELETE CASCADE,
  call_id UUID FK→calls, segment_id TEXT NOT NULL,
  speaker_user_id UUID nullable FK→users, speaker_name TEXT,
  text TEXT, started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ,
  sequence_number INT, created_at TIMESTAMPTZ,
  UNIQUE(transcript_id, segment_id)  -- dedup §21
)
```

### API Routes (all in calls.ts or transcripts.ts)
- `POST /api/calls/:id/transcript` — save; participant-only; empty-segments rejected (min 1); dedup by segment_id
- `GET /api/calls/:id/transcript` — fetch with segments ordered by sequence_number; participant-only
- `GET /api/transcripts` — list for authenticated user; newest first; preview text + participant names
- `DELETE /api/transcripts/:id` — created_by only; segments cascade-deleted

### Authorization
- Any historical call participant (including removed/kicked) can save and view
- Only `created_by` can delete
- Admin does NOT automatically get transcript access

### Mobile architecture
- `room.tsx finalSegmentsRef` — useRef accumulating FINAL segments during call; never triggers re-renders
- `seenSegmentIdsRef` — dedup Set to prevent double-accumulation of same segment_id
- `segSeqRef` — monotonic counter for ordering (sequenceNumber)
- After call ends: if `finalSegmentsRef.current.length > 0` → show save prompt Modal (not router.back())
- Save Modal states: save/discard prompt → success state (with View Transcript button)
- Don't Save: clears refs, no DB write, router.back()
- Expo Go mock captions NEVER reach `finalSegmentsRef` (guarded by `isLiveKitAvailable()`)

### Screens
- `app/transcript/[callId].tsx` — viewer; fetches by callId; grouped by speaker; delete with confirmation
- `app/transcripts.tsx` — list screen; pull-to-refresh; delete confirmation; accessed from Profile tab
- Profile tab → "Saved Transcripts" SettingsRow → `/transcripts`

### @types/express v5 breaking change
`req.params[key]` is `string | string[]` — fix: `const { id } = req.params as Record<string, string>;`
All calls.ts route handlers updated with this cast.
