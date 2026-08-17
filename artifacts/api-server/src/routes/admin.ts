/**
 * routes/admin.ts
 *
 * Admin-only routes. All require requireAuth + requireAdmin.
 *
 * Existing (unchanged):
 *   GET  /api/admin/interpreter-candidates
 *   POST /api/admin/approve-interpreter        { userId }
 *   POST /api/admin/interpreters/:id/approve
 *   POST /api/admin/interpreters/:id/reject
 *   GET  /api/admin/users
 *   POST /api/admin/toggle-role
 *
 * FIX-019 additions:
 *   GET  /api/admin/dashboard            — aggregate platform counts
 *   GET  /api/admin/calls                — recent calls (LIMIT 50)
 *   GET  /api/admin/emergency-requests   — recent emergency requests (LIMIT 50)
 *   GET  /api/admin/bookings             — recent bookings (LIMIT 50)
 *   GET  /api/admin/users/:id            — user detail + recent activity metadata
 */

import { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import { pool } from '@workspace/db';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateUuidParam, adminLimiter } from '../middleware/security.js';
import { z } from 'zod/v4';

const router: IRouter = Router();

// Apply rate limiter to ALL admin routes — authenticated users still get a ceiling.
router.use(adminLimiter);

// ─── requireAdmin middleware ──────────────────────────────────────────────────

async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  const userId = req.user?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    const { rows } = await pool.query(
      `SELECT is_admin FROM users WHERE id = $1`,
      [userId]
    );
    if (!rows[0]?.is_admin) {
      res.status(403).json({ error: 'Forbidden — admin access required' });
      return;
    }
    next();
  } catch {
    res.status(500).json({ error: 'Failed to verify admin status' });
  }
}

// ─── Helper: safe count (returns 0 if table doesn't exist yet) ───────────────

async function safeCount(sql: string, params: unknown[] = []): Promise<number> {
  try {
    const { rows } = await pool.query(sql, params);
    return parseInt(rows[0]?.count ?? '0', 10);
  } catch {
    return 0;
  }
}

// ─── GET /api/admin/dashboard ─────────────────────────────────────────────────

router.get('/dashboard', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const [
      totalUsers,
      approvedInterpreters,
      pendingInterpreters,
      rejectedInterpreters,
      activeCalls,
      completedCallsToday,
      openEmergencyRequests,
      matchedEmergencyRequests,
      upcomingBookings,
      bookingsToday,
    ] = await Promise.all([
      safeCount(`SELECT COUNT(*) AS count FROM users`),
      safeCount(`SELECT COUNT(*) AS count FROM users
                 WHERE role = 'interpreter' AND approval_status = 'approved'`),
      safeCount(`SELECT COUNT(*) AS count FROM users
                 WHERE role = 'interpreter' AND approval_status = 'pending'`),
      safeCount(`SELECT COUNT(*) AS count FROM users
                 WHERE role = 'interpreter' AND approval_status = 'rejected'`),
      safeCount(`SELECT COUNT(*) AS count FROM calls
                 WHERE status IN ('calling', 'ringing', 'connected')`),
      safeCount(`SELECT COUNT(*) AS count FROM calls
                 WHERE status = 'completed'
                   AND ended_at >= NOW() AT TIME ZONE 'Africa/Lagos' - INTERVAL '1 day'
                   AND ended_at IS NOT NULL`),
      safeCount(`SELECT COUNT(*) AS count FROM emergency_requests
                 WHERE status = 'searching'`),
      safeCount(`SELECT COUNT(*) AS count FROM emergency_requests
                 WHERE status IN ('accepted', 'connected')`),
      safeCount(`SELECT COUNT(*) AS count FROM bookings
                 WHERE scheduled_start > NOW()
                   AND status NOT IN ('cancelled', 'rejected', 'completed')`),
      safeCount(`SELECT COUNT(*) AS count FROM bookings
                 WHERE scheduled_start >= (NOW() AT TIME ZONE 'Africa/Lagos')::date
                   AND scheduled_start  < (NOW() AT TIME ZONE 'Africa/Lagos')::date + INTERVAL '1 day'
                   AND status NOT IN ('cancelled', 'rejected', 'completed')`),
    ]);

    res.json({
      totalUsers,
      approvedInterpreters,
      pendingInterpreters,
      rejectedInterpreters,
      activeCalls,
      completedCallsToday,
      openEmergencyRequests,
      matchedEmergencyRequests,
      upcomingBookings,
      bookingsToday,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[admin/dashboard] error:', err);
    res.status(500).json({ error: 'Failed to fetch dashboard metrics' });
  }
});

