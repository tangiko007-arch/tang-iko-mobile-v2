/**
 * routes/emergency.ts  (FIX-016)
 *
 * Real emergency interpreter dispatch & matching.
 *
 * State machine: pending → searching → accepted → (via LiveKit) connected → completed | cancelled | failed
 *
 * Route order: literal paths MUST be registered before /:id param routes.
 *
 * POST /api/emergency/request-interpreter   — submit emergency request
 * POST /api/emergency/availability          — interpreter sets availability
 * GET  /api/emergency/my-offers             — interpreter's pending offers
 * GET  /api/emergency/:id                   — request detail (requester or matched interp)
 * POST /api/emergency/:id/accept            — interpreter accepts (atomic, race-safe)
 * POST /api/emergency/:id/decline           — interpreter declines (request stays searching)
 * POST /api/emergency/:id/cancel            — requester cancels
 */

import { Router, type IRouter } from 'express';
import { z }                    from 'zod/v4';
import { pool }                 from '@workspace/db';
import { randomUUID }           from 'crypto';
import { AccessToken, AgentDispatchClient } from 'livekit-server-sdk';
import { requireAuth }          from '../middleware/requireAuth.js';
import { validateUuidParam, emergencyCreateLimiter } from '../middleware/security.js';
import {
  getDeviceTokensForUsers,
  sendEmergencyRequestNotification,
  sendEmergencyMatchedNotification,
  sendEmergencyTakenNotification,
  sendEmergencyCancelledNotification,
} from '../services/pushNotifications.js';

const router: IRouter = Router();

// ─── DB bootstrap ─────────────────────────────────────────────────────────────
// Creates / migrates all tables required for the emergency dispatch system.
// Uses CREATE TABLE IF NOT EXISTS + ADD COLUMN IF NOT EXISTS so existing data
// is never destroyed.

async function ensureEmergencyTables(): Promise<void> {
  // Full schema (if the table doesn't exist yet)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS emergency_requests (
      id                     UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id                UUID         NOT NULL REFERENCES users(id),
      user_name              TEXT,
      user_phone             TEXT         NOT NULL,
      lga                    TEXT,
      address_details        TEXT,
      latitude               DOUBLE PRECISION,
      longitude              DOUBLE PRECISION,
      situation_description  TEXT,
      priority               TEXT         NOT NULL DEFAULT 'normal',
      status                 TEXT         NOT NULL DEFAULT 'searching',
      matched_interpreter_id UUID         REFERENCES users(id),
      matched_at             TIMESTAMPTZ,
      accepted_at            TIMESTAMPTZ,
      connected_at           TIMESTAMPTZ,
      completed_at           TIMESTAMPTZ,
      cancelled_at           TIMESTAMPTZ,
      call_id                UUID,
      created_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )
  `);

  // Additive columns for tables that existed before FIX-016
  const newCols: [string, string][] = [
    ['priority',               "TEXT NOT NULL DEFAULT 'normal'"],
    ['matched_interpreter_id', 'UUID'],
    ['matched_at',             'TIMESTAMPTZ'],
    ['accepted_at',            'TIMESTAMPTZ'],
    ['connected_at',           'TIMESTAMPTZ'],
    ['completed_at',           'TIMESTAMPTZ'],
    ['cancelled_at',           'TIMESTAMPTZ'],
    ['call_id',                'UUID'],
  ];
  for (const [col, typ] of newCols) {
    await pool.query(
      `ALTER TABLE emergency_requests ADD COLUMN IF NOT EXISTS ${col} ${typ}`
    );
  }

  // Offers table — tracks which interpreter received which emergency offer
  await pool.query(`
    CREATE TABLE IF NOT EXISTS emergency_offers (
      id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
      emergency_request_id  UUID         NOT NULL REFERENCES emergency_requests(id),
      interpreter_id        UUID         NOT NULL REFERENCES users(id),
      status                TEXT         NOT NULL DEFAULT 'pending',
      offered_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      responded_at          TIMESTAMPTZ,
      UNIQUE(emergency_request_id, interpreter_id)
    )
  `);

  // Interpreter availability column on users (also used by FIX-024 when built)
  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS
      availability TEXT NOT NULL DEFAULT 'available'
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_er_status   ON emergency_requests(status)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_er_user_id  ON emergency_requests(user_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_eo_er_id    ON emergency_offers(emergency_request_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_eo_interp   ON emergency_offers(interpreter_id)`);
}

