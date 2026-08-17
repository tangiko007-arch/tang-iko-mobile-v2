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
import { validateUuidParam, bookingCreateLimiter } from '../middleware/security.js';
import { ensureTablesAndSeed } from './interpreters.js';
import {
  getDeviceTokensForUsers,
  sendBookingRequestNotification,
  sendBookingAcceptedNotification,
  sendBookingRejectedNotification,
  sendBookingCancelledNotification,
  sendBookingRescheduledNotification,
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

router.post('/create', requireAuth, bookingCreateLimiter, async (req, res) => {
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

// Statuses that allow cancellation / rescheduling by the requester
const CANCELLABLE_STATUSES   = ['pending', 'confirmed', 'accepted'];
const RESCHEDULABLE_STATUSES = ['pending', 'confirmed', 'accepted'];

const RescheduleSchema = z.object({
  date:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'startTime must be HH:MM'),
  duration:  z.number().int().min(1).max(480),
});

// ─── POST /api/bookings/:id/cancel ────────────────────────────────────────────
//
// Only the booking owner (requester) may cancel.
// Cancellation is atomic — single conditional UPDATE.
// Only pending/confirmed/accepted bookings can be cancelled.
// Past bookings (scheduled_start <= NOW) cannot be cancelled.
// Cancelled status is non-blocking so the interpreter's slot is released immediately.

router.post('/:id/cancel', requireAuth, validateUuidParam('id'), async (req, res) => {
  const bookingId = req.params['id'];
  const { userId } = req.user!;

  try {
    await ensureTablesAndSeed();

    // ── Atomic UPDATE: owner match + cancellable status + not yet started ────
    const { rows } = await pool.query(
      `UPDATE bookings
       SET status = 'cancelled'
       WHERE id              = $1
         AND user_id         = $2
         AND status          = ANY($3::text[])
         AND scheduled_start > NOW()
       RETURNING id, status, interpreter_id`,
      [bookingId, userId, CANCELLABLE_STATUSES]
    );

    if (rows.length > 0) {
      // ── Success — notify interpreter (non-fatal) ───────────────────────────
      const cancelled = rows[0] as { id: string; status: string; interpreter_id: string };
      console.log(`[bookings/cancel] id:${cancelled.id} cancelled by requester:${userId}`);

      getDeviceTokensForUsers([cancelled.interpreter_id])
        .then((tokens) => {
          if (tokens.length === 0) return;
          return sendBookingCancelledNotification({ deviceTokens: tokens, bookingId: cancelled.id });
        })
        .catch((fcmErr: unknown) => {
          console.error('[bookings/cancel] FCM notify interpreter failed (non-fatal):', fcmErr);
        });

      res.json({ success: true, status: cancelled.status, bookingId: cancelled.id });
      return;
    }

    // ── 0 rows — determine reason ─────────────────────────────────────────────
    const check = await pool.query(
      `SELECT status, user_id, scheduled_start FROM bookings WHERE id = $1`,
      [bookingId]
    );

    if (check.rows.length === 0) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const b = check.rows[0] as { status: string; user_id: string; scheduled_start: Date | null };

    if (b.user_id !== userId) {
      res.status(403).json({ error: 'You are not the owner of this booking' });
      return;
    }

    // Check: past booking?
    if (b.scheduled_start && new Date(b.scheduled_start) <= new Date()) {
      res.status(409).json({
        error:         'Cannot cancel a booking that has already started or passed.',
        currentStatus: b.status,
      });
      return;
    }

    // Terminal status (cancelled / rejected / completed)
    res.status(409).json({
      error:         'This booking cannot be cancelled.',
      currentStatus: b.status,
    });
  } catch (err) {
    console.error('[bookings/cancel] error:', err);
    res.status(500).json({ error: 'Failed to cancel booking' });
  }
});

// ─── POST /api/bookings/:id/reschedule ────────────────────────────────────────
//
// Only the booking owner (requester) may reschedule.
// Runs inside a transaction with an interpreter-scoped advisory lock.
// Overlap check excludes the current booking being rescheduled.
// Status rule:
//   pending   → stays pending
//   accepted / confirmed → reverts to pending  (interpreter must re-approve new slot)
// The interpreter is notified via FCM after commit (non-fatal).

router.post('/:id/reschedule', requireAuth, validateUuidParam('id'), async (req, res) => {
  const bookingId = req.params['id'];
  const { userId } = req.user!;

  const parsed = RescheduleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reschedule data', issues: parsed.error.issues });
    return;
  }

  const { date, startTime, duration } = parsed.data;
  const newScheduledStart = `${date} ${startTime}:00+01:00`;

  try {
    await ensureTablesAndSeed();

    // 1. Must be in the future
    const nowCheck = await pool.query(
      `SELECT ($1::timestamptz) <= NOW() AS is_past`,
      [newScheduledStart]
    );
    if ((nowCheck.rows[0] as { is_past: boolean })?.is_past) {
      res.status(400).json({ error: 'Cannot reschedule to a time in the past' });
      return;
    }

    // 2. Load booking — verify ownership + reschedulable status + not past start
    const bookingCheck = await pool.query(
      `SELECT id, user_id, status, interpreter_id, scheduled_start
       FROM bookings WHERE id = $1`,
      [bookingId]
    );

    if (bookingCheck.rows.length === 0) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const booking = bookingCheck.rows[0] as {
      id: string; user_id: string; status: string;
      interpreter_id: string; scheduled_start: Date | null;
    };

    if (booking.user_id !== userId) {
      res.status(403).json({ error: 'You are not the owner of this booking' });
      return;
    }

    if (!RESCHEDULABLE_STATUSES.includes(booking.status)) {
      res.status(409).json({
        error:         'This booking cannot be rescheduled.',
        currentStatus: booking.status,
      });
      return;
    }

    if (booking.scheduled_start && new Date(booking.scheduled_start) <= new Date()) {
      res.status(409).json({
        error: 'Cannot reschedule a booking that has already started or passed.',
      });
      return;
    }

    // 3. Interpreter still active and approved
    const interpCheck = await pool.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'interpreter' AND approval_status = 'approved'`,
      [booking.interpreter_id]
    );
    if (interpCheck.rows.length === 0) {
      res.status(409).json({ error: 'The assigned interpreter is no longer available.' });
      return;
    }

    // 4. Transaction + advisory lock → overlap check (excluding this booking) → UPDATE
    const client = await pool.connect();
    let updatedBookingId = '';
    let interpreterIdForFcm = booking.interpreter_id;
    let newStatus = booking.status;

    try {
      await client.query('BEGIN');

      // Interpreter-scoped advisory lock (same pattern as /create)
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [booking.interpreter_id]);

      // Overlap check — CRITICAL: exclude the booking being rescheduled (AND b.id <> $2)
      const overlapCheck = await client.query(
        `SELECT COUNT(*) AS cnt
         FROM bookings b
         WHERE b.interpreter_id = $1
           AND b.id             <> $2
           AND b.status         = ANY($3::text[])
           AND b.scheduled_start IS NOT NULL
           AND b.scheduled_start < ($4::timestamptz + ($5 || ' minutes')::interval)
           AND b.scheduled_end   > $4::timestamptz`,
        [booking.interpreter_id, bookingId, BLOCKING_STATUSES, newScheduledStart, duration]
      );
      const overlapCount = parseInt((overlapCheck.rows[0] as { cnt: string }).cnt, 10);
      if (overlapCount > 0) {
        await client.query('ROLLBACK');
        res.status(409).json({ error: 'Interpreter is no longer available for that time.' });
        return;
      }

      // Status rule: accepted/confirmed → pending (interpreter must re-approve new slot)
      if (booking.status === 'accepted' || booking.status === 'confirmed') {
        newStatus = 'pending';
      }

      // Update schedule + status
      const { rows: updated } = await client.query(
        `UPDATE bookings
         SET booking_date    = $1,
             start_time      = $2,
             duration        = $3,
             scheduled_start = $4::timestamptz,
             scheduled_end   = ($4::timestamptz + ($5 || ' minutes')::interval),
             status          = $6
         WHERE id = $7
         RETURNING id, status, scheduled_start, scheduled_end, interpreter_id`,
        [date, startTime, duration, newScheduledStart, duration, newStatus, bookingId]
      );

      await client.query('COMMIT');

      const upd = updated[0] as {
        id: string; status: string;
        scheduled_start: Date; scheduled_end: Date;
        interpreter_id: string;
      };
      updatedBookingId    = upd.id;
      interpreterIdForFcm = upd.interpreter_id;
      newStatus           = upd.status;

      console.log(
        `[bookings/reschedule] id:${upd.id} rescheduled to ${newScheduledStart} ` +
        `(${duration}min) status:${upd.status}`
      );

      res.json({
        success:        true,
        bookingId:      upd.id,
        status:         upd.status,
        scheduledStart: upd.scheduled_start,
        scheduledEnd:   upd.scheduled_end,
        date,
        startTime,
        duration,
      });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }

    // 5. Notify interpreter (non-fatal, after response)
    if (updatedBookingId) {
      getDeviceTokensForUsers([interpreterIdForFcm])
        .then((tokens) => {
          if (tokens.length === 0) return;
          return sendBookingRescheduledNotification({
            deviceTokens: tokens,
            bookingId:    updatedBookingId,
          });
        })
        .catch((fcmErr: unknown) => {
          console.error('[bookings/reschedule] FCM notify interpreter failed (non-fatal):', fcmErr);
        });
    }
  } catch (err) {
    console.error('[bookings/reschedule] error:', err);
    res.status(500).json({ error: 'Failed to reschedule booking' });
  }
});

// ─── POST /api/bookings/:id/accept ───────────────────────────────────────────
//
// Only the assigned interpreter may accept.
// Acceptance is atomic — a single UPDATE with all precondition guards in the
// WHERE clause.  If 0 rows return, the booking was already handled or expired.

router.post('/:id/accept', requireAuth, validateUuidParam('id'), async (req, res) => {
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

router.post('/:id/reject', requireAuth, validateUuidParam('id'), async (req, res) => {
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