// ─── GET /api/admin/calls ─────────────────────────────────────────────────────

router.get('/calls', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         c.id,
         c.call_type                                               AS "callType",
         c.status,
         c.created_at                                             AS "createdAt",
         c.ringing_at                                             AS "ringingAt",
         c.connected_at                                           AS "connectedAt",
         c.ended_at                                               AS "endedAt",
         EXTRACT(EPOCH FROM (c.ended_at - c.connected_at))::int   AS "durationSeconds",
         u.full_name                                              AS "creatorName",
         u.phone                                                  AS "creatorPhone",
         COUNT(DISTINCT cp.id)                                    AS "participantCount",
         EXISTS(
           SELECT 1 FROM call_transcripts ct WHERE ct.call_id = c.id
         )                                                         AS "hasTranscript"
       FROM calls c
       LEFT JOIN users             u  ON u.id  = c.created_by
       LEFT JOIN call_participants cp ON cp.call_id = c.id
       GROUP BY c.id, u.full_name, u.phone
       ORDER BY c.created_at DESC
       LIMIT 50`
    );

    const calls = rows.map((r) => ({
      id:               r.id as string,
      callType:         r.callType as string,
      status:           r.status as string,
      createdAt:        r.createdAt as Date,
      ringingAt:        r.ringingAt as Date | null,
      connectedAt:      r.connectedAt as Date | null,
      endedAt:          r.endedAt as Date | null,
      durationSeconds:  r.durationSeconds as number | null,
      creatorName:      r.creatorName as string | null,
      creatorPhone:     r.creatorPhone as string | null,
      participantCount: parseInt(r.participantCount as string, 10),
      hasTranscript:    r.hasTranscript as boolean,
    }));

    res.json({ calls });
  } catch (err) {
    console.error('[admin/calls] error:', err);
    res.status(500).json({ error: 'Failed to fetch calls' });
  }
});

// ─── GET /api/admin/emergency-requests ────────────────────────────────────────

router.get('/emergency-requests', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         er.id,
         er.status,
         er.priority,
         er.lga,
         er.situation_description                  AS "situationDescription",
         er.requested_at                           AS "createdAt",
         er.matched_at                             AS "matchedAt",
         er.accepted_at                            AS "acceptedAt",
         er.connected_at                           AS "connectedAt",
         er.completed_at                           AS "completedAt",
         er.cancelled_at                           AS "cancelledAt",
         er.call_id                                AS "callId",
         -- Requester info (from snapshot columns — no join needed for name)
         er.user_id                                AS "requesterId",
         er.user_name                              AS "requesterName",
         er.user_phone                             AS "requesterPhone",
         -- Matched interpreter
         er.matched_interpreter_id                 AS "matchedInterpreterId",
         u_int.full_name                           AS "matchedInterpreterName"
       FROM emergency_requests er
       LEFT JOIN users u_int ON u_int.id = er.matched_interpreter_id
       ORDER BY
         -- open ones first
         CASE WHEN er.status IN ('searching','accepted','connected') THEN 0 ELSE 1 END ASC,
         er.requested_at DESC
       LIMIT 50`
    );

    const emergencies = rows.map((r) => ({
      id:                    r.id as string,
      status:                r.status as string,
      priority:              r.priority as string,
      lga:                   r.lga as string | null,
      situationDescription:  r.situationDescription as string | null,
      createdAt:             r.createdAt as Date,
      matchedAt:             r.matchedAt as Date | null,
      acceptedAt:            r.acceptedAt as Date | null,
      connectedAt:           r.connectedAt as Date | null,
      completedAt:           r.completedAt as Date | null,
      cancelledAt:           r.cancelledAt as Date | null,
      callId:                r.callId as string | null,
      requesterId:           r.requesterId as string,
      requesterName:         r.requesterName as string | null,
      requesterPhone:        r.requesterPhone as string | null,
      matchedInterpreterId:  r.matchedInterpreterId as string | null,
      matchedInterpreterName: r.matchedInterpreterName as string | null,
    }));

    res.json({ emergencies });
  } catch (err) {
    console.error('[admin/emergency-requests] error:', err);
    res.status(500).json({ error: 'Failed to fetch emergency requests' });
  }
});

