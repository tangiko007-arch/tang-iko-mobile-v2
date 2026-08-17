/**
 * routes/auth.ts  (FIX-022 Security Hardening)
 *
 * POST /api/auth/send-otp
 *   Generates a 6-digit OTP, stores it in `otp_codes` (10-min TTL),
 *   and optionally delivers it via Twilio Verify SMS.
 *   OTP values are NEVER logged in production.
 *   Body: { phone }
 *
 * POST /api/auth/verify-otp
 *   Verifies the OTP. Universal bypass code "123456" is blocked in production.
 *   Creates a server-tracked refresh_sessions row on success.
 *   Body: { phone, code }
 *   Returns: { valid, accessToken, refreshToken, userId, isNewUser, isOnboarded }
 *
 * POST /api/auth/refresh
 *   Refresh-token rotation:
 *     valid token → verify server-side session active → revoke old session
 *     → create new session → issue new access + refresh tokens.
 *   Reuse of a revoked token revokes ALL sessions for the user (suspicious).
 *
 * POST /api/auth/logout
 *   Revokes the caller's refresh session so the old refresh token cannot
 *   issue new access tokens.  Device token removal is handled separately
 *   by DELETE /api/devices/token.
 */

import { Router, type IRouter } from 'express';
import twilio from 'twilio';
import jwt from 'jsonwebtoken';
import { createHash } from 'crypto';
import { z } from 'zod/v4';
import { pool } from '@workspace/db';
import { randomUUID } from 'crypto';
import {
  otpSendIpLimiter,
  otpSendPhoneLimiter,
  otpVerifyLimiter,
  refreshLimiter,
  logoutLimiter,
} from '../middleware/security.js';

const router: IRouter = Router();

const isProduction = process.env.NODE_ENV === 'production';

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
      _otpTableReady = null;
      console.error('[auth] otp_codes table creation failed');
      throw err;
    });
  }
  return _otpTableReady;
}

// ── refresh_sessions table (lazy bootstrap) ───────────────────────────────────
//
// Stores a server-side record for every refresh token issued.
// `token_hash` is SHA-256(rawRefreshToken) — we never store the raw token.
// `jti` is the session UUID embedded in the JWT `jti` claim; used for fast
// lookup without hashing on every request.
//
// Reuse detection: if a revoked session's jti appears again → revoke all
// sessions for that user (theft signal) and return 401.

let _sessionTableReady: Promise<void> | null = null;

function ensureSessionTable(): Promise<void> {
  if (!_sessionTableReady) {
    _sessionTableReady = pool.query(`
      CREATE TABLE IF NOT EXISTS refresh_sessions (
        id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash  TEXT        NOT NULL UNIQUE,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at  TIMESTAMPTZ NOT NULL,
        revoked     BOOLEAN     NOT NULL DEFAULT false,
        revoked_at  TIMESTAMPTZ
      )
    `).then(async () => {
      await pool.query(
        `CREATE INDEX IF NOT EXISTS idx_refresh_sessions_user
         ON refresh_sessions(user_id)`
      );
      console.log('[auth] refresh_sessions table ready');
    }).catch((err: unknown) => {
      _sessionTableReady = null;
      console.error('[auth] refresh_sessions table creation failed');
      throw err;
    });
  }
  return _sessionTableReady;
}

/** SHA-256 of the raw token — stored in place of the token itself. */
function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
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
    return {
      userId:         row.id,
      isNewUser:      false,
      isOnboarded:    row.is_onboarded,
      role:           row.role,
      approvalStatus: row.approval_status,
      fullName:       row.full_name,
      lga:            row.lga,
      isAdmin:        row.is_admin === true,
      avatarUrl:      row.avatar_url ?? null,
    };
  }

  const id = randomUUID();
  await pool.query(
    `INSERT INTO users (id, phone, role, is_onboarded, is_admin)
     VALUES ($1, $2, 'deaf_user', false, false)`,
    [id, phone]
  );
  return {
    userId:         id,
    isNewUser:      true,
    isOnboarded:    false,
    role:           'deaf_user',
    approvalStatus: null,
    fullName:       null,
    lga:            null,
    isAdmin:        false,
    avatarUrl:      null,
  };
}

// ── JWT helpers ───────────────────────────────────────────────────────────────

/**
 * Sign a JWT.
 * Access tokens expire in 30 days; refresh tokens in 90 days.
 * Refresh tokens carry a `jti` claim (session UUID) for server-side tracking.
 */
