/**
 * routes/auth.ts
 *
 * POST /api/auth/send-otp
 *   Sends a one-time password via Twilio Verify.
 *   Body: { phone }
 *
 * POST /api/auth/verify-otp
 *   Verifies the OTP entered by the user.
 *   Body: { phone, code }
 *   Returns: { valid, accessToken, refreshToken, userId, isNewUser, isOnboarded }
 */

import { Router, type IRouter } from 'express';
import twilio from 'twilio';
import jwt from 'jsonwebtoken';
import { z } from 'zod/v4';
import { pool } from '@workspace/db';
import { randomUUID } from 'crypto';

const router: IRouter = Router();

// ── E.164 normaliser ──────────────────────────────────────────────────────
function normalisePhone(raw: string): string {
  const stripped = raw.trim().replace(/[^\d+]/g, '');
  if (stripped.startsWith('+')) return stripped;
  if (stripped.startsWith('234')) return '+' + stripped;
  if (stripped.startsWith('0')) return '+234' + stripped.slice(1);
  return '+234' + stripped;
}

// ── Zod schemas ────────────────────────────────────────────────────────────
const RawPhoneSchema = z.object({
  phone: z.string().min(1, 'Phone is required'),
});

const VerifyOtpSchema = z.object({
  phone: z.string().min(1, 'Phone is required'),
  code:  z.string().length(6, 'OTP must be 6 digits'),
});

const E164_RE = /^\+[1-9]\d{6,14}$/;

// ── Lazy Twilio client ─────────────────────────────────────────────────────
function getTwilioClient() {
  const sid     = process.env.TWILIO_ACCOUNT_SID;
  const token   = process.env.TWILIO_AUTH_TOKEN;
  const service = process.env.TWILIO_VERIFY_SERVICE_SID;
  if (!sid || !token || !service) return null;
  return { client: twilio(sid, token), service };
}

// ── Admin phone helper ────────────────────────────────────────────────────
// Flexible match: strips +234 / 234 / leading 0, then compares last 10 digits.
// Works regardless of how the caller formatted the number.
function isAdminPhone(e164Phone: string): boolean {
  const ADMIN_10_DIGIT = ['8034365232', '8138269899'];
  const digits = e164Phone.replace(/^\+?234/, '').replace(/^0/, '').replace(/\D/g, '');
  return ADMIN_10_DIGIT.includes(digits);
}

// ── DB helpers ─────────────────────────────────────────────────────────────
async function upsertUser(phone: string): Promise<{
  userId: string;
  isNewUser: boolean;
  isOnboarded: boolean;
  role: string;
  approvalStatus: string | null;
  fullName: string | null;
  lga: string | null;
  isAdmin: boolean;
  avatarUrl: string | null;
}> {
  const existing = await pool.query(
    `SELECT id, is_onboarded, role, approval_status, full_name, lga,
            COALESCE(is_admin, false) AS is_admin, avatar_url
     FROM users WHERE phone = $1`,
    [phone]
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    // Ensure super-admin phones always have is_admin = true (upgrades pre-existing accounts)
    const shouldBeAdmin = isAdminPhone(phone);
    if (shouldBeAdmin && !row.is_admin) {
      await pool.query(`UPDATE users SET is_admin = true WHERE id = $1`, [row.id]);
    }
    return {
      userId:         row.id,
      isNewUser:      false,
      isOnboarded:    row.is_onboarded,
      role:           row.role,
      approvalStatus: row.approval_status,
      fullName:       row.full_name,
      lga:            row.lga,
      isAdmin:        shouldBeAdmin || row.is_admin === true,
      avatarUrl:      row.avatar_url ?? null,
    };
  }

  // Auto-grant admin to designated admin phone numbers on first registration
  const isAdmin = isAdminPhone(phone);

  const id = randomUUID();
  await pool.query(
    `INSERT INTO users (id, phone, role, is_onboarded, is_admin)
     VALUES ($1, $2, 'deaf_user', false, $3)`,
    [id, phone, isAdmin]
  );
  return {
    userId:         id,
    isNewUser:      true,
    isOnboarded:    false,
    role:           'deaf_user',
    approvalStatus: null,
    fullName:       null,
    lga:            null,
    isAdmin,
    avatarUrl:      null,
  };
}

