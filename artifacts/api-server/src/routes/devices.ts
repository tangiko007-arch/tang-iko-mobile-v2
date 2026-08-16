/**
 * routes/devices.ts
 *
 * POST   /api/devices/token   — register or update a device FCM push token
 * DELETE /api/devices/token   — remove a device push token (on logout)
 *
 * Security rules:
 *   - Both endpoints require a valid JWT (requireAuth middleware).
 *   - A user may only register / remove their OWN token; identity comes from JWT.
 *   - If the same push_token is re-registered by a different user (device
 *     transfer), the row is updated to the new owner so the old user stops
 *     receiving calls on that device.
 *   - Push tokens are never returned in any API response.
 */

import { Router, type IRouter } from 'express';
import { z } from 'zod/v4';
import { pool } from '@workspace/db';
import { requireAuth } from '../middleware/requireAuth.js';

const router: IRouter = Router();

// ─── Table setup ──────────────────────────────────────────────────────────────

let tableReady = false;

async function ensureTable(): Promise<void> {
  if (tableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS devices (
      id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID        NOT NULL REFERENCES users(id),
      push_token  TEXT        NOT NULL,
      platform    TEXT        NOT NULL DEFAULT 'android'
                              CHECK (platform IN ('android', 'ios')),
      invalid     BOOLEAN     NOT NULL DEFAULT false,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (push_token)
    )
  `);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices(user_id)`
  );
  tableReady = true;
}

ensureTable().catch((err) => {
  console.error('[devices] Failed to ensure devices table:', err);
});

// ─── Schemas ──────────────────────────────────────────────────────────────────

const RegisterTokenSchema = z.object({
  pushToken: z.string().min(10).max(4096),
  platform:  z.enum(['android', 'ios']).default('android'),
});

const DeleteTokenSchema = z.object({
  pushToken: z.string().min(10).max(4096),
});

// ─── POST /api/devices/token ──────────────────────────────────────────────────

router.post('/token', requireAuth, async (req, res) => {
  const parsed = RegisterTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const userId = req.user!.userId;
  const { pushToken, platform } = parsed.data;

  try {
    await ensureTable();
    await pool.query(
      `INSERT INTO devices (user_id, push_token, platform, invalid, updated_at)
       VALUES ($1, $2, $3, false, NOW())
       ON CONFLICT (push_token) DO UPDATE SET
         user_id    = EXCLUDED.user_id,
         platform   = EXCLUDED.platform,
         invalid    = false,
         updated_at = NOW()`,
      [userId, pushToken, platform]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /api/devices/token]', err);
    res.status(500).json({ error: 'Failed to register device token' });
  }
});

// ─── DELETE /api/devices/token ────────────────────────────────────────────────

router.delete('/token', requireAuth, async (req, res) => {
  const parsed = DeleteTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const userId = req.user!.userId;
  const { pushToken } = parsed.data;

  try {
    await ensureTable();
    // Only delete tokens owned by the authenticated user
    await pool.query(
      `DELETE FROM devices WHERE push_token = $1 AND user_id = $2`,
      [pushToken, userId]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/devices/token]', err);
    res.status(500).json({ error: 'Failed to remove device token' });
  }
});

export default router;
