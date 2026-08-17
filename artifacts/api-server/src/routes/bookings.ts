/**
 * routes/bookings.ts
 *
 * POST /api/bookings/create           — Create a scheduled booking (auth required)
 * GET  /api/bookings/my-bookings      — Fetch requester's bookings (auth required)
 * GET  /api/bookings/interpreter      — Fetch interpreter's assigned bookings (auth + approved interpreter)
 * POST /api/bookings/:id/accept       — Interpreter accepts a pending booking (atomic)
 * POST /api/bookings/:id/reject       — Interpreter rejects a pending booking (atomic)
 *
 * FIX-018:
 *  - Validates interpreter against `users` table (role=interpreter, approved)
 *  - Rejects past bookings (server-side)
 *  - Validates duration (1-480 minutes)
 *  - Uses a transaction + advisory lock to prevent double-booking race conditions
 *  - Re-checks availability inside the transaction before inserting
 *  - Shadow-upserts real interpreter into `interpreters` for FK compliance
 *  - Stores scheduled_start / scheduled_end as TIMESTAMPTZ for proper overlap math
 *  - my-bookings returns upcoming + past with isUpcoming flag
 *
 * FIX-021:
 *  - booking/create sends FCM booking_request to interpreter (non-fatal)
 *  - GET /interpreter: role-locked, identity from JWT, returns assigned bookings
 *  - POST /:id/accept: atomic single UPDATE with status+expiry guard, FCM to requester
 *  - POST /:id/reject: atomic single UPDATE with status guard, FCM to requester
 *  - Notification failure never rolls back a committed booking transaction
 */

import { Router, type IRouter } from 'express';
import { pool } from '@workspace/db';
import { z } from 'zod/v4';
import { requireAuth } from '../middleware/requireAuth.js';
import { ensureTablesAndSeed } from './interpreters.js';
import {
  getDeviceTokensForUsers,
  sendBookingRequestNotification,
  sendBookingAcceptedNotification,
  sendBookingRejectedNotification,
} from '../services/pushNotifications.js';

const router: IRouter = Router();

// ─── Validation ───────────────────────────────────────────────────────────────

const CreateBookingSchema = z.object({
  interpreterId:     z.string().uuid('interpreterId must be a UUID'),
  serviceType:       z.string().min(1),
  preferredLanguage: z.string().min(1),
  purpose:           z.string().min(1),
  bookingDate:       z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'bookingDate must be YYYY-MM-DD'),
  startTime:         z.string().regex(/^\d{2}:\d{2}$/, 'startTime must be HH:MM'),
  duration:          z.number().int().min(1).max(480),
  description:       z.string().optional(),
  specialRequests:   z.string().optional(),
});

// Active statuses that block an interpreter's slot
const BLOCKING_STATUSES = ['pending', 'confirmed', 'accepted'];

// ─── POST /api/bookings/create ────────────────────────────────────────────────