// ─── GET /api/admin/bookings ──────────────────────────────────────────────────

router.get('/bookings', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         b.id,
         b.service_type       AS "serviceType",
         b.preferred_language AS "preferredLanguage",
         b.purpose,
         b.booking_date       AS "bookingDate",
         b.start_time         AS "startTime",
         b.duration,
         b.status,
         b.scheduled_start    AS "scheduledStart",
         b.scheduled_end      AS "scheduledEnd",
         b.created_at         AS "createdAt",
         b.user_id            AS "requesterId",
         u_req.full_name      AS "requesterName",
         u_req.phone          AS "requesterPhone",
         b.interpreter_id     AS "interpreterId",
         COALESCE(u_int.full_name, i.name)   AS "interpreterName"
       FROM bookings b
       LEFT JOIN users        u_req ON u_req.id = b.user_id
       LEFT JOIN users        u_int ON u_int.id::text = b.interpreter_id
       LEFT JOIN interpreters i     ON i.id = b.interpreter_id
       ORDER BY
         CASE WHEN b.scheduled_start > NOW() THEN 0 ELSE 1 END ASC,
         b.scheduled_start ASC NULLS LAST,
         b.created_at DESC
       LIMIT 50`
    );

    const bookings = rows.map((r) => ({
      id:                r.id as string,
      serviceType:       r.serviceType as string,
      preferredLanguage: r.preferredLanguage as string,
      purpose:           r.purpose as string,
      bookingDate:       r.bookingDate as string,
      startTime:         r.startTime as string,
      duration:          r.duration as number,
      status:            r.status as string,
      scheduledStart:    r.scheduledStart as Date | null,
      scheduledEnd:      r.scheduledEnd as Date | null,
      createdAt:         r.createdAt as Date,
      requesterId:       r.requesterId as string,
      requesterName:     r.requesterName as string | null,
      requesterPhone:    r.requesterPhone as string | null,
      interpreterId:     r.interpreterId as string,
      interpreterName:   r.interpreterName as string | null,
    }));

    res.json({ bookings });
  } catch (err) {
    console.error('[admin/bookings] error:', err);
    res.status(500).json({ error: 'Failed to fetch bookings' });
  }
});

// ─── GET /api/admin/users/:id ─────────────────────────────────────────────────

router.get('/users/:id', requireAuth, requireAdmin, validateUuidParam('id'), async (req, res) => {
  const { id } = req.params;
  try {
    // User profile
    const userResult = await pool.query(
      `SELECT id, phone, full_name, role, approval_status, is_admin, is_onboarded,
              lga, state, avatar_url, availability, created_at, updated_at
       FROM users WHERE id = $1`,
      [id]
    );
    if (userResult.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const u = userResult.rows[0];

    // Recent calls (as participant — metadata only, no transcripts)
    const callsResult = await pool.query(
      `SELECT c.id, c.call_type, c.status, c.created_at, c.connected_at, c.ended_at,
              EXTRACT(EPOCH FROM (c.ended_at - c.connected_at))::int AS duration_seconds
       FROM calls c
       JOIN call_participants cp ON cp.call_id = c.id AND cp.user_id = $1
       ORDER BY c.created_at DESC
       LIMIT 10`,
      [id]
    ).catch(() => ({ rows: [] }));

    // Recent bookings (as requester)
    const bookingsResult = await pool.query(
      `SELECT b.id, b.service_type, b.booking_date, b.start_time, b.duration,
              b.status, b.scheduled_start,
              COALESCE(u_int.full_name, i.name) AS interpreter_name
       FROM bookings b
       LEFT JOIN users        u_int ON u_int.id::text = b.interpreter_id
       LEFT JOIN interpreters i     ON i.id = b.interpreter_id
       WHERE b.user_id = $1
       ORDER BY b.created_at DESC
       LIMIT 10`,
      [id]
    ).catch(() => ({ rows: [] }));

    // Recent emergency requests (as requester)
    const emergencyResult = await pool.query(
      `SELECT id, status, priority, lga, requested_at AS created_at, accepted_at, call_id
       FROM emergency_requests
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 10`,
      [id]
    ).catch(() => ({ rows: [] }));

    res.json({
      user: {
        id:             u.id as string,
        phone:          u.phone as string,
        fullName:       u.full_name as string | null,
        role:           u.role as string,
        approvalStatus: u.approval_status as string | null,
        isAdmin:        u.is_admin === true,
        isOnboarded:    u.is_onboarded === true,
        lga:            u.lga as string | null,
        state:          u.state as string | null,
        availability:   u.availability as string | null,
        createdAt:      u.created_at as Date,
        updatedAt:      u.updated_at as Date | null,
      },
      recentCalls: callsResult.rows.map((r) => ({
        id:              r.id as string,
        callType:        r.call_type as string,
        status:          r.status as string,
        createdAt:       r.created_at as Date,
        connectedAt:     r.connected_at as Date | null,
        endedAt:         r.ended_at as Date | null,
        durationSeconds: r.duration_seconds as number | null,
      })),
      recentBookings: bookingsResult.rows.map((r) => ({
        id:              r.id as string,
        serviceType:     r.service_type as string,
        bookingDate:     r.booking_date as string,
        startTime:       r.start_time as string,
        duration:        r.duration as number,
        status:          r.status as string,
        scheduledStart:  r.scheduled_start as Date | null,
        interpreterName: r.interpreter_name as string | null,
      })),
      recentEmergencies: emergencyResult.rows.map((r) => ({
        id:         r.id as string,
        status:     r.status as string,
        priority:   r.priority as string,
        lga:        r.lga as string | null,
        createdAt:  r.created_at as Date,
        acceptedAt: r.accepted_at as Date | null,
        callId:     r.call_id as string | null,
      })),
    });
  } catch (err) {
    console.error('[admin/users/:id] error:', err);
    res.status(500).json({ error: 'Failed to fetch user detail' });
  }
});

// ─── Existing routes (unchanged) ──────────────────────────────────────────────

// GET /api/admin/interpreter-candidates
router.get('/interpreter-candidates', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, phone, full_name, lga, approval_status, created_at, updated_at
       FROM users
       WHERE role = 'interpreter'
       ORDER BY created_at DESC`
    );
    res.json({
      candidates: rows.map((r) => ({
        id:             r.id,
        phone:          r.phone,
        fullName:       r.full_name,
        lga:            r.lga,
        approvalStatus: r.approval_status,
        appliedAt:      r.created_at,
        updatedAt:      r.updated_at,
      })),
    });
  } catch (err) {
    console.error('[admin/interpreter-candidates] error:', err);
    res.status(500).json({ error: 'Failed to fetch candidates' });
  }
});

