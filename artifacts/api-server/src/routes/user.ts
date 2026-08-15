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
