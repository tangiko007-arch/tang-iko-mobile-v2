/**
 * transcriptDb.ts
 *
 * Lazy table creation and shared helpers for the FIX-012 transcript feature.
 *
 * Tables:
 *   call_transcripts   — one per call, created only when the user explicitly saves
 *   transcript_segments — final caption segments; interim segments are never stored
 *
 * Privacy model:
 *   • No audio, video, or raw media is stored — transcript text only.
 *   • A transcript is created only on explicit user action (Save); live captions
 *     are purely ephemeral and in-memory on the device during the call.
 *   • Segments are deduplicated by (transcript_id, segment_id) to prevent
 *     duplicate delivery of the same final event (§21).
 */

import { pool } from "@workspace/db";

let tablesReady = false;

export async function initTranscriptTables(): Promise<void> {
  if (tablesReady) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS call_transcripts (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      call_id     UUID NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
      created_by  UUID NOT NULL REFERENCES users(id),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      saved_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (call_id)
    );

    CREATE TABLE IF NOT EXISTS transcript_segments (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      transcript_id    UUID NOT NULL REFERENCES call_transcripts(id) ON DELETE CASCADE,
      call_id          UUID NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
      segment_id       TEXT    NOT NULL,
      speaker_user_id  UUID    REFERENCES users(id),
      speaker_name     TEXT    NOT NULL DEFAULT '',
      text             TEXT    NOT NULL,
      started_at       TIMESTAMPTZ,
      ended_at         TIMESTAMPTZ,
      sequence_number  INT     NOT NULL DEFAULT 0,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (transcript_id, segment_id)
    );
  `);

  tablesReady = true;
}

/**
 * Returns true if the given user is (or was) a participant in the given call.
 * Removed/kicked participants retain read access to transcripts of calls they
 * were part of.
 */
export async function verifyCallParticipant(
  callId: string,
  userId: string
): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM call_participants WHERE call_id = $1 AND user_id = $2 LIMIT 1`,
    [callId, userId]
  );
  return (result.rowCount ?? 0) > 0;
}