// POST /api/admin/approve-interpreter  { userId }
const ApproveSchema = z.object({ userId: z.string().min(1) });

router.post('/approve-interpreter', requireAuth, requireAdmin, async (req, res) => {
  const parsed = ApproveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'userId is required' });
    return;
  }
  try {
    const result = await pool.query(
      `UPDATE users SET approval_status = 'approved', updated_at = NOW()
       WHERE id = $1 AND role = 'interpreter'
       RETURNING id, phone, full_name, approval_status`,
      [parsed.data.userId]
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Interpreter not found' });
      return;
    }
    const row = result.rows[0];
    console.log('[admin] Approved interpreter:', row.id, row.phone);
    res.json({ success: true, user: { id: row.id, phone: row.phone, approvalStatus: row.approval_status } });
  } catch (err) {
    console.error('[admin/approve-interpreter] error:', err);
    res.status(500).json({ error: 'Failed to approve interpreter' });
  }
});

// POST /api/admin/interpreters/:id/approve
router.post('/interpreters/:id/approve', requireAuth, requireAdmin, validateUuidParam('id'), async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `UPDATE users SET approval_status = 'approved', updated_at = NOW()
       WHERE id = $1 AND role = 'interpreter'
       RETURNING id, phone, approval_status`,
      [id]
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Interpreter not found' });
      return;
    }
    const row = result.rows[0];
    console.log('[admin] Approved interpreter:', row.id);
    res.json({ success: true, approvalStatus: row.approval_status });
  } catch (err) {
    console.error('[admin/interpreters/approve] error:', err);
    res.status(500).json({ error: 'Failed to approve' });
  }
});

