/**
 * TangIKO Transcription Agent — FIX-011
 * ======================================
 * A LiveKit Agents worker that joins dispatched call rooms, subscribes to
 * all participant audio tracks, transcribes them in real-time using the
 * OpenAI gpt-4o-transcribe Realtime API model, and publishes
 * TranscriptionSegment events back into the room.
 *
 * Mobile clients receive segments via RoomEvent.TranscriptionReceived and
 * display them in LiveCaptionsOverlay with speaker attribution.
 *
 * Required environment variables (read automatically by the SDK):
 *   LIVEKIT_URL          wss://... LiveKit server WebSocket URL
 *   LIVEKIT_API_KEY      LiveKit API key
 *   LIVEKIT_API_SECRET   LiveKit API secret
 *   OPENAI_API_KEY       OpenAI API key (for gpt-4o-transcribe STT)
 *
 * Language note (per FIX-011 spec §16):
 *   Language is set to English (en). OpenAI gpt-4o-transcribe does not
 *   reliably transcribe Ibibio — no such support is claimed.
 *
 * Privacy (per FIX-011 spec §17-18):
 *   Audio is streamed to OpenAI for live transcription only. No audio or
 *   transcript text is stored or persisted by this service.
 */

import { defineAgent, stt, WorkerOptions, AutoSubscribe, cli } from '@livekit/agents';
import type { JobContext } from '@livekit/agents';
import { STT } from '@livekit/agents-plugin-openai';
import {
  AudioStream,
  TrackKind,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type RemoteTrackPublication,
} from '@livekit/rtc-node';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// ─── Constants ────────────────────────────────────────────────────────────────

/** Must match the agentName used in AgentDispatchClient.createDispatch(). */
export const AGENT_NAME = 'tangiko-transcription';

const STT_LANGUAGE      = 'en';
const AUDIO_SAMPLE_RATE = 16_000;  // Hz — OpenAI STT expects 16 kHz mono
const AUDIO_CHANNELS    = 1;       // mono

// Simple console-based logger (avoids @livekit/agents `log` factory complexity).
const log = {
  info:  (msg: string, ctx?: unknown) => console.info( `[${AGENT_NAME}] ${msg}`, ctx ?? ''),
  warn:  (msg: string, ctx?: unknown) => console.warn( `[${AGENT_NAME}] ${msg}`, ctx ?? ''),
  debug: (msg: string, ctx?: unknown) => console.debug(`[${AGENT_NAME}] ${msg}`, ctx ?? ''),
};

// ─── Agent definition ─────────────────────────────────────────────────────────
// Exported as `default` so the agents framework can load it from the file path
// passed to WorkerOptions({ agent: fileURLToPath(import.meta.url) }).

