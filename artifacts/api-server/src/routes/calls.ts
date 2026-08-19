/**
 * routes/calls.ts
 *
 * Call lifecycle management + LiveKit token endpoint.
 *
 * POST   /api/calls                              — create call
 * POST   /api/calls/force-cleanup                — clear this user's active calls
 * GET    /api/calls/history                      — call history (participant only)
 * GET    /api/calls/:id                          — call detail  (participant only)
 * POST   /api/calls/:id/ringing                  — record participant ringing
 * POST   /api/calls/:id/heartbeat                — refresh call activity
 * POST   /api/calls/:id/accept                   — accept call
 * POST   /api/calls/:id/decline                  — decline call
 * POST   /api/calls/:id/cancel                   — cancel (creator only, pre-connect)
 * POST   /api/calls/:id/end                      — end call (any active participant)
 * POST   /api/calls/:id/leave                    — leave group call
 * POST   /api/calls/:id/participants             — add participant (host only)
 * DELETE /api/calls/:id/participants/:targetId   — remove participant (host only)
 * POST   /api/calls/token                        — LiveKit room token (unchanged)
 */

import { Router, type IRouter } from 'express';
import { pool } from '@workspace/db';
import { randomUUID } from 'crypto';
import { z } from 'zod/v4';
import { AccessToken, AgentDispatchClient, RoomServiceClient, type VideoGrant } from 'livekit-server-sdk';
import { requireAuth } from '../middleware/requireAuth.js';
import { initTranscriptTables, verifyCallParticipant } from '../transcriptDb.js';
import { validateUuidParam } from '../middleware/security.js';
import {
  sendIncomingCallNotification,
  sendCallCancelledNotification,
  getDeviceTokensForUsers,
} from '../services/pushNotifications.js';

const router: IRouter = Router();

// ─── Table initialisation (lazy / idempotent) ─────────────────────────────────
//
// Consistent with the existing project convention of CREATE TABLE IF NOT EXISTS
// run once on module load.

async function ensureCallTables(): Promise<void> {
  // calls — the authoritative call record
  await pool.query(`
    CREATE TABLE IF NOT EXISTS calls (
      id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      call_type     TEXT        NOT NULL CHECK (call_type IN ('audio', 'video')),
      status        TEXT        NOT NULL DEFAULT 'calling',
      created_by    UUID        NOT NULL REFERENCES users(id),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ringing_at    TIMESTAMPTZ,
      connected_at  TIMESTAMPTZ,
      last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at      TIMESTAMPTZ,
      ended_by      UUID        REFERENCES users(id)
    )
  `);
  await pool.query(
    `ALTER TABLE IF EXISTS calls
       ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ`
  );
  await pool.query(
    `UPDATE calls
        SET last_activity_at = COALESCE(last_activity_at, connected_at, ringing_at, created_at)
      WHERE last_activity_at IS NULL`
  );
  await pool.query(
    `ALTER TABLE IF EXISTS calls
       ALTER COLUMN last_activity_at SET DEFAULT NOW(),
       ALTER COLUMN last_activity_at SET NOT NULL`
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_calls_created_by ON calls(created_by)`
  );

  // call_participants — one row per user per call
  await pool.query(`
    CREATE TABLE IF NOT EXISTS call_participants (
      id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      call_id            UUID        NOT NULL REFERENCES calls(id),
      user_id            UUID        NOT NULL REFERENCES users(id),
      participant_status TEXT        NOT NULL DEFAULT 'invited',
      invited_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      joined_at          TIMESTAMPTZ,
      left_at            TIMESTAMPTZ
    )
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_call_participant
    ON call_participants (call_id, user_id)
  `);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_cp_call_id ON call_participants(call_id)`
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_cp_user_id ON call_participants(user_id)`
  );

  // call_events — immutable audit trail for every state transition
  await pool.query(`
    CREATE TABLE IF NOT EXISTS call_events (
      id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      call_id        UUID        NOT NULL REFERENCES calls(id),
      actor_user_id  UUID        REFERENCES users(id),
      event_type     TEXT        NOT NULL,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      metadata       JSONB
    )
  `);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_ce_call_id ON call_events(call_id)`
  );
}

ensureCallTables().catch((err) => {
  console.error('[calls] Failed to ensure call tables:', err);
});

// ─── Minimal queryable interface (works for both Pool and PoolClient) ─────────

interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: any[] }>;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function insertEvent(
  db: Queryable,
  callId: string,
  actorUserId: string | null,
  eventType: string,
  metadata?: object
): Promise<void> {
  await db.query(
    `INSERT INTO call_events (id, call_id, actor_user_id, event_type, metadata)
     VALUES ($1, $2, $3, $4, $5)`,
    [randomUUID(), callId, actorUserId, eventType, metadata ? JSON.stringify(metadata) : null]
  );
}

const ACTIVE_CALL_STATUSES = ['calling', 'ringing', 'connected'] as const;
const CALL_ACTIVITY_TIMEOUT_SECONDS = 30;

/**
 * Mark stale calls involving a user as failed while holding the caller lock.
 * Call and participant updates share the same transaction so a concurrent
 * accept/heartbeat cannot resurrect an ended session.
 */
