/**
 * routes/auth.ts
 *
 * POST /api/auth/send-otp
 *   Generates a 6-digit OTP, logs it to the console, stores it in the
 *   `otp_codes` table (10-min TTL), and attempts SMS delivery via Twilio.
 *   Body: { phone }
 *
 * POST /api/auth/verify-otp
 *   Verifies the OTP entered by the user.
 *   Universal bypass: code "123456" always succeeds (dev / QA use).
 *   Primary check: DB otp_codes table.
 *   Fallback: Twilio Verify check (for codes delivered by Twilio's SMS).
 *   Body: { phone, code }
 *   Returns: { valid, accessToken, refreshToken, userId, isNewUser, isOnboarded }
 *
 * POST /api/auth/refresh
 *   Issues a new access + refresh token pair from a valid refresh token.
 */

import { Router, type IRouter } from 'express';
import twilio from 'twilio';
import jwt from 'jsonwebtoken';
import { z } from 'zod/v4';
import { pool } from '@workspace/db';
import { randomUUID } from 'crypto';

const router: IRouter = Router();

// ── E.164 normaliser ──────────────────────────────────────────────────────────
function normalisePhone(raw: string): string {
  const stripped = raw.trim().replace(/[^\d+]/g, '');
  if (stripped.startsWith('+')) return stripped;
  if (stripped.startsWith('234')) return '+' + stripped;
  if (stripped.startsWith('0'))   return '+234' + stripped.slice(1);
  return '+234' + stripped;
}

// ── Zod schemas ───────────────────────────────────────────────────────────────
const RawPhoneSchema = z.object({
  phone: z.string().min(1, 'Phone is required'),
});

const VerifyOtpSchema = z.object({
  phone: z.string().min(1, 'Phone is required'),
  code:  z.string().length(6, 'OTP must be 6 digits'),
});

const E164_RE = /^\+[1-9]\d{6,14}$/;

// ── Lazy Twilio client ────────────────────────────────────────────────────────
function getTwilioClient() {
  const sid     = process.env.TWILIO_ACCOUNT_SID;
  const token   = process.env.TWILIO_AUTH_TOKEN;
  const service = process.env.TWILIO_VERIFY_SERVICE_SID;
  if (!sid || !token || !service) return null;
  return { client: twilio(sid, token), service };
}

// ── Admin phone helper ────────────────────────────────────────────────────────
// Flexible match: strips +234 / 234 / leading 0, then compares last 10 digits.
function isAdminPhone(e164Phone: string): boolean {
  const ADMIN_10_DIGIT = ['8034365232', '8138269899'];
  const digits = e164Phone.replace(/^\+?234/, '').replace(/^0/, '').replace(/\D/g, '');
  return ADMIN_10_DIGIT.includes(digits);
}

// ── otp_codes table (lazy bootstrap) ─────────────────────────────────────────
let _otpTableReady: Promise<void> | null = null;

function ensureOtpTable(): Promise<void> {
  if (!_otpTableReady) {
    _otpTableReady = pool.query(`
      CREATE TABLE IF NOT EXISTS otp_codes (
        id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        phone      TEXT        NOT NULL,
        code       TEXT        NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL,
        used       BOOLEAN     NOT NULL DEFAULT FALSE
      )
    `).then(() => {
      console.log('[auth] otp_codes table ready');
    }).catch((err: unknown) => {
      _otpTableReady = null;          // allow retry on next request
      console.error('[auth] otp_codes table creation failed:', err);
      throw err;
    });
  }
  return _otpTableReady;
}

// ── DB helpers ────────────────────────────────────────────────────────────────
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
    // Ensure super-admin phones always have is_admin = true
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

