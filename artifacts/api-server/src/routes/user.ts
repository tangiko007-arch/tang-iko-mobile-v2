/**
 * routes/user.ts
 *
 * POST /api/user/profile
 *   Saves the user's onboarding profile (full name, role, LGA, etc.).
 *   Sets is_onboarded = true.
 *   Returns the updated user record.
 *   Requires: Authorization: Bearer <accessToken>
 */

import { Router, type IRouter } from 'express';
import { z } from 'zod/v4';
import { pool } from '@workspace/db';
import { requireAuth } from '../middleware/requireAuth.js';

const router: IRouter = Router();

// Flexible admin phone matcher — strips +234/234/leading 0, checks last 10 digits
function isAdminPhone(phone: string): boolean {
  const ADMIN_10_DIGIT = ['8034365232', '8138269899'];
  const digits = phone.replace(/^\+?234/, '').replace(/^0/, '').replace(/\D/g, '');
  return ADMIN_10_DIGIT.includes(digits);
}

// ─── GET /api/user/me ─────────────────────────────────────────────────────────

router.get('/me', requireAuth, async (req, res) => {
  const userId = req.user!.userId;
  try {
    const { rows } = await pool.query(
      `SELECT id, phone, full_name, lga, state, avatar_url,
              role, approval_status, is_onboarded,
              COALESCE(is_admin, false) AS is_admin,
              COALESCE(availability, 'available') AS availability
       FROM users WHERE id = $1`,
      [userId]
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const row = rows[0];

    // Force admin status for designated super-admin phones
    const forceAdmin = isAdminPhone(row.phone);
    if (forceAdmin && !row.is_admin) {
      await pool.query(`UPDATE users SET is_admin = true WHERE id = $1`, [userId]);
    }

    res.json({
      id:             row.id,
      phone:          row.phone,
      fullName:       row.full_name,
      lga:            row.lga,
      state:          row.state,
      avatarUrl:      row.avatar_url,
      role:           row.role,
      approvalStatus: row.approval_status,
      isOnboarded:    row.is_onboarded,
      isAdmin:        forceAdmin || row.is_admin === true,
      availability:   row.availability ?? 'available',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[user/me] error:', msg);
    res.status(500).json({ error: 'Failed to fetch user', detail: msg });
  }
});

// ─── POST /api/user/update-profile ───────────────────────────────────────────

const UpdateProfileSchema = z.object({
  fullName:  z.string().min(1).max(80).optional(),
  lga:       z.string().min(1).max(80).optional(),
  state:     z.string().min(1).max(80).optional(),
  avatarUrl: z.string().max(8_000_000).nullable().optional(), // data URL or null (10 MB safe)
});

router.post('/update-profile', requireAuth, async (req, res) => {
  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid data', issues: parsed.error.issues });
    return;
  }

  const { fullName, lga, state, avatarUrl } = parsed.data;
  const userId = req.user!.userId;

  try {
    const result = await pool.query(
      `UPDATE users
       SET full_name  = COALESCE($1, full_name),
           lga        = COALESCE($2, lga),
           state      = COALESCE($3, state),
           avatar_url = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE avatar_url END,
           updated_at = NOW()
       WHERE id = $5
       RETURNING id, phone, full_name, lga, state, avatar_url,
                 COALESCE(is_admin, false) AS is_admin`,
      [fullName ?? null, lga ?? null, state ?? null, avatarUrl ?? null, userId]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const row = result.rows[0];

    // Force admin status for designated super-admin phones
    const forceAdmin = isAdminPhone(row.phone);
    if (forceAdmin && !row.is_admin) {
      await pool.query(`UPDATE users SET is_admin = true WHERE id = $1`, [userId]);
    }

    console.log('[user/update-profile] updated userId:', userId);
    res.json({
      success: true,
      user: {
        id:        row.id,
        phone:     row.phone,
        fullName:  row.full_name,
        lga:       row.lga,
        state:     row.state,
        avatarUrl: row.avatar_url,
        isAdmin:   forceAdmin || row.is_admin === true,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[user/update-profile] error:', msg);
    res.status(500).json({ error: 'Failed to update profile', detail: msg });
  }
});

const ProfileSchema = z.object({
  fullName:         z.string().min(1, 'Full name is required').max(80),
  role:             z.enum(['deaf_user', 'doctor_nurse', 'interpreter', 'family_member', 'hearing_user']),
  lga:              z.string().min(1, 'LGA is required'),
  gender:           z.enum(['male', 'female']).optional(),
  emergencyContact: z.string().optional(),
});

router.post('/profile', requireAuth, async (req, res) => {
  const parsed = ProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile data', issues: parsed.error.issues });
    return;
  }

  const { fullName, role, lga, gender, emergencyContact } = parsed.data;
  const userId = req.user!.userId;

  const approvalStatus = role === 'interpreter' ? 'pending_approval' : 'approved';

  try {
    const result = await pool.query(
      `UPDATE users
       SET full_name        = $1,
           occupation_role  = $2,
           lga              = $3,
           gender           = $4,
           emergency_contact= $5,
           role             = $2,
           approval_status  = $6,
           is_onboarded     = true,
           updated_at       = NOW()
       WHERE id = $7
       RETURNING id, phone, full_name, occupation_role, state, lga, role,
                 approval_status, is_onboarded, gender, emergency_contact`,
      [fullName, role, lga, gender ?? null, emergencyContact ?? null, approvalStatus, userId]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const row = result.rows[0];
    console.log('[user/profile] saved for userId:', userId, '— role:', row.role, '| lga:', row.lga);

    res.json({
      success: true,
      user: {
        id:               row.id,
        phone:            row.phone,
        fullName:         row.full_name,
        occupationRole:   row.occupation_role,
        state:            row.state,
        lga:              row.lga,
        role:             row.role,
        approvalStatus:   row.approval_status,
        isOnboarded:      row.is_onboarded,
        gender:           row.gender,
        emergencyContact: row.emergency_contact,
      },
    });
  } catch (err) {
    console.error('[user/profile] DB error:', err);
    res.status(500).json({ error: 'Failed to save profile' });
  }
});

export default router;