router.post('/create', requireAuth, async (req, res) => {
  const parsed = CreateBookingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid booking data', issues: parsed.error.issues });
    return;
  }

  const {
    interpreterId, serviceType, preferredLanguage, purpose,
    bookingDate, startTime, duration, description, specialRequests,
  } = parsed.data;
  const { userId } = req.user!;

  // Nigeria is UTC+1 (no DST) — treat all user-selected times as WAT
  const scheduledStart = `${bookingDate} ${startTime}:00+01:00`;

  try {
    await ensureTablesAndSeed();

    // ── 1. Validate: must be in the future ────────────────────────────────────
    const nowCheck = await pool.query(
      `SELECT ($1::timestamptz) <= NOW() AS is_past`,
      [scheduledStart]
    );
    if (nowCheck.rows[0]?.is_past) {
      res.status(400).json({ error: 'Cannot book a session in the past' });
      return;
    }

    // ── 2. Validate: interpreter exists in users table, role=interpreter, approved ──
    const interpResult = await pool.query(
      `SELECT id, full_name, avatar_url
       FROM users
       WHERE id = $1
         AND role = 'interpreter'
         AND approval_status = 'approved'`,
      [interpreterId]
    );
    if (interpResult.rows.length === 0) {
      res.status(404).json({ error: 'Interpreter not found or not approved' });
      return;
    }
    const interp = interpResult.rows[0] as {
      id: string; full_name: string; avatar_url: string | null;
    };

    // ── 3. Transaction: advisory lock → overlap check → insert ───────────────
    //
    // pg_advisory_xact_lock(hashtext(interpreterId)) serialises concurrent
    // requests for the same interpreter within the transaction, preventing
    // the TOCTOU race where two simultaneous creates both pass the check.
    const client = await pool.connect();
    let newBookingId = '';
    try {
      await client.query('BEGIN');

      // Acquire interpreter-scoped advisory lock (released on COMMIT/ROLLBACK)
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        [interpreterId]
      );

      // Re-check availability inside the transaction
      const overlapCheck = await client.query(
        `SELECT COUNT(*) AS cnt
         FROM bookings
         WHERE interpreter_id = $1
           AND status = ANY($2::text[])
           AND scheduled_start IS NOT NULL
           AND scheduled_start < ($3::timestamptz + ($4 || ' minutes')::interval)
           AND scheduled_end   > $3::timestamptz`,
        [interpreterId, BLOCKING_STATUSES, scheduledStart, duration]
      );
      const overlapCount = parseInt((overlapCheck.rows[0] as { cnt: string }).cnt, 10);
      if (overlapCount > 0) {
        await client.query('ROLLBACK');
        res.status(409).json({ error: 'Interpreter is no longer available for that time.' });
        return;
      }

      // Shadow-upsert interpreter into `interpreters` table to satisfy FK constraint.
      // This row only serves FK compliance; availability queries read from `users`.
      await client.query(
        `INSERT INTO interpreters (id, name, avatar_url, languages, specialty, bio)
         VALUES ($1, $2, $3, '[]', '', '')
         ON CONFLICT (id) DO UPDATE SET
           name       = EXCLUDED.name,
           avatar_url = EXCLUDED.avatar_url`,
        [interp.id, interp.full_name, interp.avatar_url]
      );

      // Insert booking with TIMESTAMPTZ columns for future overlap detection
      const { rows: inserted } = await client.query(
        `INSERT INTO bookings
           (user_id, interpreter_id, service_type, preferred_language, purpose,
            booking_date, start_time, duration, description, special_requests,
            status, scheduled_start, scheduled_end)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending',
                 $11::timestamptz,
                 ($11::timestamptz + ($12 || ' minutes')::interval))
         RETURNING id, status, scheduled_start, scheduled_end`,
        [
          userId, interp.id, serviceType, preferredLanguage, purpose,
          bookingDate, startTime, duration,
          description ?? null, specialRequests ?? null,
          scheduledStart, duration,
        ]
      );

      await client.query('COMMIT');

      const row = inserted[0] as {
        id: string; status: string;
        scheduled_start: Date; scheduled_end: Date;
      };
      newBookingId = row.id;

      console.log(
        `[bookings] CREATED — id:${row.id} user:${userId} interpreter:${interp.full_name} ` +
        `${scheduledStart} (${duration}min)`
      );

      res.status(201).json({
        success: true,
        bookingId: row.id,
        status: row.status,
        interpreterName: interp.full_name,
        bookingDate,
        startTime,
        duration,
        serviceType,
        preferredLanguage,
        purpose,
      });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }

    // ── 4. Notify interpreter via FCM — AFTER commit and response ────────────
    // Non-fatal: booking is already committed. We fire-and-forget in the
    // background so the HTTP response is not blocked by FCM latency.
    if (newBookingId) {
      getDeviceTokensForUsers([interpreterId])
        .then((tokens) => {
          if (tokens.length === 0) return;
          return sendBookingRequestNotification({
            deviceTokens: tokens,
            bookingId:    newBookingId,
          });
        })
        .catch((fcmErr: unknown) => {
          console.error('[bookings/create] FCM notify interpreter failed (non-fatal):', fcmErr);
        });
    }
  } catch (err) {
    console.error('[bookings/create] error:', err);
    res.status(500).json({ error: 'Failed to create booking' });
  }
});

// ─── GET /api/bookings/my-bookings ───────────────────────────────────────────