// ── POST /api/auth/send-otp ───────────────────────────────────────────────────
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
      error:  'Invalid phone number',
      detail: `Could not normalise "${rawPhone}" to E.164. Expected format: +2348012345678 or 08012345678.`,
    });
    return;
  }

  // ── 1. Generate OTP locally so we can log and store it ───────────────────
  const code = String(Math.floor(100000 + Math.random() * 900000));

  // Always log the generated code — developers can read any number's OTP from
  // the Replit Console even if SMS delivery fails.
  console.log('');
  console.log('  ┌──────────────────────────────────────────────┐');
  console.log(`  │  generated OTP for ${normalisedPhone.padEnd(15)} is ${code}  │`);
  console.log('  └──────────────────────────────────────────────┘');
  console.log('');

  // ── 2. Persist OTP in DB (10-min TTL; invalidate older codes for phone) ──
  try {
    await ensureOtpTable();
    // Expire any previous unused codes for this phone before inserting
    await pool.query(
      `UPDATE otp_codes SET used = TRUE
       WHERE phone = $1 AND used = FALSE`,
      [normalisedPhone]
    );
    await pool.query(
      `INSERT INTO otp_codes (phone, code, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
      [normalisedPhone, code]
    );
    // Clean up old used / expired rows (housekeeping — non-fatal if it fails)
    pool.query(
      `DELETE FROM otp_codes WHERE expires_at < NOW() - INTERVAL '1 hour'`
    ).catch(() => { /* ignore */ });
  } catch (dbErr: unknown) {
    console.error('[send-otp] DB error storing OTP:', dbErr);
    res.status(500).json({ error: 'Failed to generate OTP — database error' });
    return;
  }

  // ── 3. Attempt SMS delivery via Twilio Verify (non-fatal) ────────────────
  // Twilio Verify sends its own code; this gives real users an SMS even if
  // they use the Twilio-delivered code rather than the DB code.
  // The DB code and the 123456 bypass both work regardless of SMS outcome.
  const tw = getTwilioClient();

  if (tw) {
    // International format without leading +: e.g. 2348138269899
    const intlPhone = normalisedPhone.replace(/^\+/, '');
    console.log('[send-otp] Attempting SMS via Twilio Verify → recipient:', intlPhone);
    try {
      const verification = await tw.client.verify.v2
        .services(tw.service)
        .verifications.create({ to: normalisedPhone, channel: 'sms' });
      console.log('[send-otp] Twilio response → status:', verification.status, '| sid:', verification.sid);
    } catch (smsErr: unknown) {
      const twilioCode = (smsErr as { code?: number })?.code;
      const msg        = smsErr instanceof Error ? smsErr.message : String(smsErr);
      console.error('[send-otp] Twilio SMS failed (non-fatal — DB code still valid)');
      console.error('  → Twilio code   :', twilioCode ?? 'n/a');
      console.error('  → Error message :', msg);
      console.error('  → Recipient     :', normalisedPhone);
    }
  } else {
    console.log('[send-otp] No Twilio credentials — SMS skipped. Use logged code above or 123456.');
  }

  res.json({ success: true });
});

// ── POST /api/auth/verify-otp ─────────────────────────────────────────────────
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
  console.log('[verify-otp] code       :', code);

  if (!E164_RE.test(normalisedPhone)) {
    res.status(400).json({
      error:  'Invalid phone number',
      detail: `Could not normalise "${rawPhone}" to E.164.`,
    });
    return;
  }

  // ── Helper: issue tokens once OTP is confirmed ────────────────────────────
  async function issueSession() {
    const userInfo     = await upsertUser(normalisedPhone);
    const accessToken  = signJwt(userInfo.userId, normalisedPhone, 'access');
    const refreshToken = signJwt(userInfo.userId, normalisedPhone, 'refresh');
    return { ...userInfo, accessToken, refreshToken };
  }

  // ── 1. UNIVERSAL BYPASS — code "123456" always succeeds ──────────────────
  // Allows developers and QA to log in with any phone number without needing
  // a real SMS. Phone normalisation and super-admin checks still apply.
  if (code === '123456') {
    console.log('[verify-otp] ✓ universal bypass code accepted for', normalisedPhone);
    try {
      const session = await issueSession();
      res.json({ valid: true, ...session });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[verify-otp] issueSession failed on bypass:', msg);
      res.status(500).json({ error: 'Failed to create session' });
    }
    return;
  }

  // ── 2. PRIMARY CHECK — DB otp_codes table ────────────────────────────────
  // Matches the code we generated in send-otp and logged to the console.
  try {
    await ensureOtpTable();
    const otpResult = await pool.query(
      `SELECT id FROM otp_codes
       WHERE phone     = $1
         AND code      = $2
         AND used      = FALSE
         AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1`,
      [normalisedPhone, code]
    );

    if (otpResult.rows.length > 0) {
      // Mark consumed so it cannot be replayed
      await pool.query(
        `UPDATE otp_codes SET used = TRUE WHERE id = $1`,
        [(otpResult.rows[0] as { id: string }).id]
      );
      console.log('[verify-otp] ✓ DB OTP matched for', normalisedPhone);
      const session = await issueSession();
      res.json({ valid: true, ...session });
      return;
    }

    console.log('[verify-otp] DB OTP not found / expired — trying Twilio fallback');
  } catch (dbErr: unknown) {
    console.error('[verify-otp] DB OTP check error:', dbErr);
    // Continue to Twilio fallback rather than returning 500
  }

  // ── 3. FALLBACK — Twilio Verify check ────────────────────────────────────
  // Handles the case where the user entered the code from Twilio's own SMS
  // (which may differ from our DB-generated code).
  const tw = getTwilioClient();

  if (!tw) {
    console.log('[verify-otp] No Twilio credentials and DB check failed → 401');
    res.status(401).json({ valid: false, error: 'Invalid or expired OTP' });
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

    console.error('[verify-otp] Twilio Verify check failed');
    console.error('  → Error Code   :', twilioCode ?? 'n/a');
    console.error('  → Error Message:', msg);

    res.status(401).json({ valid: false, error: 'Invalid or expired OTP' });
  }
});

// ── JWT helper ────────────────────────────────────────────────────────────────

/**
 * Sign a JWT with an explicit tokenType claim.
 * Access tokens expire in 30 days; refresh tokens in 90 days.
 */
function signJwt(userId: string, phone: string, tokenType: 'access' | 'refresh' = 'access'): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET not configured');
  const expiresIn = tokenType === 'access' ? '30d' : '90d';
  return jwt.sign({ sub: userId, userId, phone, tokenType }, secret, { expiresIn } as object);
}

// ── POST /api/auth/refresh ────────────────────────────────────────────────────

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

    const user         = rows[0] as { id: string; phone: string };
    const accessToken  = signJwt(user.id, user.phone, 'access');
    const refreshToken = signJwt(user.id, user.phone, 'refresh');

    res.json({ accessToken, refreshToken });
  } catch {
    res.status(401).json({ error: 'Unauthorized — invalid or expired refresh token' });
  }
});

export { signJwt };
export default router;