export default defineAgent({
  entry: async (ctx: JobContext) => {
    log.info(`Starting for room: ${ctx.room.name}`);

    // Join the room — audio-only (no video needed for speech-to-text).
    await ctx.connect(undefined, AutoSubscribe.AUDIO_ONLY);
    log.info(`Connected to room: ${ctx.room.name}`);

    // One STT engine instance; each participant gets its own independent stream.
    //
    // useRealtime: false — uses the REST audio.transcriptions API rather than
    // the WebSocket Realtime API, which lets us route through the Replit AI
    // Integration proxy (AI_INTEGRATIONS_OPENAI_BASE_URL). Segments appear
    // after each utterance ends (utterance-level latency) which is acceptable
    // for live captions.
    const sttEngine = new STT({
      model:       'gpt-4o-mini-transcribe',
      language:    STT_LANGUAGE,
      useRealtime: false,
      baseURL:     process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
      apiKey:      process.env.AI_INTEGRATIONS_OPENAI_API_KEY ?? 'replit-proxy',
    });

    // Per-track cleanup handles so streams can be closed on unsubscription.
    const activeStreams = new Map<string, { close: () => void }>();

    // ── Transcribe one participant's audio track ──────────────────────────────
    async function startTranscribing(
      track:       RemoteAudioTrack,
      pub:         RemoteTrackPublication,
      participant: RemoteParticipant,
    ): Promise<void> {
      const trackSid = track.sid;
      if (!trackSid) {
        log.warn(`Track has no SID for participant ${participant.identity} — skipping`);
        return;
      }
      const participantIdentity = participant.identity;
      const displayName         = participant.name || participant.identity;

      log.info(`[${displayName}] Starting STT stream`, { trackSid, participantIdentity });

      // AudioStream resamples LiveKit raw PCM to 16 kHz mono for OpenAI STT.
      const audioStream = new AudioStream(track, AUDIO_SAMPLE_RATE, AUDIO_CHANNELS);
      const sttStream   = sttEngine.stream();

      let closed = false;
      activeStreams.set(trackSid, {
        close() {
          if (closed) return;
          closed = true;
          try { sttStream.endInput(); } catch { /* ignore */ }
          try { audioStream.cancel(); } catch { /* ignore */ }
        },
      });

      // ── Feed audio frames to the STT engine (background task) ────────────
      void (async () => {
        try {
          for await (const frame of audioStream) {
            if (closed) break;
            sttStream.pushFrame(frame);
          }
        } catch (err) {
          log.debug(`[${displayName}] Audio feed ended`, err);
        } finally {
          if (!closed) {
            try { sttStream.endInput(); } catch { /* ignore */ }
          }
        }
      })();

      // ── Process transcription events and publish segments to room ─────────
      try {
        for await (const event of sttStream) {
          if (closed) break;

          const alt = event.alternatives?.[0];
          if (!alt) continue;

          const text = alt.text.trim();
          if (!text) continue;

          const isFinal =
            event.type === stt.SpeechEventType.FINAL_TRANSCRIPT ||
            event.type === stt.SpeechEventType.END_OF_SPEECH;

          // Timestamps are in seconds → convert to nanoseconds (BigInt)
          const startNs = BigInt(Math.round((alt.startTime) * 1e9));
          const endNs   = BigInt(Math.round((alt.endTime)   * 1e9));

          try {
            await ctx.room.localParticipant?.publishTranscription({
              participantIdentity,
              trackSid,
              segments: [
                {
                  id:        randomUUID(),
                  text,
                  startTime: startNs,
                  endTime:   endNs,
                  language:  STT_LANGUAGE,
                  final:     isFinal,
                },
              ],
            });
          } catch (pubErr) {
            log.warn(`[${displayName}] Failed to publish transcription (non-fatal)`, pubErr);
          }
        }
      } catch (err) {
        log.warn(`[${displayName}] STT stream error (non-fatal)`, err);
      } finally {
        activeStreams.delete(trackSid);
        log.info(`[${displayName}] STT stream ended`, { trackSid });
      }
    }

    // ── Subscribe to tracks already in the room ───────────────────────────────
    for (const participant of ctx.room.remoteParticipants.values() as Iterable<RemoteParticipant>) {
      for (const pub of participant.trackPublications.values() as Iterable<RemoteTrackPublication>) {
        if (pub.kind === TrackKind.KIND_AUDIO && pub.track) {
          void startTranscribing(pub.track as RemoteAudioTrack, pub, participant);
        }
      }
    }

    // ── Handle tracks published after the agent joins ─────────────────────────
    ctx.room.on(
      'trackSubscribed',
      (track: unknown, pub: RemoteTrackPublication, participant: RemoteParticipant) => {
        if (pub.kind !== TrackKind.KIND_AUDIO) return;
        void startTranscribing(track as RemoteAudioTrack, pub, participant);
      },
    );

    // ── Clean up when a track is unsubscribed ─────────────────────────────────
    ctx.room.on('trackUnsubscribed', (track: unknown) => {
      const t = track as { sid?: string };
      if (!t.sid) return;
      const entry = activeStreams.get(t.sid);
      if (entry) {
        entry.close();
        activeStreams.delete(t.sid);
      }
    });

    // ── Graceful shutdown ─────────────────────────────────────────────────────
    ctx.addShutdownCallback(async () => {
      log.info(`Shutting down for room: ${ctx.room.name}`);
      for (const entry of activeStreams.values()) {
        try { entry.close(); } catch { /* ignore */ }
      }
      activeStreams.clear();
    });

    log.info(`Transcription agent ready — listening for audio in ${ctx.room.name}`);
  },
});

// ─── CLI worker entry point ───────────────────────────────────────────────────
// `cli.runApp` reads the first CLI argument to determine the run mode:
//   dev    — auto-reloads on file changes
//   start  — production worker process
//   connect <url> <token> — direct room connection for testing
//
// The `agent` field is the path to THIS file; the framework loads the
// `export default` AgentDefinition from it when dispatching a job.

cli.runApp(
  new WorkerOptions({
    agent:     fileURLToPath(import.meta.url),
    agentName: AGENT_NAME,
  }),
);