async function sweepStaleCallsForUser(
  db: Queryable,
  userId: string,
  reason: string,
  forceAll = false,
): Promise<string[]> {
  const { rows } = await db.query(
    `UPDATE calls c
        SET status = 'failed',
            ended_at = COALESCE(ended_at, NOW()),
            last_activity_at = NOW()
      WHERE c.status = ANY($1::text[])
        AND (
          $4::boolean
          OR c.last_activity_at < NOW() - ($2::int * INTERVAL '1 second')
        )
        AND EXISTS (
          SELECT 1
            FROM call_participants cp
           WHERE cp.call_id = c.id
             AND cp.user_id = $3
             AND cp.participant_status NOT IN ('left', 'declined', 'removed')
        )
      RETURNING c.id`,
    [ACTIVE_CALL_STATUSES, CALL_ACTIVITY_TIMEOUT_SECONDS, userId, forceAll],
  );
  const staleIds = rows.map((row: { id: string }) => row.id);
  if (staleIds.length === 0) return staleIds;

  await db.query(
    `UPDATE call_participants
        SET participant_status = 'left', left_at = COALESCE(left_at, NOW())
      WHERE call_id = ANY($1::uuid[])
        AND participant_status NOT IN ('left', 'removed')`,
    [staleIds],
  );
  for (const callId of staleIds) {
    await insertEvent(db, callId, userId, 'call_failed', {
      reason,
      timeoutSeconds: CALL_ACTIVITY_TIMEOUT_SECONDS,
      forced: forceAll,
    });
  }
  return staleIds;
}

async function fetchCallWithParticipants(callId: string) {
  const { rows: callRows } = await pool.query(
    `SELECT * FROM calls WHERE id = $1`, [callId]
  );
  if (!callRows.length) return null;
  const { rows: participants } = await pool.query(
    `SELECT cp.*, u.full_name, u.phone
     FROM call_participants cp
     JOIN users u ON u.id = cp.user_id
     WHERE cp.call_id = $1
     ORDER BY cp.invited_at`,
    [callId]
  );
  return { ...callRows[0], participants };
}

function formatParticipant(p: any) {
  return {
    userId:            p.user_id,
    fullName:          p.full_name ?? null,
    phone:             p.phone,
    participantStatus: p.participant_status,
    invitedAt:         p.invited_at,
    joinedAt:          p.joined_at  ?? null,
    leftAt:            p.left_at    ?? null,
  };
}

function formatCall(c: any) {
  if (!c) return null;
  return {
    id:           c.id,
    callType:     c.call_type,
    status:       c.status,
    createdBy:    c.created_by,
    createdAt:    c.created_at,
    ringingAt:    c.ringing_at   ?? null,
    connectedAt:  c.connected_at ?? null,
    endedAt:      c.ended_at     ?? null,
    endedBy:      c.ended_by     ?? null,
    participants: (c.participants ?? []).map(formatParticipant),
  };
}

// ─── Validation schemas ───────────────────────────────────────────────────────

const CreateCallSchema = z.object({
  callType:       z.enum(['audio', 'video']),
  participantIds: z.array(z.string().uuid()).min(1).max(50),
});