// ── POST /api/auth/send-otp ────────────────────────────────────────────────
router.post('/send-otp', async (req, res) => {
  const parsed = RawPhoneSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const rawPhone        = parsed.data.phone;
  const normalisedPhone = normalisePhone(rawPhone);

  console.log('[send-otp] raw input    :', rawPhone);
  console.log('[send-otp] normalised   :', normalisedPhone);

  if (!E164_RE.test(normalisedPhone)) {
    console.warn('[send-otp] REJECTED — not valid E.164 after normalisation:', normalisedPhone);
    res.status(400).json({
      error: 'Invalid phone number',
      detail: `Could not normalise "${rawPhone}" to E.164. Expected format: +2348012345678 or 08012345678.`,
    });
    return;
  }

  const tw = getTwilioClient();

  if (!tw) {
    if (process.env.NODE_ENV === 'production') {
      console.error('[send-otp] FATAL — Twilio credentials not configured in production');
      res.status(503).json({ error: 'Twilio credentials not configured' });
      return;
    }
    console.log('[send-otp] DEV STUB — returning mock success (code: 123456)');
    res.json({ success: true, _stub: true, message: 'Dev mode: use code 123456' });
    return;
  }

  console.log('[send-otp] Calling Twilio Verify → service:', tw.service);

  try {
    const verification = await tw.client.verify.v2
      .services(tw.service)
      .verifications.create({ to: normalisedPhone, channel: 'sms' });

    console.log('[send-otp] Twilio response → status:', verification.status, '| sid:', verification.sid);
    res.json({ success: true });
  } catch (err: unknown) {
    const twilioCode = (err as { code?: number })?.code;
    const msg        = err instanceof Error ? err.message : String(err);

    console.error('[send-otp] Twilio ERROR');
    console.error('  → Error Code   :', twilioCode ?? 'n/a');
    console.error('  → Error Message:', msg);
    console.error('  → Phone sent   :', normalisedPhone);

    if (process.env.NODE_ENV !== 'production') {
      console.log('');
      console.log('  ┌──────────────────────────────────────────────┐');
      console.log('  │  DEV FALLBACK OTP (Twilio failed)            │');
      console.log('  │  Use code  123456  to complete verification  │');
      console.log('  └──────────────────────────────────────────────┘');
      console.log('');
    }

    res.status(502).json({
      error:      'Failed to send OTP',
      twilioCode: twilioCode ?? null,
      detail:     msg,
    });
  }
});

