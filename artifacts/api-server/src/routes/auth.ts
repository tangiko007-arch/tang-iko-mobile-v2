/**
 * routes/auth.ts
 *
 * POST /api/auth/send-otp
 *   Sends a one-time password to the given phone number via Twilio Verify.
 *   Body: { phone }   — E.164 format, e.g. "+2348012345678"
 *
 * POST /api/auth/verify-otp
 *   Verifies the OTP entered by the user.
 *   Body: { phone, code }
 *   Returns: { valid: boolean, token?: string }
 *   On success issues a signed JWT for use as a session token.
 */

import { Router, type IRouter } from 'express';
import twilio from 'twilio';
import jwt from 'jsonwebtoken';
import { z } from 'zod/v4';

const router: IRouter = Router();

// ── Zod schemas ────────────────────────────────────────────────────────────
const SendOtpSchema = z.object({
  phone: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Phone must be in E.164 format'),
});

const VerifyOtpSchema = z.object({
  phone: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Phone must be in E.164 format'),
  code:  z.string().length(6, 'OTP must be 6 digits'),
});

// ── Lazy Twilio client (avoids crash when vars not set in dev) ─────────────
function getTwilioClient() {
  const sid     = process.env.TWILIO_ACCOUNT_SID;
  const token   = process.env.TWILIO_AUTH_TOKEN;
  const service = process.env.TWILIO_VERIFY_SERVICE_SID;
  if (!sid || !token || !service) return null;
  return { client: twilio(sid, token), service };
}

// ── POST /api/auth/send-otp ────────────────────────────────────────────────
router.post('/send-otp', async (req, res) => {
  const parsed = SendOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const { phone } = parsed.data;
  const tw = getTwilioClient();

  // Dev stub when Twilio is not configured
  if (!tw) {
    if (process.env.NODE_ENV === 'production') {
      res.status(503).json({ error: 'Twilio credentials not configured' });
      return;
    }
    res.json({ success: true, _stub: true, message: 'Dev mode: use code 123456' });
    return;
  }

  try {
    await tw.client.verify.v2
      .services(tw.service)
      .verifications.create({ to: phone, channel: 'sms' });

    res.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(502).json({ error: 'Failed to send OTP', detail: msg });
  }
});

// ── POST /api/auth/verify-otp ──────────────────────────────────────────────
router.post('/verify-otp', async (req, res) => {
  const parsed = VerifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const { phone, code } = parsed.data;
  const tw = getTwilioClient();

  // Dev stub
  if (!tw) {
    if (process.env.NODE_ENV === 'production') {
      res.status(503).json({ error: 'Twilio credentials not configured' });
      return;
    }
    const valid = code === '123456';
    if (!valid) {
      res.status(401).json({ valid: false, error: 'Invalid OTP' });
      return;
    }
    const token = signJwt(phone);
    res.json({ valid: true, token });
    return;
  }

  try {
    const check = await tw.client.verify.v2
      .services(tw.service)
      .verificationChecks.create({ to: phone, code });

    if (check.status !== 'approved') {
      res.status(401).json({ valid: false, error: 'Invalid or expired OTP' });
      return;
    }

    const token = signJwt(phone);
    res.json({ valid: true, token });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(502).json({ error: 'Failed to verify OTP', detail: msg });
  }
});

// ── Helpers ────────────────────────────────────────────────────────────────
function signJwt(phone: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET not configured');
  return jwt.sign({ sub: phone, phone }, secret, { expiresIn: '30d' });
}

export default router;