// Run once at module load — non-fatal if DB is temporarily unavailable
ensureEmergencyTables().catch((err) => {
  console.error('[emergency] Failed to ensure tables:', err);
});

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_NOTIFIED_INTERPRETERS = 10; // batch size

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Haversine distance in km between two lat/long pairs.
 * Used for geo-sorting interpreters when coordinates are available.
 */
function haversineKm(
  lat1: number, lon1: number,
  lat2: number, lon2: number
): number {
  const R  = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Dispatch FCM notifications to eligible interpreters and insert offer rows.
 * Runs fire-and-forget after the HTTP response is sent.
 *
 * Matching rule (documented):
 *   1. role = 'interpreter' AND approval_status = 'approved' AND availability = 'available'
 *   2. Same LGA as requester first (text match, case-insensitive)
 *   3. If requester lat/long available — sort remaining by haversine distance
 *   4. Otherwise alphabetically by name
 *   5. Notify up to MAX_NOTIFIED_INTERPRETERS
 */
async function dispatchInterpreters(opts: {
  requestId:        string;
  requesterId:      string;
  requesterName:    string | null;
  requesterLga:     string | null;
  lat:              number | null;
  lon:              number | null;
  priority:         string;
  situationPreview: string | null;
}): Promise<void> {
  const {
    requestId, requesterId, requesterName, requesterLga,
    lat, lon, priority, situationPreview,
  } = opts;

  try {
    const { rows: interps } = await pool.query<{
      id: string; full_name: string | null; phone: string;
      lga: string | null; latitude: number | null; longitude: number | null;
    }>(
      `SELECT id, full_name, phone, lga, latitude, longitude
       FROM users
       WHERE role = 'interpreter'
         AND approval_status = 'approved'
         AND availability = 'available'
         AND id != $1`,
      [requesterId]
    );

    if (interps.length === 0) {
      console.info(`[emergency] No eligible interpreters for request ${requestId}`);
      return;
    }

    // Sort: same LGA first, then by distance (if coords available), then name
    const lgaNorm = (s: string | null) => (s ?? '').toLowerCase().trim();
    const reqLgaN = lgaNorm(requesterLga);

    const sorted = interps.slice().sort((a, b) => {
      const aLga = lgaNorm(a.lga) === reqLgaN ? 0 : 1;
      const bLga = lgaNorm(b.lga) === reqLgaN ? 0 : 1;
      if (aLga !== bLga) return aLga - bLga;

      if (lat != null && lon != null) {
        const aDist = (a.latitude != null && a.longitude != null)
          ? haversineKm(lat, lon, a.latitude, a.longitude) : 99999;
        const bDist = (b.latitude != null && b.longitude != null)
          ? haversineKm(lat, lon, b.latitude, b.longitude) : 99999;
        if (aDist !== bDist) return aDist - bDist;
      }

      return (a.full_name ?? a.phone).localeCompare(b.full_name ?? b.phone);
    });

    const batch = sorted.slice(0, MAX_NOTIFIED_INTERPRETERS);

    // Insert offer rows (ignore duplicates from prior dispatches)
    for (const interp of batch) {
      await pool.query(
        `INSERT INTO emergency_offers (id, emergency_request_id, interpreter_id, status)
         VALUES ($1, $2, $3, 'pending')
         ON CONFLICT (emergency_request_id, interpreter_id) DO NOTHING`,
        [randomUUID(), requestId, interp.id]
      );
    }

    // FCM — fire-and-forget (non-fatal)
    const tokens = await getDeviceTokensForUsers(batch.map((i) => i.id));
    await sendEmergencyRequestNotification({
      deviceTokens:     tokens,
      emergencyRequestId: requestId,
      requesterName:    requesterName ?? 'Anonymous',
      priority,
      lga:              requesterLga ?? 'Unknown',
      situationPreview: situationPreview ?? '',
    });

    console.info(
      `[emergency] Dispatched request ${requestId} to ${batch.length} interpreter(s)`
    );
  } catch (err) {
    console.error('[emergency] dispatchInterpreters error (non-fatal):', err);
  }
}

/**
 * Create a LiveKit-backed call record for an accepted emergency request.
 * Sets status = 'connected' immediately — both parties have implicitly consented.
 * Inserts both requester and interpreter as 'joined' participants.
 *
 * Returns the new callId.
 */
async function createEmergencyCall(opts: {
  interpreterId: string;
  requesterId:   string;
}): Promise<string> {
  const { interpreterId, requesterId } = opts;
  const callId = randomUUID();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO calls (id, call_type, status, created_by, connected_at)
       VALUES ($1, 'video', 'connected', $2, NOW())`,
      [callId, interpreterId]
    );

    // Interpreter (host / creator)
    await client.query(
      `INSERT INTO call_participants (id, call_id, user_id, participant_status, joined_at)
       VALUES ($1, $2, $3, 'joined', NOW())`,
      [randomUUID(), callId, interpreterId]
    );

    // Requester (pre-joined — they consented by submitting the request)
    await client.query(
      `INSERT INTO call_participants (id, call_id, user_id, participant_status, joined_at)
       VALUES ($1, $2, $3, 'joined', NOW())`,
      [randomUUID(), callId, requesterId]
    );

    await client.query(
      `INSERT INTO call_events (id, call_id, actor_user_id, event_type)
       VALUES ($1, $2, $3, 'emergency_call_created')`,
      [randomUUID(), callId, interpreterId]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    client.release();
    throw err;
  }
  client.release();

  // Dispatch transcription agent (fire-and-forget — non-fatal)
  setImmediate(async () => {
    const livekitUrl    = process.env.LIVEKIT_URL ?? '';
    const livekitHttpUrl = livekitUrl.replace(/^wss?:\/\//, 'https://');
    const apiKey        = process.env.LIVEKIT_API_KEY;
    const apiSecret     = process.env.LIVEKIT_API_SECRET;
    if (!livekitHttpUrl || !apiKey || !apiSecret) return;
    try {
      const agentDispatch = new AgentDispatchClient(livekitHttpUrl, apiKey, apiSecret);
      await agentDispatch.createDispatch(`tangiko-call-${callId}`, 'tangiko-transcription');
      console.info(`[emergency] Transcription agent dispatched to room tangiko-call-${callId}`);
    } catch (err) {
      console.warn('[emergency] Transcription agent dispatch failed (non-fatal):', err);
    }
  });

  return callId;
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/emergency/request-interpreter
// ─────────────────────────────────────────────────────────────────────────────

const EmergencyRequestSchema = z.object({
  addressDetails:       z.string().max(300).optional(),
  latitude:             z.number().optional(),
  longitude:            z.number().optional(),
  situationDescription: z.string().max(500).optional(),
  priority:             z.enum(['normal', 'high', 'emergency']).default('normal'),
});

router.post('/request-interpreter', requireAuth, emergencyCreateLimiter, async (req, res) => {
  const parsed = EmergencyRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const { addressDetails, latitude, longitude, situationDescription, priority } = parsed.data;
  const userId = req.user!.userId;

  try {
    const { rows: userRows } = await pool.query(
      `SELECT phone, full_name, lga FROM users WHERE id = $1`,
      [userId]
    );
    if (!userRows.length) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const user = userRows[0] as { phone: string; full_name: string | null; lga: string | null };

    // ── Duplicate active-request guard ────────────────────────────────────────
    // A user may only have one active emergency request at a time.
    // Prevents accidental double-taps from creating multiple unresolvable requests.
    const { rows: activeRows } = await pool.query(
      `SELECT id FROM emergency_requests
       WHERE user_id = $1
         AND status IN ('searching', 'accepted', 'connected')
       LIMIT 1`,
      [userId]
    );
    if (activeRows.length > 0) {
      res.status(409).json({
        error:     'You already have an active emergency request',
        requestId: (activeRows[0] as { id: string }).id,
      });
      return;
    }

    const requestId  = randomUUID();

    await pool.query(
      `INSERT INTO emergency_requests
         (id, user_id, user_name, user_phone, lga,
          address_details, latitude, longitude, situation_description, priority, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'searching')`,
      [
        requestId,
        userId,
        user.full_name ?? null,
        user.phone,
        user.lga ?? null,
        addressDetails ?? null,
        latitude ?? null,
        longitude ?? null,
        situationDescription ?? null,
        priority,
      ]
    );

    console.info(
      `[emergency] REQUEST CREATED — id: ${requestId} | user: ${userId} | lga: ${user.lga ?? 'unknown'} | priority: ${priority}`
    );

    // Respond immediately — matching runs fire-and-forget
    res.json({
      success:   true,
      requestId,
      status:    'searching',
      message:   `Searching for interpreters${user.lga ? ` in ${user.lga}` : ''}…`,
    });

    // Async interpreter matching — non-blocking
    setImmediate(() => {
      dispatchInterpreters({
        requestId,
        requesterId:      userId,
        requesterName:    user.full_name,
        requesterLga:     user.lga,
        lat:              latitude ?? null,
        lon:              longitude ?? null,
        priority,
        situationPreview: situationDescription
          ? situationDescription.slice(0, 80)
          : null,
      });
    });
  } catch (err) {
    console.error('[emergency/request-interpreter] error:', err);
    res.status(500).json({ error: 'Failed to create emergency request' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/emergency/availability  — interpreter sets their availability
// ─────────────────────────────────────────────────────────────────────────────

const AvailabilitySchema = z.object({
  availability: z.enum(['available', 'busy', 'offline']),
});

router.post('/availability', requireAuth, async (req, res) => {
  const userId = req.user!.userId;

  // Must be an approved interpreter
  const { rows: userRows } = await pool.query(
    `SELECT role, approval_status FROM users WHERE id = $1`,
    [userId]
  );
  if (!userRows.length) { res.status(404).json({ error: 'User not found' }); return; }
  const u = userRows[0] as { role: string; approval_status: string };
  if (u.role !== 'interpreter' || u.approval_status !== 'approved') {
    res.status(403).json({ error: 'Forbidden — approved interpreters only' }); return;
  }

  const parsed = AvailabilitySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues }); return;
  }

  await pool.query(
    `UPDATE users SET availability = $1 WHERE id = $2`,
    [parsed.data.availability, userId]
  );
  res.json({ ok: true, availability: parsed.data.availability });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/emergency/my-active  — interpreter's current active assignment
// Returns the most recent accepted emergency request (status = 'accepted') that
// has a call_id assigned to this interpreter.
// Returns { assignment: null } when there is no active assignment.
// ─────────────────────────────────────────────────────────────────────────────

router.get('/my-active', requireAuth, async (req, res) => {
  const userId = req.user!.userId;

  const { rows: userRows } = await pool.query(
    `SELECT role, approval_status FROM users WHERE id = $1`,
    [userId]
  );
  if (!userRows.length) { res.status(404).json({ error: 'User not found' }); return; }
  const u = userRows[0] as { role: string; approval_status: string };
  if (u.role !== 'interpreter' || u.approval_status !== 'approved') {
    res.status(403).json({ error: 'Forbidden — approved interpreters only' }); return;
  }

  const { rows } = await pool.query(
    `SELECT er.*,
            u.full_name  AS requester_name,
            u.phone      AS requester_phone
     FROM emergency_requests er
     JOIN users u ON u.id = er.user_id
     WHERE er.matched_interpreter_id = $1
       AND er.status = 'accepted'
       AND er.call_id IS NOT NULL
     ORDER BY er.accepted_at DESC
     LIMIT 1`,
    [userId]
  );

  if (!rows.length) {
    res.json({ assignment: null });
    return;
  }

  const r = rows[0];
  res.json({
    assignment: {
      ...formatRequest(r),
      requesterName:  r.requester_name ?? null,
      requesterPhone: r.requester_phone,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/emergency/my-offers  — interpreter's pending emergency offers
// ─────────────────────────────────────────────────────────────────────────────

router.get('/my-offers', requireAuth, async (req, res) => {
  const userId = req.user!.userId;

  const { rows: userRows } = await pool.query(
    `SELECT role, approval_status FROM users WHERE id = $1`,
    [userId]
  );
  if (!userRows.length) { res.status(404).json({ error: 'User not found' }); return; }
  const u = userRows[0] as { role: string; approval_status: string };
  if (u.role !== 'interpreter' || u.approval_status !== 'approved') {
    res.status(403).json({ error: 'Forbidden — approved interpreters only' }); return;
  }

  const { rows } = await pool.query(
    `SELECT
       er.id, er.user_id, er.user_name, er.user_phone, er.lga,
       er.address_details, er.situation_description, er.priority, er.status,
       er.matched_interpreter_id, er.call_id,
       er.created_at, er.matched_at, er.accepted_at, er.cancelled_at
     FROM emergency_offers eo
     JOIN emergency_requests er ON er.id = eo.emergency_request_id
     WHERE eo.interpreter_id = $1
       AND eo.status = 'pending'
       AND er.status = 'searching'
     ORDER BY er.created_at DESC`,
    [userId]
  );

  res.json({ offers: rows.map(formatRequest) });
});

// ─── Formatter ────────────────────────────────────────────────────────────────

function formatRequest(r: any) {
  return {
    id:                   r.id,
    requesterId:          r.user_id,
    requesterName:        r.user_name ?? null,
    requesterPhone:       r.user_phone,
    lga:                  r.lga ?? null,
    addressDetails:       r.address_details ?? null,
    situationDescription: r.situation_description ?? null,
    priority:             r.priority ?? 'normal',
    status:               r.status,
    matchedInterpreterId: r.matched_interpreter_id ?? null,
    callId:               r.call_id ?? null,
    createdAt:            r.created_at,
    matchedAt:            r.matched_at ?? null,
    acceptedAt:           r.accepted_at ?? null,
    cancelledAt:          r.cancelled_at ?? null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/emergency/:id  — request detail
// ─────────────────────────────────────────────────────────────────────────────

router.get('/:id', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows } = await pool.query(
    `SELECT er.*,
            mi.full_name AS interp_name,
            mi.phone     AS interp_phone
     FROM emergency_requests er
     LEFT JOIN users mi ON mi.id = er.matched_interpreter_id
     WHERE er.id = $1`,
    [id]
  );
  if (!rows.length) { res.status(404).json({ error: 'Request not found' }); return; }
  const r = rows[0];

  // Only the requester or the matched interpreter may read this
  const isRequester   = r.user_id === userId;
  const isInterpreter = r.matched_interpreter_id === userId;
  // Also allow any interpreter who has a pending offer to read it
  const { rows: offerRows } = await pool.query(
    `SELECT id FROM emergency_offers
     WHERE emergency_request_id = $1 AND interpreter_id = $2`,
    [id, userId]
  );
  if (!isRequester && !isInterpreter && offerRows.length === 0) {
    res.status(403).json({ error: 'Forbidden' }); return;
  }

  res.json({
    request: {
      ...formatRequest(r),
      matchedInterpreter: r.matched_interpreter_id
        ? { id: r.matched_interpreter_id, name: r.interp_name ?? null, phone: r.interp_phone }
        : null,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/emergency/:id/accept  — atomic interpreter accept (race-safe)
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/accept', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: requestId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  // Must be an approved interpreter
  const { rows: userRows } = await pool.query(
    `SELECT role, approval_status, full_name, phone FROM users WHERE id = $1`,
    [userId]
  );
  if (!userRows.length) { res.status(404).json({ error: 'User not found' }); return; }
  const u = userRows[0] as { role: string; approval_status: string; full_name: string | null; phone: string };
  if (u.role !== 'interpreter' || u.approval_status !== 'approved') {
    res.status(403).json({ error: 'Forbidden — approved interpreters only' }); return;
  }

  // Check the interpreter has a pending offer (they were notified)
  const { rows: offerRows } = await pool.query(
    `SELECT id, status FROM emergency_offers
     WHERE emergency_request_id = $1 AND interpreter_id = $2`,
    [requestId, userId]
  );
  if (!offerRows.length) {
    res.status(403).json({ error: 'Forbidden — no offer for this request' }); return;
  }
  if (offerRows[0].status !== 'pending') {
    res.status(409).json({ error: 'You have already responded to this request' }); return;
  }

  // ATOMIC accept — conditional UPDATE returns a row only if status is still 'searching'.
  // This is the race-condition guard: exactly one interpreter wins.
  const { rows: updated } = await pool.query(
    `UPDATE emergency_requests
     SET status = 'accepted',
         matched_interpreter_id = $2,
         matched_at = NOW(),
         accepted_at = NOW()
     WHERE id = $1 AND status = 'searching'
     RETURNING id, user_id`,
    [requestId, userId]
  );

  if (!updated.length) {
    // Another interpreter already accepted — or the request was cancelled
    res.status(409).json({ error: 'This request has already been assigned to another interpreter' });
    return;
  }

  const requesterId = updated[0].user_id as string;

  // Create the real call
  let callId: string;
  try {
    callId = await createEmergencyCall({ interpreterId: userId, requesterId });
  } catch (err) {
    console.error('[emergency/accept] createEmergencyCall failed:', err);
    // Roll back the accept (best-effort)
    await pool.query(
      `UPDATE emergency_requests
       SET status='searching', matched_interpreter_id=NULL, matched_at=NULL, accepted_at=NULL
       WHERE id=$1`,
      [requestId]
    );
    res.status(500).json({ error: 'Failed to create call. Please try again.' });
    return;
  }

  // Link call to emergency request
  await pool.query(
    `UPDATE emergency_requests
     SET call_id = $2, connected_at = NOW()
     WHERE id = $1`,
    [requestId, callId]
  );

  // Mark interpreter busy
  await pool.query(
    `UPDATE users SET availability = 'busy' WHERE id = $1`,
    [userId]
  );

  // Mark this offer as accepted
  await pool.query(
    `UPDATE emergency_offers SET status = 'accepted', responded_at = NOW()
     WHERE emergency_request_id = $1 AND interpreter_id = $2`,
    [requestId, userId]
  );

  res.json({ ok: true, callId, requestId });

  // Fire-and-forget FCM notifications
  setImmediate(async () => {
    try {
      const interpName = u.full_name ?? u.phone;

      // Notify requester
      const requesterTokens = await getDeviceTokensForUsers([requesterId]);
      await sendEmergencyMatchedNotification({
        deviceTokens:        requesterTokens,
        emergencyRequestId:  requestId,
        callId,
        interpreterName:     interpName,
      });

      // Notify remaining interpreters that the request is taken
      const { rows: pendingOffers } = await pool.query<{ interpreter_id: string }>(
        `SELECT interpreter_id FROM emergency_offers
         WHERE emergency_request_id = $1
           AND interpreter_id != $2
           AND status = 'pending'`,
        [requestId, userId]
      );
      if (pendingOffers.length > 0) {
        const otherIds    = pendingOffers.map((o) => o.interpreter_id);
        const otherTokens = await getDeviceTokensForUsers(otherIds);
        await sendEmergencyTakenNotification({
          deviceTokens:       otherTokens,
          emergencyRequestId: requestId,
        });
        // Mark their offers as taken
        await pool.query(
          `UPDATE emergency_offers SET status = 'taken', responded_at = NOW()
           WHERE emergency_request_id = $1 AND interpreter_id != $2 AND status = 'pending'`,
          [requestId, userId]
        );
      }
    } catch (err) {
      console.error('[emergency/accept] FCM notify error (non-fatal):', err);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/emergency/:id/decline  — interpreter declines; request stays searching
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/decline', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: requestId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows: userRows } = await pool.query(
    `SELECT role, approval_status FROM users WHERE id = $1`,
    [userId]
  );
  if (!userRows.length) { res.status(404).json({ error: 'User not found' }); return; }
  const u = userRows[0] as { role: string; approval_status: string };
  if (u.role !== 'interpreter' || u.approval_status !== 'approved') {
    res.status(403).json({ error: 'Forbidden — approved interpreters only' }); return;
  }

  // Verify offer exists and is still pending
  const { rows: offerRows } = await pool.query(
    `SELECT id, status FROM emergency_offers
     WHERE emergency_request_id = $1 AND interpreter_id = $2`,
    [requestId, userId]
  );
  if (!offerRows.length) {
    res.status(403).json({ error: 'No offer found for this request' }); return;
  }
  if (offerRows[0].status !== 'pending') {
    res.status(409).json({ error: 'Already responded to this request' }); return;
  }

  await pool.query(
    `UPDATE emergency_offers SET status = 'declined', responded_at = NOW()
     WHERE emergency_request_id = $1 AND interpreter_id = $2`,
    [requestId, userId]
  );

  // Emergency request itself stays 'searching' — other interpreters may still accept.
  res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/emergency/:id/cancel  — requester cancels
// ─────────────────────────────────────────────────────────────────────────────

router.post('/:id/cancel', requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id: requestId } = req.params as Record<string, string>;
  const userId = req.user!.userId;

  const { rows } = await pool.query(
    `SELECT id, user_id, status FROM emergency_requests WHERE id = $1`,
    [requestId]
  );
  if (!rows.length) { res.status(404).json({ error: 'Request not found' }); return; }
  const r = rows[0] as { user_id: string; status: string };

  if (r.user_id !== userId) {
    res.status(403).json({ error: 'Forbidden — only the requester can cancel' }); return;
  }
  if (!['pending', 'searching'].includes(r.status)) {
    res.status(409).json({ error: 'Cannot cancel a request that is already matched or completed' }); return;
  }

  await pool.query(
    `UPDATE emergency_requests
     SET status = 'cancelled', cancelled_at = NOW()
     WHERE id = $1`,
    [requestId]
  );

  res.json({ ok: true });

  // Notify interpreters with pending offers (fire-and-forget)
  setImmediate(async () => {
    try {
      const { rows: pendingOffers } = await pool.query<{ interpreter_id: string }>(
        `SELECT interpreter_id FROM emergency_offers
         WHERE emergency_request_id = $1 AND status = 'pending'`,
        [requestId]
      );
      if (pendingOffers.length > 0) {
        const ids    = pendingOffers.map((o) => o.interpreter_id);
        const tokens = await getDeviceTokensForUsers(ids);
        await sendEmergencyCancelledNotification({
          deviceTokens:       tokens,
          emergencyRequestId: requestId,
        });
        await pool.query(
          `UPDATE emergency_offers SET status = 'cancelled', responded_at = NOW()
           WHERE emergency_request_id = $1 AND status = 'pending'`,
          [requestId]
        );
      }
    } catch (err) {
      console.error('[emergency/cancel] FCM notify error (non-fatal):', err);
    }
  });
});

export default router;
