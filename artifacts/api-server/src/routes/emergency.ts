/**
 * routes/emergency.ts
 *
 * POST /api/emergency/request-interpreter
 *   Creates an urgent dispatch request for an on-ground physical interpreter.
 *   Stores the user's location, LGA, and address details.
 *   Returns the request ID and dispatch status.
 *   Requires: Authorization: Bearer <accessToken>
 */

import { Router, type IRouter } from 'express';
import { z } from 'zod/v4';
import { pool } from '@workspace/db';
import { randomUUID } from 'crypto';
import { requireAuth } from '../middleware/requireAuth.js';

const router: IRouter = Router();

const EmergencyRequestSchema = z.object({
  addressDetails:       z.string().optional(),
  latitude:             z.number().optional(),
  longitude:            z.number().optional(),
  situationDescription: z.string().optional(),
});

router.post('/request-interpreter', requireAuth, async (req, res) => {
  const parsed = EmergencyRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const { addressDetails, latitude, longitude, situationDescription } = parsed.data;
  const { userId } = req.user!;

  try {
    // Fetch user details for the request record
    const userResult = await pool.query(
      `SELECT phone, full_name, lga FROM users WHERE id = $1`,
      [userId]
    );

    if (userResult.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const user = userResult.rows[0];
    const requestId = randomUUID();

    await pool.query(
      `INSERT INTO emergency_requests
         (id, user_id, user_name, user_phone, lga, address_details, latitude, longitude, status, situation_description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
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
      ]
    );

    console.log(
      `[emergency] REQUEST CREATED — id: ${requestId} | user: ${userId} | lga: ${user.lga ?? 'unknown'}` +
      (situationDescription ? ` | situation: ${situationDescription.slice(0, 60)}` : '')
    );

    res.json({
      success:    true,
      requestId,
      status:     'pending',
      message:    `Interpreter Requested — Dispatch team notified for ${user.lga ?? 'your'} LGA`,
      dispatchedTo: user.lga ?? null,
    });
  } catch (err) {
    console.error('[emergency/request-interpreter] DB error:', err);
    res.status(500).json({ error: 'Failed to create emergency request' });
  }
});

export default router;