function signJwt(
  userId: string,
  phone: string,
  tokenType: 'access' | 'refresh' = 'access',
  jti?: string
): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET not configured');
  const expiresIn = tokenType === 'access' ? '30d' : '90d';
  const payload: Record<string, unknown> = { sub: userId, userId, phone, tokenType };
  if (jti) payload['jti'] = jti;
  return jwt.sign(payload, secret, { expiresIn } as object);
}

/**
 * Issue a full session: access token + refresh token + server-side refresh_sessions row.
 * Called on successful OTP verification and after a rotation.
 */
async function issueSession(userId: string, phone: string): Promise<{
  accessToken:  string;
  refreshToken: string;
}> {
  await ensureSessionTable();

  const sessionId   = randomUUID();
  const refreshToken = signJwt(userId, phone, 'refresh', sessionId);
  const tokenHash   = hashToken(refreshToken);

  // 90-day expiry matching the JWT
  await pool.query(
    `INSERT INTO refresh_sessions (id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, NOW() + INTERVAL '90 days')`,
    [sessionId, userId, tokenHash]
  );

  // Clean up old expired/revoked sessions for this user (non-fatal housekeeping)
  pool.query(
    `DELETE FROM refresh_sessions
     WHERE user_id = $1 AND (revoked = true OR expires_at < NOW())`,
    [userId]
  ).catch(() => { /* ignore */ });

  const accessToken = signJwt(userId, phone, 'access');
  return { accessToken, refreshToken };
}

// ── POST /api/auth/send-otp ───────────────────────────────────────────────────