router.get('/my-bookings', requireAuth, async (req, res) => {
  const { userId } = req.user!;

  try {
    await ensureTablesAndSeed();

    // Return all bookings (upcoming + past) for this user.
    // Interpreter name comes from `users` (for real bookings) with fallback
    // to the `interpreters` shadow table (for any legacy seed-based bookings).
    const { rows } = await pool.query(
      `SELECT
         b.id,
         b.service_type,
         b.preferred_language,
         b.purpose,
         b.booking_date,
         b.start_time,
         b.duration,
         b.status,
         b.created_at,
         b.scheduled_start,
         b.scheduled_end,
         -- Prefer real user name; fall back to shadow interpreter name
         COALESCE(u_interp.full_name, i.name)      AS interpreter_name,
         COALESCE(u_interp.avatar_url, i.avatar_url) AS interpreter_avatar,
         b.interpreter_id,
         -- Upcoming = scheduled_start is in the future (or unknown text date)
         CASE
           WHEN b.scheduled_start IS NOT NULL THEN b.scheduled_start > NOW()
           ELSE TRUE
         END AS is_upcoming
       FROM bookings b
       LEFT JOIN users       u_interp ON u_interp.id::text = b.interpreter_id
       LEFT JOIN interpreters i       ON i.id = b.interpreter_id
       WHERE b.user_id = $1
       ORDER BY
         -- upcoming first (ascending), past last (descending within past)
         CASE WHEN (b.scheduled_start IS NOT NULL AND b.scheduled_start > NOW()) THEN 0
              ELSE 1
         END ASC,
         b.scheduled_start ASC NULLS LAST,
         b.booking_date ASC,
         b.start_time ASC`,
      [userId]
    );

    const bookings = rows.map((r) => ({
      id:                r.id as string,
      serviceType:       r.service_type as string,
      preferredLanguage: r.preferred_language as string,
      purpose:           r.purpose as string,
      bookingDate:       r.booking_date as string,
      startTime:         r.start_time as string,
      duration:          r.duration as number,
      status:            r.status as string,
      createdAt:         r.created_at as Date,
      scheduledStart:    r.scheduled_start as Date | null,
      scheduledEnd:      r.scheduled_end as Date | null,
      isUpcoming:        r.is_upcoming as boolean,
      interpreter: {
        id:        r.interpreter_id as string,
        name:      (r.interpreter_name ?? 'Unknown Interpreter') as string,
        avatarUrl: r.interpreter_avatar as string | null,
      },
    }));

    res.json({ bookings });
  } catch (err) {
    console.error('[bookings/my-bookings] DB error:', err);
    res.status(500).json({ error: 'Failed to fetch bookings' });
  }
});

// ─── GET /api/bookings/interpreter ───────────────────────────────────────────
//
// Returns the authenticated interpreter's real assigned bookings.
// Identity comes exclusively from req.user.userId — never from query/body.
// Role and approval_status are verified server-side.

router.get('/interpreter', requireAuth, async (req, res) => {
  const { userId } = req.user!;

  try {
    await ensureTablesAndSeed();

    // ── Verify: must be an approved interpreter ───────────────────────────────
    const userCheck = await pool.query(
      `SELECT role, approval_status FROM users WHERE id = $1`,
      [userId]
    );
    if (userCheck.rows.length === 0) {
      res.status(403).json({ error: 'User not found' });
      return;
    }
    const userRow = userCheck.rows[0] as { role: string; approval_status: string | null };
    if (userRow.role !== 'interpreter') {
      res.status(403).json({ error: 'Forbidden — interpreter role required' });
      return;
    }
    if (userRow.approval_status !== 'approved') {
      res.status(403).json({ error: 'Forbidden — interpreter account not yet approved' });
      return;
    }

    // ── Fetch assigned bookings ───────────────────────────────────────────────
    const { rows } = await pool.query(
      `SELECT
         b.id,
         b.user_id           AS requester_id,
         b.service_type,
         b.preferred_language,
         b.duration,
         b.status,
         b.created_at,
         b.scheduled_start,
         b.scheduled_end,
         b.booking_date,
         b.start_time,
         u.full_name          AS requester_name,
         u.phone              AS requester_phone
       FROM bookings b
       LEFT JOIN users u ON u.id::text = b.user_id::text
       WHERE b.interpreter_id = $1
       ORDER BY
         CASE
           WHEN b.status = 'pending' THEN 0
           WHEN b.status IN ('accepted','confirmed') AND b.scheduled_start > NOW() THEN 1
           ELSE 2
         END ASC,
         b.scheduled_start ASC NULLS LAST,
         b.created_at DESC`,
      [userId]
    );

    const bookings = rows.map((r) => ({
      id:             r.id            as string,
      requesterId:    r.requester_id  as string,
      requesterName:  (r.requester_name ?? null) as string | null,
      requesterPhone: (r.requester_phone ?? '')  as string,
      scheduledStart: r.scheduled_start          as Date | null,
      scheduledEnd:   r.scheduled_end            as Date | null,
      bookingDate:    r.booking_date  as string,
      startTime:      r.start_time    as string,
      duration:       r.duration      as number,
      serviceType:    r.service_type  as string,
      language:       r.preferred_language as string,
      status:         r.status        as string,
      createdAt:      r.created_at    as Date,
    }));

    res.json({ bookings });
  } catch (err) {
    console.error('[bookings/interpreter] DB error:', err);
    res.status(500).json({ error: 'Failed to fetch interpreter bookings' });
  }
});

// ─── POST /api/bookings/:id/accept ───────────────────────────────────────────
//
// Only the assigned interpreter may accept.
// Acceptance is atomic — a single UPDATE with all precondition guards in the
// WHERE clause.  If 0 rows return, the booking was already handled or expired.

