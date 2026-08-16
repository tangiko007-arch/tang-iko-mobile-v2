/**
 * routes/admin.ts
 *
 * Admin-only routes for interpreter approval management.
 * All routes require a valid Bearer JWT AND is_admin = true in the DB.
 *
 * POST /api/admin/approve-interpreter  { userId }
 * POST /api/admin/interpreters/:id/approve
 * POST /api/admin/interpreters/:id/reject
 * GET  /api/admin/interpreter-candidates  — pending interpreter registrations
 */

import { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import { pool } from '@workspace/db';
import { requireAuth } from '../middleware/requireAuth.js';
import { z } from 'zod/v4';

const router: IRouter = Router();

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

// ─── GET /api/admin/interpreter-candidates ────────────────────────────────────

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

// ─── POST /api/admin/approve-interpreter ─────────────────────────────────────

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

// ─── POST /api/admin/interpreters/:id/approve ────────────────────────────────

router.post('/interpreters/:id/approve', requireAuth, requireAdmin, async (req, res) => {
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

// ─── POST /api/admin/interpreters/:id/reject ─────────────────────────────────

router.post('/interpreters/:id/reject', requireAuth, requireAdmin, async (req, res) => {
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

// ─── GET /api/admin/users ─────────────────────────────────────────────────────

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

// ─── POST /api/admin/toggle-role ─────────────────────────────────────────────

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

    const row = result.rows[0];
    console.log(
      `[admin/toggle-role] User ${row.id} (${row.phone}) is_admin → ${row.is_admin}` +
      ` (by admin ${requestingUserId})`
    );
    res.json({
      success: true,
      user: {
        id:      row.id,
        phone:   row.phone,
        isAdmin: row.is_admin === true,
      },
    });
  } catch (err) {
    console.error('[admin/toggle-role] error:', err);
    res.status(500).json({ error: 'Failed to update admin status' });
  }
});

export default router;