// POST /api/admin/interpreters/:id/reject
router.post('/interpreters/:id/reject', requireAuth, requireAdmin, validateUuidParam('id'), async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `UPDATE users SET approval_status = 'rejected', updated_at = NOW()
       WHERE id = $1 AND role = 'interpreter'
       RETURNING id, phone, approval_status`,
      [id]
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Interpreter not found' });
      return;
    }
    const row = result.rows[0];
    console.log('[admin] Rejected interpreter:', row.id);
    res.json({ success: true, approvalStatus: row.approval_status });
  } catch (err) {
    console.error('[admin/interpreters/reject] error:', err);
    res.status(500).json({ error: 'Failed to reject' });
  }
});

// GET /api/admin/users
router.get('/users', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, phone, full_name, role, approval_status, is_admin, created_at
       FROM users
       ORDER BY created_at DESC
       LIMIT 200`
    );
    res.json({
      users: rows.map((r) => ({
        id:             r.id,
        phone:          r.phone,
        fullName:       r.full_name,
        role:           r.role,
        approvalStatus: r.approval_status,
        isAdmin:        r.is_admin === true,
        registeredAt:   r.created_at,
      })),
    });
  } catch (err) {
    console.error('[admin/users] error:', err);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// POST /api/admin/toggle-role
const ToggleRoleSchema = z.object({
  targetUserId: z.string().min(1),
  makeAdmin:    z.boolean(),
});

router.post('/toggle-role', requireAuth, requireAdmin, async (req, res) => {
  const parsed = ToggleRoleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'targetUserId (string) and makeAdmin (boolean) are required' });
    return;
  }

  const { targetUserId, makeAdmin } = parsed.data;
  const requestingUserId = req.user!.userId;

  if (targetUserId === requestingUserId) {
    res.status(400).json({ error: 'Admins cannot change their own admin status' });
    return;
  }

  try {
    // ── Last-admin protection ────────────────────────────────────────────────
    // Revoking admin (makeAdmin = false) is only allowed when at least two admins
    // exist, so the platform can never reach zero administrators.
    if (!makeAdmin) {
      const countResult = await pool.query(
        `SELECT COUNT(*) AS count FROM users WHERE is_admin = true`
      );
      const adminCount = parseInt((countResult.rows[0] as { count: string }).count, 10);
      if (adminCount <= 1) {
        res.status(409).json({ error: 'Cannot remove the last administrator.' });
        return;
      }
    }

    const result = await pool.query(
      `UPDATE users
       SET is_admin = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, phone, full_name, is_admin`,
      [makeAdmin, targetUserId]
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const row = result.rows[0] as { id: string; phone: string; full_name: string; is_admin: boolean };
    const action = makeAdmin ? 'admin_granted' : 'admin_revoked';
    console.log(
      `[admin/toggle-role] ${action} — target: ${row.id} (${row.phone}) | actor: ${requestingUserId} | is_admin → ${row.is_admin}`
    );
    res.json({
      success: true,
      user: { id: row.id, phone: row.phone, isAdmin: row.is_admin === true },
    });
  } catch (err) {
    console.error('[admin/toggle-role] error:', err);
    res.status(500).json({ error: 'Failed to update admin status' });
  }
});

export default router;