router.post('/:id/accept', requireAuth, async (req, res) => {
  const bookingId = req.params['id'];
  const { userId } = req.user!;

  try {
    await ensureTablesAndSeed();

    // ── Atomic UPDATE: interpreter match + pending status + not yet started ──
    const { rows } = await pool.query(
      `UPDATE bookings
       SET status = 'accepted'
       WHERE id              = $1
         AND interpreter_id  = $2
         AND status          = 'pending'
         AND scheduled_start > NOW()
       RETURNING id, status, user_id`,
      [bookingId, userId]
    );

    if (rows.length > 0) {
      // ── Success — notify requester (non-fatal) ────────────────────────────
      const accepted = rows[0] as { id: string; status: string; user_id: string };
      console.log(`[bookings/accept] id:${accepted.id} accepted by interpreter:${userId}`);

      getDeviceTokensForUsers([accepted.user_id])
        .then((tokens) => {
          if (tokens.length === 0) return;
          return sendBookingAcceptedNotification({ deviceTokens: tokens, bookingId: accepted.id });
        })
        .catch((fcmErr: unknown) => {
          console.error('[bookings/accept] FCM notify requester failed (non-fatal):', fcmErr);
        });

      res.json({ success: true, status: accepted.status, bookingId: accepted.id });
      return;
    }

    // ── 0 rows — determine reason for the caller ──────────────────────────────
    const check = await pool.query(
      `SELECT status, interpreter_id, scheduled_start
       FROM bookings WHERE id = $1`,
      [bookingId]
    );

    if (check.rows.length === 0) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const b = check.rows[0] as {
      status: string; interpreter_id: string; scheduled_start: Date | null;
    };

    if (b.interpreter_id !== userId) {
      // Not their booking — return 403
      res.status(403).json({ error: 'You are not the assigned interpreter for this booking' });
      return;
    }

    // Belongs to this interpreter — state was already changed or time passed
    if (b.status !== 'pending') {
      res.status(409).json({
        error: 'This booking is no longer pending.',
        currentStatus: b.status,
      });
      return;
    }

    // Still pending but scheduled_start has passed
    res.status(409).json({
      error: 'Cannot accept — the booking scheduled start has already passed.',
      currentStatus: b.status,
    });
  } catch (err) {
    console.error('[bookings/accept] error:', err);
    res.status(500).json({ error: 'Failed to accept booking' });
  }
});

// ─── POST /api/bookings/:id/reject ───────────────────────────────────────────
//
// Only the assigned interpreter may reject.
// Rejection is atomic — a single UPDATE that only fires if status = 'pending'
// and interpreter_id matches.  Rejected bookings release the interpreter's
// availability slot (BLOCKING_STATUSES does not include 'rejected').

router.post('/:id/reject', requireAuth, async (req, res) => {
  const bookingId = req.params['id'];
  const { userId } = req.user!;

  try {
    await ensureTablesAndSeed();

    // ── Atomic UPDATE: interpreter match + pending status ─────────────────────
    const { rows } = await pool.query(
      `UPDATE bookings
       SET status = 'rejected'
       WHERE id             = $1
         AND interpreter_id = $2
         AND status         = 'pending'
       RETURNING id, status, user_id`,
      [bookingId, userId]
    );

    if (rows.length > 0) {
      // ── Success — notify requester (non-fatal) ────────────────────────────
      const rejected = rows[0] as { id: string; status: string; user_id: string };
      console.log(`[bookings/reject] id:${rejected.id} rejected by interpreter:${userId}`);

      getDeviceTokensForUsers([rejected.user_id])
        .then((tokens) => {
          if (tokens.length === 0) return;
          return sendBookingRejectedNotification({ deviceTokens: tokens, bookingId: rejected.id });
        })
        .catch((fcmErr: unknown) => {
          console.error('[bookings/reject] FCM notify requester failed (non-fatal):', fcmErr);
        });

      res.json({ success: true, status: rejected.status, bookingId: rejected.id });
      return;
    }

    // ── 0 rows — determine reason ─────────────────────────────────────────────
    const check = await pool.query(
      `SELECT status, interpreter_id FROM bookings WHERE id = $1`,
      [bookingId]
    );

    if (check.rows.length === 0) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const b = check.rows[0] as { status: string; interpreter_id: string };

    if (b.interpreter_id !== userId) {
      res.status(403).json({ error: 'You are not the assigned interpreter for this booking' });
      return;
    }

    res.status(409).json({
      error: 'This booking is no longer pending.',
      currentStatus: b.status,
    });
  } catch (err) {
    console.error('[bookings/reject] error:', err);
    res.status(500).json({ error: 'Failed to reject booking' });
  }
});

export default router;