router.post('/send-otp', otpSendIpLimiter, otpSendPhoneLimiter, async (req, res) => {
  const parsed = RawPhoneSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const rawPhone        = parsed.data.phone;
  const normalisedPhone = normalisePhone(rawPhone);

  // Log the normalised number only — never log the OTP value itself.
  console.log('[send-otp] normalised:', normalisedPhone);

  if (!E164_RE.test(normalisedPhone)) {
    console.warn('[send-otp] REJECTED — invalid E.164 after normalisation');
    res.status(400).json({
      error:  'Invalid phone number',
      detail: `Could not normalise to E.164. Expected format: +2348012345678 or 08012345678.`,
    });
    return;
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));

  // In development, print the OTP to console so developers can log in without SMS.
  // In production, the OTP is NEVER logged.
  if (!isProduction) {
    console.log('');
    console.log('  ┌──────────────────────────────────────────────┐');
    console.log(`  │  [DEV] OTP for ${normalisedPhone.padEnd(15)} is ${code}  │`);
    console.log('  └──────────────────────────────────────────────┘');
    console.log('');
  }

  try {
    await ensureOtpTable();
    await pool.query(
      `UPDATE otp_codes SET used = TRUE WHERE phone = $1 AND used = FALSE`,
      [normalisedPhone]
    );
    await pool.query(
      `INSERT INTO otp_codes (phone, code, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
      [normalisedPhone, code]
    );
    pool.query(
      `DELETE FROM otp_codes WHERE expires_at < NOW() - INTERVAL '1 hour'`
    ).catch(() => { /* ignore */ });
  } catch (dbErr: unknown) {
    console.error('[send-otp] DB error storing OTP');
    res.status(500).json({ error: 'Failed to generate OTP — please try again' });
    return;
  }

  // Twilio Verify SMS (non-fatal)
  const tw = getTwilioClient();
  if (tw) {
    try {
      const verification = await tw.client.verify.v2
        .services(tw.service)
        .verifications.create({ to: normalisedPhone, channel: 'sms' });
      console.log('[send-otp] Twilio Verify → status:', verification.status);
    } catch (smsErr: unknown) {
      // Log the error category but NOT the Twilio credentials or raw error object
      console.error('[send-otp] Twilio SMS failed (non-fatal — DB code still valid)');
    }
  } else {
    if (!isProduction) {
      console.log('[send-otp] No Twilio credentials — use the logged code above or 123456.');
    }
  }

  res.json({ success: true });
});

// ── POST /api/auth/verify-otp ─────────────────────────────────────────────────

router.post('/verify-otp', otpVerifyLimiter, async (req, res) => {
  const parsed = VerifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const rawPhone        = parsed.data.phone;
  const normalisedPhone = normalisePhone(rawPhone);
  const { code }        = parsed.data;

  // Log the phone (needed for debugging) but NEVER the entered code.
  console.log('[verify-otp] normalised:', normalisedPhone);

  if (!E164_RE.test(normalisedPhone)) {
    res.status(400).json({
      error: 'Invalid phone number',
      detail: `Could not normalise to E.164.`,
    });
    return;
  }

  // Helper: issue tokens once OTP is confirmed
  async function completeAuth() {
    const userInfo = await upsertUser(normalisedPhone);
    const tokens   = await issueSession(userInfo.userId, normalisedPhone);
    return { ...userInfo, ...tokens };
  }

  // ── 1. UNIVERSAL BYPASS — code "123456" ──────────────────────────────────
  // Only available in non-production environments.
  // In production this branch is unreachable — any 123456 attempt falls
  // through to the DB check (will fail) or Twilio fallback.
  if (code === '123456') {
    if (isProduction) {
      // Fall through to real checks — do NOT short-circuit in production.
      // We intentionally do NOT reveal that the bypass code was blocked.
      console.log('[verify-otp] bypass code attempted in production — continuing to real checks');
    } else {
      console.log('[verify-otp] [DEV] universal bypass code accepted for', normalisedPhone);
      try {
        const session = await completeAuth();
        res.json({ valid: true, ...session });
      } catch (err: unknown) {
        console.error('[verify-otp] completeAuth failed on bypass');
        res.status(500).json({ error: 'Failed to create session' });
      }
      return;
    }
  }

  // ── 2. PRIMARY CHECK — DB otp_codes table ────────────────────────────────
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
      await pool.query(
        `UPDATE otp_codes SET used = TRUE WHERE id = $1`,
        [(otpResult.rows[0] as { id: string }).id]
      );
      console.log('[verify-otp] DB OTP matched for', normalisedPhone);
      const session = await completeAuth();
      res.json({ valid: true, ...session });
      return;
    }

    console.log('[verify-otp] DB OTP not found / expired — trying Twilio fallback');
  } catch (dbErr: unknown) {
    console.error('[verify-otp] DB OTP check error');
    // Continue to Twilio fallback
  }

  // ── 3. FALLBACK — Twilio Verify check ────────────────────────────────────
  const tw = getTwilioClient();

  if (!tw) {
    console.log('[verify-otp] No Twilio credentials and DB check failed → 401');
    res.status(401).json({ valid: false, error: 'Invalid or expired OTP' });
    return;
  }

  try {
    const check = await tw.client.verify.v2
      .services(tw.service)
      .verificationChecks.create({ to: normalisedPhone, code });

    console.log('[verify-otp] Twilio response → status:', check.status);

    if (check.status !== 'approved') {
      res.status(401).json({ valid: false, error: 'Invalid or expired OTP' });
      return;
    }

    const session = await completeAuth();
    res.json({ valid: true, ...session });
  } catch (_err: unknown) {
    // Log category only — not the raw Twilio error (may contain credential hints)
    console.error('[verify-otp] Twilio Verify check failed');
    res.status(401).json({ valid: false, error: 'Invalid or expired OTP' });
  }
});

// ── POST /api/auth/refresh ────────────────────────────────────────────────────
//
// Refresh-token rotation with reuse detection.
//
// Flow:
//   1. Validate JWT (signature + expiry).
//   2. Extract jti (session ID) from payload.
//   3. Look up session in refresh_sessions by token_hash.
//   4. If revoked → reuse detected → revoke ALL sessions for this user → 401.
//   5. If session not found / expired → 401.
//   6. Atomically mark old session revoked + insert new session.
//   7. Issue new access + refresh token pair.

const RefreshSchema = z.object({ refreshToken: z.string().min(1) });

router.post('/refresh', refreshLimiter, async (req, res) => {
  const parsed = RefreshSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'refreshToken is required' });
    return;
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'Server misconfigured' });
    return;
  }

  const rawRefreshToken = parsed.data.refreshToken;

  let payload: { userId: string; phone: string; tokenType?: string; jti?: string };
  try {
    payload = jwt.verify(rawRefreshToken, secret) as typeof payload;
  } catch {
    res.status(401).json({ error: 'Unauthorized — invalid or expired refresh token' });
    return;
  }

  if (payload.tokenType !== 'refresh') {
    res.status(401).json({ error: 'Unauthorized — invalid token type' });
    return;
  }

  // Ensure session table exists
  try {
    await ensureSessionTable();
  } catch {
    res.status(500).json({ error: 'Server error — please try again' });
    return;
  }

  const tokenHash = hashToken(rawRefreshToken);

  // Look up by hash
  const { rows: sessionRows } = await pool.query(
    `SELECT id, user_id, revoked, expires_at FROM refresh_sessions WHERE token_hash = $1`,
    [tokenHash]
  );

  if (sessionRows.length === 0) {
    // Token not found — either it was never issued or was purged.
    // This could also be a replay of a very old token whose session was cleaned up.
    res.status(401).json({ error: 'Unauthorized — session not found' });
    return;
  }

  const session = sessionRows[0] as {
    id: string;
    user_id: string;
    revoked: boolean;
    expires_at: Date;
  };

  if (session.revoked) {
    // ── REUSE DETECTION ──────────────────────────────────────────────────────
    // An already-revoked token was presented. This means either:
    //   a) A legitimate client is replaying an old token (bug), or
    //   b) An attacker stole the old token and is trying to use it.
    // In either case, revoke ALL sessions for this user to force re-authentication.
    console.warn(
      `[auth/refresh] REUSE DETECTED — revoking all sessions for user ${session.user_id}`
    );
    await pool.query(
      `UPDATE refresh_sessions
       SET revoked = true, revoked_at = NOW()
       WHERE user_id = $1 AND revoked = false`,
      [session.user_id]
    );
    res.status(401).json({ error: 'Unauthorized — session has been revoked' });
    return;
  }

  if (new Date(session.expires_at) < new Date()) {
    res.status(401).json({ error: 'Unauthorized — session expired' });
    return;
  }

  // Confirm the user still exists in the DB
  const { rows: userRows } = await pool.query(
    'SELECT id, phone FROM users WHERE id = $1',
    [payload.userId]
  );
  if (!userRows.length) {
    res.status(401).json({ error: 'Unauthorized — user not found' });
    return;
  }

  const user = userRows[0] as { id: string; phone: string };

  // ── Atomic rotation ───────────────────────────────────────────────────────
  // Revoke old session and create new one in a transaction so there is never
  // a window where neither session is valid.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `UPDATE refresh_sessions SET revoked = true, revoked_at = NOW() WHERE id = $1`,
      [session.id]
    );

    const newSessionId     = randomUUID();
    const newRefreshToken  = signJwt(user.id, user.phone, 'refresh', newSessionId);
    const newTokenHash     = hashToken(newRefreshToken);
    const accessToken      = signJwt(user.id, user.phone, 'access');

    await client.query(
      `INSERT INTO refresh_sessions (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '90 days')`,
      [newSessionId, user.id, newTokenHash]
    );

    await client.query('COMMIT');
    res.json({ accessToken, refreshToken: newRefreshToken });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[auth/refresh] rotation transaction failed');
    res.status(500).json({ error: 'Failed to rotate session — please try again' });
  } finally {
    client.release();
  }
});

// ── POST /api/auth/logout ─────────────────────────────────────────────────────
//
// Revokes the server-side refresh session so the old refresh token cannot
// issue new access tokens.  Accepts the refresh token from the request body.
// Returns 200 even if the token is already revoked or invalid (idempotent).
//
// Note: access tokens cannot be revoked (short-lived JWTs).  The 30-day
// expiry is intentionally long for mobile UX; FIX-023 can reduce it once
// the app has a reliable token-refresh background task.

const LogoutSchema = z.object({ refreshToken: z.string().min(1) });

router.post('/logout', logoutLimiter, async (req, res) => {
  const parsed = LogoutSchema.safeParse(req.body);
  if (!parsed.success) {
    // Idempotent — still return 200 even if no token provided
    res.json({ ok: true });
    return;
  }

  const rawToken = parsed.data.refreshToken;
  const secret   = process.env.JWT_SECRET;

  if (!secret) {
    res.json({ ok: true }); // don't expose server misconfiguration
    return;
  }

  try {
    // Verify signature so we don't allow arbitrary hash-revocation
    jwt.verify(rawToken, secret);
  } catch {
    // Expired or invalid — nothing to revoke
    res.json({ ok: true });
    return;
  }

  const tokenHash = hashToken(rawToken);

  try {
    await ensureSessionTable();
    await pool.query(
      `UPDATE refresh_sessions
       SET revoked = true, revoked_at = NOW()
       WHERE token_hash = $1 AND revoked = false`,
      [tokenHash]
    );
    console.log('[auth/logout] session revoked for token hash (truncated):', tokenHash.slice(0, 8));
  } catch {
    // Non-fatal — client clears local storage regardless
    console.error('[auth/logout] DB revocation failed (non-fatal)');
  }

  res.json({ ok: true });
});

export { signJwt };
export default router;