// ── POST /api/auth/verify-otp ──────────────────────────────────────────────
router.post('/verify-otp', async (req, res) => {
  const parsed = VerifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const rawPhone        = parsed.data.phone;
  const normalisedPhone = normalisePhone(rawPhone);
  const { code }        = parsed.data;

  console.log('[verify-otp] raw input  :', rawPhone);
  console.log('[verify-otp] normalised :', normalisedPhone);

  if (!E164_RE.test(normalisedPhone)) {
    res.status(400).json({
      error:  'Invalid phone number',
      detail: `Could not normalise "${rawPhone}" to E.164.`,
    });
    return;
  }

  const tw = getTwilioClient();

  // ── Helper: issue tokens once OTP is confirmed ───────────────────────────
  async function issueSession() {
    const userInfo = await upsertUser(normalisedPhone);
    const accessToken  = signJwt(userInfo.userId, normalisedPhone, 'access');
    const refreshToken = signJwt(userInfo.userId, normalisedPhone, 'refresh');
    return { ...userInfo, accessToken, refreshToken };
  }

  // Dev stub — no Twilio credentials at all
  if (!tw) {
    if (process.env.NODE_ENV === 'production') {
      res.status(503).json({ error: 'Twilio credentials not configured' });
      return;
    }
    const valid = code === '123456';
    console.log('[verify-otp] DEV STUB — code match:', valid);
    if (!valid) {
      res.status(401).json({ valid: false, error: 'Invalid OTP' });
      return;
    }
    const session = await issueSession();
    res.json({ valid: true, ...session });
    return;
  }

  console.log('[verify-otp] Calling Twilio Verify check → service:', tw.service);

  try {
    const check = await tw.client.verify.v2
      .services(tw.service)
      .verificationChecks.create({ to: normalisedPhone, code });

    console.log('[verify-otp] Twilio response → status:', check.status);

    if (check.status !== 'approved') {
      res.status(401).json({ valid: false, error: 'Invalid or expired OTP' });
      return;
    }

    const session = await issueSession();
    res.json({ valid: true, ...session });
  } catch (err: unknown) {
    const twilioCode = (err as { code?: number })?.code;
    const msg        = err instanceof Error ? err.message : String(err);

    console.error('[verify-otp] Twilio ERROR');
    console.error('  → Error Code   :', twilioCode ?? 'n/a');
    console.error('  → Error Message:', msg);

    if (process.env.NODE_ENV !== 'production') {
      console.log('');
      console.log('  ┌──────────────────────────────────────────────┐');
      console.log('  │  DEV FALLBACK — Twilio verify failed         │');
      console.log('  │  Accepting dev code  123456  as valid        │');
      console.log('  └──────────────────────────────────────────────┘');
      console.log('');
      if (code === '123456') {
        const session = await issueSession();
        res.json({ valid: true, ...session });
        return;
      }
      res.status(401).json({ valid: false, error: 'Invalid OTP (dev fallback active — use 123456)' });
      return;
    }

    res.status(502).json({
      error:      'Failed to verify OTP',
      twilioCode: twilioCode ?? null,
      detail:     msg,
    });
  }
});

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Sign a JWT with an explicit tokenType claim.
 * Access tokens expire in 30 days; refresh tokens in 90 days.
 * The tokenType claim prevents the two token types being interchanged:
 *   requireAuth  → rejects refresh tokens
 *   /auth/refresh → rejects access tokens
 */
function signJwt(userId: string, phone: string, tokenType: 'access' | 'refresh' = 'access'): string {
  const secret    = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET not configured');
  const expiresIn = tokenType === 'access' ? '30d' : '90d';
  return jwt.sign({ sub: userId, userId, phone, tokenType }, secret, { expiresIn } as object);
}

// ── POST /api/auth/refresh ─────────────────────────────────────────────────

const RefreshSchema = z.object({ refreshToken: z.string().min(1) });

router.post('/refresh', async (req, res) => {
  const parsed = RefreshSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'refreshToken is required' });
    return;
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'Server misconfigured — JWT_SECRET not set' });
    return;
  }

  try {
    const payload = jwt.verify(parsed.data.refreshToken, secret) as {
      userId:     string;
      phone:      string;
      tokenType?: string;
    };

    // Only accept refresh tokens — reject access tokens and legacy untyped tokens
    if (payload.tokenType !== 'refresh') {
      res.status(401).json({ error: 'Unauthorized — invalid token type' });
      return;
    }

    // Confirm the user still exists
    const { rows } = await pool.query(
      'SELECT id, phone FROM users WHERE id = $1',
      [payload.userId]
    );
    if (!rows.length) {
      res.status(401).json({ error: 'Unauthorized — user not found' });
      return;
    }

    const user           = rows[0];
    const accessToken    = signJwt(user.id, user.phone, 'access');
    const refreshToken   = signJwt(user.id, user.phone, 'refresh');

    res.json({ accessToken, refreshToken });
  } catch {
    res.status(401).json({ error: 'Unauthorized — invalid or expired refresh token' });
  }
});

export { signJwt };
export default router;