const AddParticipantSchema = z.object({
  userId: z.string().uuid(),
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls  —  create a new call
//
// IMPORTANT: history and token routes are registered below BEFORE /:id so that
// the string literals "history" and "token" are not matched as call IDs.
// ─────────────────────────────────────────────────────────────────────────────

router.post('/', requireAuth, async (req, res) => {
  const parsed = CreateCallSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const { callType, participantIds } = parsed.data;
  const callerId = req.user!.userId;

  // Deduplicate and remove caller from the invited list
  const uniqueInvitees = [...new Set(participantIds)].filter((id) => id !== callerId);
  if (uniqueInvitees.length === 0) {
    res.status(400).json({ error: 'At least one other participant is required' });
    return;
  }

  // ── Stale call timeout (30 s, this caller only) ───────────────────────────
  //
  // A call stuck in setup, or a connected call with no active participants,
  // represents an abandoned session (crash, network drop, app kill, or ring
  // timeout). The mobile client never called /cancel, /leave, or /end.
  //
  // Transition these to 'failed' (not 'ended' or 'cancelled' — it was an
  // unsuccessful call attempt). Preserve the record in call history.
  //
  // Rules:
  //   • Calling/ringing calls with no connected_at are stale setup attempts.
  //   • Connected calls are only stale when every participant has left.
  //   • Only calls with no activity heartbeat for more than 30 seconds
  //   • Only for the current caller (targeted, not a global sweep)
  //
  // Verify all invited users exist (read-only, safe outside the lock)
  const { rows: foundUsers } = await pool.query(
    'SELECT id FROM users WHERE id = ANY($1::uuid[])',
    [uniqueInvitees]
  );
  if (foundUsers.length !== uniqueInvitees.length) {
    res.status(404).json({ error: 'One or more invited users not found' });
    return;
  }

  // ── Single transaction: advisory lock → stale sweep → dup guard → INSERT ──
  //
  // Two identical requests arriving in the same millisecond must not both
  // create a call. We take a transaction-scoped advisory lock keyed on
  // (caller_id, sorted participant ids), so the second request blocks until
  // the first commits, then sees the freshly inserted call in the duplicate
  // guard and returns 409. The lock is released automatically at COMMIT /
  // ROLLBACK, so no lock-wait issues are introduced for the normal
  // non-concurrent path (the lock is uncontended and acquired instantly).
  const lockKey = `${callerId}:${[...uniqueInvitees].sort().join(',')}`;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('tangiko_call_user'), hashtext($1))`,
      [callerId],
    );

    // hashtext() maps the key string to a 32-bit int; combined with a fixed
    // namespace int this gives a two-int advisory lock scoped to this pair.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('tangiko_call_create'), hashtext($1))`,
      [lockKey]
    );

    // ── Stale call timeout sweep (30 s, this caller only) ─────────────────
    // Runs BEFORE the duplicate guard so stale records cannot block new calls.
    const staleIds = await sweepStaleCallsForUser(client, callerId, 'stale_timeout');
    if (staleIds.length > 0) {
      console.info(`[calls] Stale cleanup: ${staleIds.length} call(s) → failed`, staleIds);
    }

    // ── Duplicate active-call guard ────────────────────────────────────────
    //
    // Block a second call only when there is a genuinely unresolved call —
    // one still in 'calling', 'ringing', or 'connected' — between the same
    // caller and at least one of the same participants. Because we hold the
    // advisory lock for this (caller, participants) pair, a concurrent
    // identical request cannot pass this check until our INSERT commits.
    // Phase 5: return structured 409 so the mobile client can offer
    // "Return to Call" / "Cancel Previous Call" instead of a dead-end OK alert.
    const { rows: dupeRows } = await client.query<{ id: string; status: string }>(
      `SELECT c.id, c.status FROM calls c
       JOIN call_participants cp ON cp.call_id = c.id AND cp.user_id = $1
       WHERE c.status IN ('calling', 'ringing', 'connected')
         AND EXISTS (
           SELECT 1 FROM call_participants cp2
           WHERE cp2.call_id = c.id
             AND cp2.user_id = ANY($2::uuid[])
         )
       LIMIT 1`,
      [callerId, uniqueInvitees]
    );
    if (dupeRows.length > 0) {
      await client.query('ROLLBACK');
      res.status(409).json({
        error:  'CALL_ALREADY_ACTIVE',
        callId: dupeRows[0].id,
        status: dupeRows[0].status,
      });
      return;
    }

    const callId = randomUUID();

    await client.query(
      `INSERT INTO calls (id, call_type, status, created_by)
       VALUES ($1, $2, 'calling', $3)`,
      [callId, callType, callerId]
    );

    // Caller is immediately joined
    await client.query(
      `INSERT INTO call_participants (id, call_id, user_id, participant_status, joined_at)
       VALUES ($1, $2, $3, 'joined', NOW())`,
      [randomUUID(), callId, callerId]
    );

    // Invitees start as invited
    for (const inviteeId of uniqueInvitees) {
      await client.query(
        `INSERT INTO call_participants (id, call_id, user_id, participant_status)
         VALUES ($1, $2, $3, 'invited')`,
        [randomUUID(), callId, inviteeId]
      );
    }

    await insertEvent(client, callId, callerId, 'call_created');
    for (const inviteeId of uniqueInvitees) {
      await insertEvent(client, callId, callerId, 'participant_invited', { invitedUserId: inviteeId });
    }

    await client.query('COMMIT');

    const callData = await fetchCallWithParticipants(callId);
    res.status(201).json({ call: formatCall(callData) });

    // ── FCM: notify every invited participant (fire-and-forget, non-blocking) ─
    // Runs after the HTTP response is sent so notification latency never
    // delays the caller.  A failure here does NOT roll back the call record.
    setImmediate(async () => {
      try {
        const { rows: callerRows } = await pool.query<{ full_name: string | null; phone: string }>(
          'SELECT full_name, phone FROM users WHERE id = $1',
          [callerId]
        );
        const callerName = callerRows[0]?.full_name ?? callerRows[0]?.phone ?? 'Unknown';
        const tokens     = await getDeviceTokensForUsers(uniqueInvitees);
        await sendIncomingCallNotification({
          deviceTokens:  tokens,
          callId,
          callType,
          callerUserId:  callerId,
          callerName,
        });
      } catch (err) {
        console.error('[calls] FCM incoming-call notify error (non-fatal):', err);
      }
    });

    // ── Transcription agent dispatch (fire-and-forget, non-blocking) ──────────
    // Asks the TangIKO Transcription Agent worker to join the LiveKit room so
    // that live captions are available to all participants.
    // Non-fatal: if the agent worker is not running, calls proceed normally
    // and captions simply show "Captions unavailable" on the mobile client.
    setImmediate(async () => {
      const livekitUrl     = process.env.LIVEKIT_URL ?? '';
      const livekitHttpUrl = livekitUrl.replace(/^wss?:\/\//, 'https://');
      const apiKey         = process.env.LIVEKIT_API_KEY;
      const apiSecret      = process.env.LIVEKIT_API_SECRET;
      if (!livekitHttpUrl || !apiKey || !apiSecret) return;

      try {
        const agentDispatch = new AgentDispatchClient(livekitHttpUrl, apiKey, apiSecret);
        await agentDispatch.createDispatch(`tangiko-call-${callId}`, 'tangiko-transcription');
        console.info(`[calls] Transcription agent dispatched to room tangiko-call-${callId}`);
      } catch (err) {
        console.warn('[calls] Transcription agent dispatch failed (non-fatal):', err);
      }
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[POST /api/calls]', err);
    res.status(500).json({ error: 'Failed to create call' });
  } finally {
    client.release();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/calls/history  — MUST be registered before /:id
// ─────────────────────────────────────────────────────────────────────────────

router.get('/history', requireAuth, async (req, res) => {
  const userId = req.user!.userId;

  const { rows } = await pool.query(
    `SELECT
       c.id AS call_id,
       c.call_type,
       c.status,
       c.created_by,
       c.created_at,
       c.ringing_at,
       c.connected_at,
       c.ended_at,
       my_p.participant_status AS my_status,
       EXTRACT(EPOCH FROM (c.ended_at - c.connected_at))::int AS duration_seconds
     , EXISTS(
         SELECT 1 FROM call_transcripts ct WHERE ct.call_id = c.id
       ) AS has_transcript
     FROM calls c
     JOIN call_participants my_p ON my_p.call_id = c.id AND my_p.user_id = $1
     ORDER BY c.created_at DESC
     LIMIT 100`,
    [userId]
  );

  // Bulk-fetch participants for all returned calls
  const callIds = rows.map((r) => r.call_id);
  let participantsByCall: Record<string, any[]> = {};
  if (callIds.length > 0) {
    const { rows: allParts } = await pool.query(
      `SELECT cp.call_id, cp.user_id, cp.participant_status,
              cp.invited_at, cp.joined_at, cp.left_at,
              u.full_name, u.phone
       FROM call_participants cp
       JOIN users u ON u.id = cp.user_id
       WHERE cp.call_id = ANY($1::uuid[])`,
      [callIds]
    );
    for (const p of allParts) {
      (participantsByCall[p.call_id] ??= []).push(p);
    }
  }

  const calls = rows.map((row) => {
    const direction = row.created_by === userId ? 'outgoing' : 'incoming';
    // Missed: I was still ringing/invited when the caller cancelled
    const effectiveStatus =
      direction === 'incoming' &&
      row.status === 'cancelled' &&
      ['invited', 'ringing'].includes(row.my_status)
        ? 'missed'
        : row.status;

    return {
      callId:          row.call_id,
      callType:        row.call_type,
      status:          row.status,
      effectiveStatus,
      direction,
      myStatus:        row.my_status,
      createdAt:       row.created_at,
      connectedAt:     row.connected_at ?? null,
      endedAt:         row.ended_at     ?? null,
      durationSeconds: row.duration_seconds ?? null,
      hasTranscript:   row.has_transcript  ?? false,
      participants:    (participantsByCall[row.call_id] ?? []).map(formatParticipant),
    };
  });

  res.json({ calls });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/calls/:id  —  call detail (participant-gated)
// ─────────────────────────────────────────────────────────────────────────────

router.get('/:id', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const callData = await fetchCallWithParticipants(callId);
  if (!callData) {
    res.status(404).json({ error: 'Call not found' });
    return;
  }

  const isParticipant = callData.participants.some((p: any) => p.user_id === userId);
  if (!isParticipant) {
    res.status(403).json({ error: 'Forbidden — you are not a participant in this call' });
    return;
  }

  res.json({ call: formatCall(callData) });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/:id/ringing  —  record that an invited participant is ringing
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/ringing', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows: callRows } = await pool.query(
    'SELECT id, status, ringing_at FROM calls WHERE id = $1', [callId]
  );
  if (!callRows.length) { res.status(404).json({ error: 'Call not found' }); return; }
  const call = callRows[0];

  if (!['calling', 'ringing'].includes(call.status)) {
    res.status(409).json({ error: 'Call is not in a ringable state' });
    return;
  }

  const { rows: partRows } = await pool.query(
    `SELECT participant_status FROM call_participants
     WHERE call_id = $1 AND user_id = $2`,
    [callId, userId]
  );
  if (!partRows.length || !['invited', 'ringing'].includes(partRows[0].participant_status)) {
    res.status(403).json({ error: 'Forbidden — not an invited participant' });
    return;
  }

  const participantUpdate = await pool.query(
    `UPDATE call_participants SET participant_status = 'ringing'
     WHERE call_id = $1
       AND user_id = $2
       AND participant_status IN ('invited', 'ringing')
     RETURNING id`,
    [callId, userId]
  );
  if (!participantUpdate.rowCount) {
    res.status(409).json({ error: 'Call participant is no longer ringable' });
    return;
  }

  const callUpdate = await pool.query(
    `UPDATE calls
     SET status = 'ringing',
         ringing_at = COALESCE(ringing_at, NOW()),
         last_activity_at = NOW()
     WHERE id = $1 AND status IN ('calling', 'ringing')
     RETURNING id`,
    [callId]
  );
  if (!callUpdate.rowCount) {
    res.status(409).json({ error: 'Call is no longer in a ringable state' });
    return;
  }

  await insertEvent(pool, callId, userId, 'participant_ringing');
  res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/force-cleanup — fail every active call for the current user
// ─────────────────────────────────────────────────────────────────────────────

router.post('/force-cleanup', requireAuth, async (req, res) => {
  const userId = req.user!.userId;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('tangiko_call_user'), hashtext($1))`,
      [userId],
    );
    const callIds = await sweepStaleCallsForUser(
      client,
      userId,
      'client_force_cleanup',
      true,
    );
    await client.query('COMMIT');
    res.json({ ok: true, cleanedCount: callIds.length, callIds });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('[POST /api/calls/force-cleanup]', err);
    res.status(500).json({ error: 'Failed to clean up stale calls' });
  } finally {
    client.release();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/:id/heartbeat — refresh activity for an active participant
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/heartbeat', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;
  const result = await pool.query(
    `UPDATE calls c
        SET last_activity_at = NOW()
      WHERE c.id = $1
        AND c.status = ANY($2::text[])
        AND EXISTS (
          SELECT 1 FROM call_participants cp
           WHERE cp.call_id = c.id
             AND cp.user_id = $3
             AND cp.participant_status IN ('joined', 'accepted', 'ringing', 'invited')
             AND cp.left_at IS NULL
        )
      RETURNING c.id`,
    [callId, ACTIVE_CALL_STATUSES, userId],
  );
  if (!result.rowCount) {
    res.status(409).json({ error: 'Call is no longer active for this participant' });
    return;
  }
  res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/:id/accept
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/accept', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Lock the call before changing participant state. This serializes accept
    // with stale cleanup and prevents a failed call from being resurrected as
    // connected while retaining ended_at.
    const { rows: callRows } = await client.query(
      'SELECT id, status FROM calls WHERE id = $1 FOR UPDATE', [callId]
    );
    if (!callRows.length) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    const call = callRows[0];

    // Allow accepting while calling, ringing, or already connected.
    // In a group call the call transitions to 'connected' as soon as the first
    // invitee accepts; remaining invited participants must still be able to join.
    if (!['calling', 'ringing', 'connected'].includes(call.status)) {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'Call cannot be accepted in its current state' });
      return;
    }

    const { rows: partRows } = await client.query(
      `SELECT participant_status FROM call_participants
       WHERE call_id = $1 AND user_id = $2
       FOR UPDATE`,
      [callId, userId]
    );
    if (!partRows.length || !['invited', 'ringing'].includes(partRows[0].participant_status)) {
      await client.query('ROLLBACK');
      res.status(403).json({ error: 'Forbidden — not an invited participant' });
      return;
    }

    await client.query(
      `UPDATE call_participants SET participant_status = 'joined', joined_at = NOW()
       WHERE call_id = $1 AND user_id = $2`,
      [callId, userId]
    );

    // Transition to connected — use COALESCE so we never overwrite an existing timestamp.
    await client.query(
      `UPDATE calls
       SET status = 'connected',
           connected_at = COALESCE(connected_at, NOW()),
           last_activity_at = NOW(),
           ended_at = NULL
       WHERE id = $1`,
      [callId]
    );

    await insertEvent(client, callId, userId, 'participant_accepted');
    await insertEvent(client, callId, userId, 'call_connected');
    await client.query('COMMIT');

    const callData = await fetchCallWithParticipants(callId);
    res.json({ call: formatCall(callData) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error(`[POST /api/calls/${callId}/accept]`, err);
    res.status(500).json({ error: 'Failed to accept call' });
  } finally {
    client.release();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/:id/decline
// Group calls: one decline does NOT kill the whole call unless everyone declines.
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/decline', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows: callRows } = await pool.query(
    'SELECT id, status, created_by FROM calls WHERE id = $1', [callId]
  );
  if (!callRows.length) { res.status(404).json({ error: 'Call not found' }); return; }
  const call = callRows[0];

  // Allow declining while calling, ringing, or already connected.
  // In a group call the call becomes 'connected' as soon as one invitee accepts;
  // others who have not yet responded must still be able to decline.
  if (!['calling', 'ringing', 'connected'].includes(call.status)) {
    res.status(409).json({ error: 'Call cannot be declined in its current state' });
    return;
  }

  const { rows: partRows } = await pool.query(
    `SELECT participant_status FROM call_participants
     WHERE call_id = $1 AND user_id = $2`,
    [callId, userId]
  );
  if (!partRows.length || !['invited', 'ringing'].includes(partRows[0].participant_status)) {
    res.status(403).json({ error: 'Forbidden — not an invited participant or already responded' });
    return;
  }

  await pool.query(
    `UPDATE call_participants SET participant_status = 'declined'
     WHERE call_id = $1 AND user_id = $2`,
    [callId, userId]
  );
  await insertEvent(pool, callId, userId, 'participant_declined');

  // Close the call only if no non-creator participant is still active or pending
  const { rows: activeRows } = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM call_participants
     WHERE call_id = $1
       AND user_id  != $2
       AND participant_status IN ('invited', 'ringing', 'joined', 'accepted')`,
    [callId, call.created_by]
  );
  if (activeRows[0].cnt === 0 && ['calling', 'ringing'].includes(call.status)) {
    await pool.query(
      `UPDATE calls SET status = 'declined', ended_at = NOW() WHERE id = $1`, [callId]
    );
    await insertEvent(pool, callId, userId, 'call_declined');
  }

  res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/:id/fail  —  mark a call as failed (e.g. LiveKit connection error)
// Only valid when the call has not yet reached a final state.
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/fail', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows: callRows } = await pool.query(
    'SELECT id, status FROM calls WHERE id = $1', [callId]
  );
  if (!callRows.length) { res.status(404).json({ error: 'Call not found' }); return; }
  const call = callRows[0];

  // Do not overwrite an already final state — return 409 (idempotent-safe)
  const FINAL_STATUSES = ['completed', 'declined', 'cancelled', 'failed'];
  if (FINAL_STATUSES.includes(call.status)) {
    res.status(409).json({ error: 'Call is already in a final state' });
    return;
  }

  // Must be a participant in the call
  const { rows: partRows } = await pool.query(
    'SELECT id FROM call_participants WHERE call_id = $1 AND user_id = $2',
    [callId, userId]
  );
  if (!partRows.length) {
    res.status(403).json({ error: 'Forbidden — not a participant in this call' });
    return;
  }

  await pool.query(
    `UPDATE calls SET status = 'failed', ended_at = NOW(), ended_by = $2 WHERE id = $1`,
    [callId, userId]
  );
  // Mark all still-pending participants as left
  await pool.query(
    `UPDATE call_participants SET participant_status = 'left', left_at = NOW()
     WHERE call_id = $1 AND participant_status IN ('invited', 'ringing', 'accepted', 'joined')`,
    [callId]
  );
  await insertEvent(pool, callId, userId, 'call_failed');
  res.json({ ok: true });
});

// POST /api/calls/:id/cancel  —  creator cancels before first acceptance
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/cancel', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows: callRows } = await pool.query(
    'SELECT id, status, created_by FROM calls WHERE id = $1', [callId]
  );
  if (!callRows.length) { res.status(404).json({ error: 'Call not found' }); return; }
  const call = callRows[0];

  if (call.created_by !== userId) {
    res.status(403).json({ error: 'Forbidden — only the call creator can cancel' });
    return;
  }
  if (!['calling', 'ringing'].includes(call.status)) {
    res.status(409).json({ error: 'Can only cancel a call that has not yet connected' });
    return;
  }

  await pool.query(
    `UPDATE calls SET status = 'cancelled', ended_at = NOW(), ended_by = $2,
                     last_activity_at = NOW()
     WHERE id = $1`,
    [callId, userId]
  );
  await insertEvent(pool, callId, userId, 'call_cancelled');

  // ── Move ALL non-terminal participants to 'left' ──────────────────────────
  // This must happen synchronously (before the response) so that the duplicate-
  // call guard in POST /api/calls immediately sees a clean state.  Without this,
  // the caller's own 'joined' record and any 'invited'/'ringing' interpreter
  // records remain on the cancelled call and cause a false 409 if the guard
  // ever filters on participant_status.  Also prevents orphan rows in history.
  await pool.query(
    `UPDATE call_participants
     SET participant_status = 'left', left_at = NOW()
     WHERE call_id = $1
       AND participant_status NOT IN ('left', 'removed')`,
    [callId]
  );

  res.json({ ok: true });

  // ── FCM: tell still-ringing/invited participants the call was cancelled ───
  // Fetched AFTER the participant-status update so device-token lookup still
  // works (user_id rows exist; we only need the ids, not the status).
  // Fire-and-forget, non-blocking.
  setImmediate(async () => {
    try {
      const { rows: invitedParts } = await pool.query<{ user_id: string }>(
        // status is now 'left' — query by call_id and left_at = NOW() window
        // to find everyone who was just cancelled (left within the last 5 s)
        `SELECT user_id FROM call_participants
         WHERE call_id = $1 AND left_at >= NOW() - INTERVAL '5 seconds'`,
        [callId]
      );
      const invitedIds = invitedParts.map((r) => r.user_id).filter((id) => id !== userId);
      if (invitedIds.length > 0) {
        const tokens = await getDeviceTokensForUsers(invitedIds);
        await sendCallCancelledNotification({ deviceTokens: tokens, callId });
      }
    } catch (err) {
      console.error('[calls] FCM cancel notify error (non-fatal):', err);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/:id/end  —  end call (any active participant)
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/end', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows: callRows } = await pool.query(
    'SELECT id, status FROM calls WHERE id = $1', [callId]
  );
  if (!callRows.length) { res.status(404).json({ error: 'Call not found' }); return; }
  const call = callRows[0];

  if (!['calling', 'ringing', 'connected'].includes(call.status)) {
    res.status(409).json({ error: 'Call is already ended' });
    return;
  }

  const { rows: partRows } = await pool.query(
    'SELECT id FROM call_participants WHERE call_id = $1 AND user_id = $2',
    [callId, userId]
  );
  if (!partRows.length) {
    res.status(403).json({ error: 'Forbidden — not a participant in this call' });
    return;
  }

  await pool.query(
    `UPDATE calls SET status = 'completed', ended_at = NOW(), ended_by = $2
     WHERE id = $1`,
    [callId, userId]
  );
  // Mark all still-active participants as left
  await pool.query(
    `UPDATE call_participants SET participant_status = 'left', left_at = NOW()
     WHERE call_id = $1 AND participant_status IN ('joined', 'accepted', 'invited', 'ringing')`,
    [callId]
  );
  await insertEvent(pool, callId, userId, 'call_completed');
  res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/:id/leave  —  leave a group call (others continue)
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/leave', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows: callRows } = await pool.query(
    'SELECT id, status FROM calls WHERE id = $1', [callId]
  );
  if (!callRows.length) { res.status(404).json({ error: 'Call not found' }); return; }
  const call = callRows[0];

  if (!['calling', 'ringing', 'connected'].includes(call.status)) {
    res.status(409).json({ error: 'Call is already ended' });
    return;
  }

  const { rows: partRows } = await pool.query(
    `SELECT participant_status FROM call_participants
     WHERE call_id = $1 AND user_id = $2`,
    [callId, userId]
  );
  if (!partRows.length || ['left', 'declined', 'removed'].includes(partRows[0].participant_status)) {
    res.status(409).json({ error: 'Not an active participant' });
    return;
  }

  await pool.query(
    `UPDATE call_participants SET participant_status = 'left', left_at = NOW()
     WHERE call_id = $1 AND user_id = $2`,
    [callId, userId]
  );
  await insertEvent(pool, callId, userId, 'participant_left');

  // If ≤1 active participant remains (joined or accepted), auto-complete the call
  const { rows: activeRows } = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM call_participants
     WHERE call_id = $1 AND participant_status IN ('joined', 'accepted')`,
    [callId]
  );
  if (activeRows[0].cnt <= 1) {
    await pool.query(
      `UPDATE calls SET status = 'completed', ended_at = NOW(), ended_by = $2,
                       last_activity_at = NOW()
       WHERE id = $1`,
      [callId, userId]
    );
    await pool.query(
      `UPDATE call_participants SET participant_status = 'left', left_at = NOW()
       WHERE call_id = $1 AND participant_status IN ('joined', 'accepted', 'invited', 'ringing')`,
      [callId]
    );
    await insertEvent(pool, callId, userId, 'call_completed');
  }

  res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/:id/participants  —  add participant during call (host only)
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/participants', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const parsed = AddParticipantSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }
  const { userId: newUserId } = parsed.data;

  const { rows: callRows } = await pool.query(
    'SELECT id, status, call_type, created_by FROM calls WHERE id = $1', [callId]
  );
  if (!callRows.length) { res.status(404).json({ error: 'Call not found' }); return; }
  const call = callRows[0];

  if (call.created_by !== userId) {
    res.status(403).json({ error: 'Forbidden — only the call host can add participants' });
    return;
  }
  if (call.status !== 'connected') {
    res.status(409).json({ error: 'Can only add participants to a connected call' });
    return;
  }

  const { rows: userRows } = await pool.query(
    'SELECT id FROM users WHERE id = $1', [newUserId]
  );
  if (!userRows.length) { res.status(404).json({ error: 'User not found' }); return; }

  const { rows: existingPart } = await pool.query(
    `SELECT participant_status FROM call_participants
     WHERE call_id = $1 AND user_id = $2`,
    [callId, newUserId]
  );

  if (existingPart.length && existingPart[0].participant_status !== 'removed') {
    res.status(409).json({ error: 'User is already a participant in this call' });
    return;
  }

  // Re-invite if previously removed, otherwise insert fresh
  if (existingPart.length) {
    await pool.query(
      `UPDATE call_participants
       SET participant_status = 'invited', invited_at = NOW(), left_at = NULL
       WHERE call_id = $1 AND user_id = $2`,
      [callId, newUserId]
    );
  } else {
    await pool.query(
      `INSERT INTO call_participants (id, call_id, user_id, participant_status)
       VALUES ($1, $2, $3, 'invited')`,
      [randomUUID(), callId, newUserId]
    );
  }

  await insertEvent(pool, callId, userId, 'participant_added', { addedUserId: newUserId });

  const { rows: newPart } = await pool.query(
    `SELECT cp.*, u.full_name, u.phone
     FROM call_participants cp
     JOIN users u ON u.id = cp.user_id
     WHERE cp.call_id = $1 AND cp.user_id = $2`,
    [callId, newUserId]
  );

  res.status(201).json({ participant: formatParticipant(newPart[0]) });

  // ── FCM: notify newly added participant (fire-and-forget) ─────────────────
  // Must run after res is sent so notification latency never delays the HTTP response.
  setImmediate(async () => {
    try {
      const { rows: hostRows } = await pool.query<{ full_name: string | null; phone: string }>(
        'SELECT full_name, phone FROM users WHERE id = $1', [userId]
      );
      const callerName = hostRows[0]?.full_name ?? hostRows[0]?.phone ?? 'Unknown';
      const tokens     = await getDeviceTokensForUsers([newUserId]);
      await sendIncomingCallNotification({
        deviceTokens:  tokens,
        callId,
        callType:      call.call_type as 'audio' | 'video',
        callerUserId:  userId,
        callerName,
      });
    } catch (err) {
      console.error('[calls] FCM add-participant notify error (non-fatal):', err);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/calls/:id/participants/:targetId  —  remove participant (host only)
// ─────────────────────────────────────────────────────────────────────────────

router.delete('/:id/participants/:targetId', requireAuth, validateUuidParam('id', 'targetId'), async (req, res) => {
  const { id: callId, targetId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows: callRows } = await pool.query(
    'SELECT id, status, created_by FROM calls WHERE id = $1', [callId]
  );
  if (!callRows.length) { res.status(404).json({ error: 'Call not found' }); return; }
  const call = callRows[0];

  if (call.created_by !== userId) {
    res.status(403).json({ error: 'Forbidden — only the call host can remove participants' });
    return;
  }
  if (targetId === userId) {
    res.status(400).json({ error: 'Use POST /:id/leave to leave the call yourself' });
    return;
  }

  const { rows: partRows } = await pool.query(
    `SELECT participant_status FROM call_participants
     WHERE call_id = $1 AND user_id = $2`,
    [callId, targetId]
  );
  if (!partRows.length || ['left', 'declined', 'removed'].includes(partRows[0].participant_status)) {
    res.status(404).json({ error: 'Participant not found or already inactive' });
    return;
  }

  await pool.query(
    `UPDATE call_participants SET participant_status = 'removed', left_at = NOW()
     WHERE call_id = $1 AND user_id = $2`,
    [callId, targetId]
  );
  await insertEvent(pool, callId, userId, 'participant_removed', { removedUserId: targetId });
  res.json({ ok: true });

  // ── FCM cancel + LiveKit room kick (fire-and-forget) ─────────────────────
  setImmediate(async () => {
    // 1. Notify removed participant via FCM
    try {
      const tokens = await getDeviceTokensForUsers([targetId]);
      await sendCallCancelledNotification({ deviceTokens: tokens, callId });
    } catch (err) {
      console.error('[calls] FCM remove-participant notify error (non-fatal):', err);
    }

    // 2. Kick from LiveKit room using RoomServiceClient
    // Convert wss:// → https:// for the REST API endpoint
    const livekitUrl    = process.env.LIVEKIT_URL ?? '';
    const livekitHttpUrl = livekitUrl.replace(/^wss?:\/\//, 'https://');
    if (livekitHttpUrl && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET) {
      try {
        const roomSvc = new RoomServiceClient(
          livekitHttpUrl,
          process.env.LIVEKIT_API_KEY,
          process.env.LIVEKIT_API_SECRET
        );
        // Identity in the LiveKit room is the users.id UUID (set by the token route)
        await roomSvc.removeParticipant(`tangiko-call-${callId}`, targetId);
      } catch (err) {
        // Non-fatal: removed participant may not be connected to the room yet,
        // or may have already disconnected. Token route already blocks re-entry.
        console.warn('[calls] LiveKit room kick error (non-fatal):', err);
      }
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/calls/token  —  LiveKit room token  (FIX-008: secured)
//
// Now requires authentication. Accepts { callId } and derives identity +
// room name server-side. Mobile can never choose its own identity or room.
//
// Auth flow:
//   JWT user → callId → verify call_participants membership → issue token
//
// Room name: tangiko-call-<callId>  (deterministic, one room per DB call)
// Identity:  userId  (backend-controlled, never supplied by client)
// ─────────────────────────────────────────────────────────────────────────────

const TokenRequestSchema = z.object({
  callId: z.string().uuid(),
});

router.post('/token', requireAuth, async (req, res) => {
  const parsed = TokenRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const { callId } = parsed.data;
  const userId = req.user!.userId;

  // Verify the call exists and is in an active state
  const { rows: callRows } = await pool.query(
    'SELECT id, status FROM calls WHERE id = $1',
    [callId]
  );
  if (!callRows.length) {
    res.status(404).json({ error: 'Call not found' });
    return;
  }
  const call = callRows[0];

  if (!['calling', 'ringing', 'connected'].includes(call.status)) {
    res.status(409).json({ error: 'Call is no longer active' });
    return;
  }

  // Verify the authenticated user is a participant with a status that permits
  // media room access (joined = caller, invited/ringing = callee not yet answered).
  const { rows: partRows } = await pool.query(
    `SELECT cp.participant_status, u.full_name, u.phone
     FROM call_participants cp
     JOIN users u ON u.id = cp.user_id
     WHERE cp.call_id = $1 AND cp.user_id = $2`,
    [callId, userId]
  );
  if (!partRows.length) {
    res.status(403).json({ error: 'Forbidden — you are not a participant in this call' });
    return;
  }
  const part = partRows[0];
  const allowedStatuses = ['joined', 'invited', 'ringing', 'accepted'];
  if (!allowedStatuses.includes(part.participant_status)) {
    res.status(403).json({ error: 'Forbidden — your participant status does not permit media access' });
    return;
  }

  // Backend derives identity and room name — mobile supplies neither
  const identity = userId;
  const participantName = (part.full_name as string | null) ?? (part.phone as string);
  // Deterministic room name: one LiveKit room per database call
  const roomName = `tangiko-call-${callId}`;

  if (!process.env.LIVEKIT_API_KEY || !process.env.LIVEKIT_API_SECRET) {
    if (process.env.NODE_ENV !== 'production') {
      res.json({
        token:    'dev_stub_token_no_livekit_credentials',
        wsUrl:    process.env.LIVEKIT_URL ?? 'wss://dev.livekit.example',
        roomName,
        _stub:    true,
      });
      return;
    }
    res.status(503).json({ error: 'LiveKit credentials not configured' });
    return;
  }

  const grant: VideoGrant = {
    room:           roomName,
    roomJoin:       true,
    canPublish:     true,
    canSubscribe:   true,
    canPublishData: true,
  };

  const lkToken = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    { identity, name: participantName, ttl: '2h' }
  );
  lkToken.addGrant(grant);

  const wsUrl = process.env.LIVEKIT_URL;
  const wsUrlValid = (() => {
    if (!wsUrl) return false;
    try {
      const { protocol } = new URL(wsUrl);
      return protocol === 'ws:' || protocol === 'wss:';
    } catch { return false; }
  })();

  if (!wsUrlValid) {
    console.error(
      `[calls/token] LIVEKIT_URL is ${wsUrl ? `invalid ("${wsUrl}")` : 'not set'}`
    );
    if (process.env.NODE_ENV === 'production') {
      res.status(503).json({ error: 'LiveKit server URL not configured or is invalid' });
      return;
    }
  }

  res.json({
    token:    await lkToken.toJwt(),
    wsUrl:    wsUrlValid ? wsUrl! : 'wss://your-livekit-server.example',
    roomName,
  });
});

// ── POST /api/calls/:id/transcript — save a transcript ──────────────────────
//
// Accepts an array of FINAL caption segments from the client.
// Only a participant in the call may save. One transcript per call (UNIQUE
// constraint); re-posting merges additional segments via ON CONFLICT DO NOTHING.
// No audio, video, or interim text is accepted or stored.

const SaveSegmentSchema = z.object({
  segmentId:      z.string().min(1),
  speakerUserId:  z.string().uuid().optional(),
  speakerName:    z.string().default(''),
  text:           z.string().min(1),
  startedAt:      z.string().optional(),
  endedAt:        z.string().optional(),
  sequenceNumber: z.number().int().nonnegative(),
});

const SaveTranscriptBody = z.object({
  segments: z.array(SaveSegmentSchema).min(1),
});

router.post('/:id/transcript', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const parsed = SaveTranscriptBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid segment data' });
    return;
  }
  const { segments } = parsed.data;

  await initTranscriptTables();

  const isParticipant = await verifyCallParticipant(callId, userId);
  if (!isParticipant) {
    res.status(403).json({ error: 'Not a participant in this call' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Upsert transcript record — one per call, refresh saved_at on re-save
    const tResult = await client.query(
      `INSERT INTO call_transcripts (call_id, created_by)
       VALUES ($1, $2)
       ON CONFLICT (call_id) DO UPDATE SET saved_at = NOW()
       RETURNING *`,
      [callId, userId]
    );
    const transcript = tResult.rows[0];

    // Insert segments — silently skip exact duplicates (dedup by segment_id)
    for (const seg of segments) {
      await client.query(
        `INSERT INTO transcript_segments
           (transcript_id, call_id, segment_id,
            speaker_user_id, speaker_name, text,
            started_at, ended_at, sequence_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (transcript_id, segment_id) DO NOTHING`,
        [
          transcript.id,
          callId,
          seg.segmentId,
          seg.speakerUserId ?? null,
          seg.speakerName,
          seg.text,
          seg.startedAt  ?? null,
          seg.endedAt    ?? null,
          seg.sequenceNumber,
        ]
      );
    }

    await client.query('COMMIT');
    res.status(201).json({ transcript });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[calls POST /:id/transcript] error:', err);
    res.status(500).json({ error: 'Failed to save transcript' });
  } finally {
    client.release();
  }
});

// ── GET /api/calls/:id/transcript — fetch saved transcript for a call ────────

router.get('/:id/transcript', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: callId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  await initTranscriptTables();

  const isParticipant = await verifyCallParticipant(callId, userId);
  if (!isParticipant) {
    res.status(403).json({ error: 'Not a participant in this call' });
    return;
  }

  const tResult = await pool.query(
    `SELECT t.*, c.call_type, c.started_at AS call_started_at
       FROM call_transcripts t
       JOIN calls c ON c.id = t.call_id
      WHERE t.call_id = $1`,
    [callId]
  );

  if ((tResult.rowCount ?? 0) === 0) {
    res.status(404).json({ error: 'No transcript found for this call' });
    return;
  }

  const transcript = tResult.rows[0];
  const sResult = await pool.query(
    `SELECT * FROM transcript_segments
      WHERE transcript_id = $1
      ORDER BY sequence_number ASC, started_at ASC NULLS LAST`,
    [transcript.id]
  );

  res.json({ transcript, segments: sResult.rows });
});

export default router;

