/**
 * routes/auth.ts
 *
 * POST /api/auth/send-otp
 *   Sends a one-time password via Twilio Verify.
 *   Body: { phone }
 *   Accepts E.164 (+2348012345678), local Nigerian (08012345678 / 8012345678),
 *   or any other E.164 format. Local NG numbers are auto-normalised to +234.
 *
 * POST /api/auth/verify-otp
 *   Verifies the OTP entered by the user.
 *   Body: { phone, code }
 *   Returns: { valid: boolean, token?: string }
 *   On success issues a signed JWT (30-day TTL).
 */

import { Router, type IRouter } from 'express';
import twilio from 'twilio';
import jwt from 'jsonwebtoken';
import { z } from 'zod/v4';

const router: IRouter = Router();

// ── E.164 normaliser ──────────────────────────────────────────────────────
/**
 * Attempts to coerce common Nigerian shorthand into full E.164.
 * Rules (applied in order):
 *   "080..."  → "+234 80..."   (strip leading 0, prepend +234)
 *   "80..."   → "+234 80..."   (prepend +234)
 *   "+234..." → unchanged
 *   anything else → unchanged (let Twilio or Zod reject it)
 */
function normalisePhone(raw: string): string {
  // Strip everything that isn't a digit or leading +
  const stripped = raw.trim().replace(/[^\d+]/g, '');

  // Already E.164 — pass through unchanged
  if (stripped.startsWith('+')) return stripped;

  // Country code without +  (e.g. 2348012345678 → +2348012345678)
  if (stripped.startsWith('234')) return '+' + stripped;

  // Nigerian local format: leading 0 (e.g. 08012345678 → +2348012345678)
  if (stripped.startsWith('0')) return '+234' + stripped.slice(1);

  // Bare subscriber number (e.g. 8012345678 → +2348012345678)
  return '+234' + stripped;
}

// ── Zod schemas ────────────────────────────────────────────────────────────
// Accept any non-empty string; normalisation runs before validation.
const RawPhoneSchema = z.object({
  phone: z.string().min(1, 'Phone is required'),
});

const VerifyOtpSchema = z.object({
  phone: z.string().min(1, 'Phone is required'),
  code:  z.string().length(6, 'OTP must be 6 digits'),
});

// Final E.164 format check (applied after normalisation)
const E164_RE = /^\+[1-9]\d{6,14}$/;

// ── Lazy Twilio client ─────────────────────────────────────────────────────
function getTwilioClient() {
  const sid     = process.env.TWILIO_ACCOUNT_SID;
  const token   = process.env.TWILIO_AUTH_TOKEN;
  const service = process.env.TWILIO_VERIFY_SERVICE_SID;
  if (!sid || !token || !service) return null;
  return { client: twilio(sid, token), service };
}

// ── POST /api/auth/send-otp ────────────────────────────────────────────────
router.post('/send-otp', async (req, res) => {
  const parsed = RawPhoneSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const rawPhone       = parsed.data.phone;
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

  // Dev stub when Twilio is not configured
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
    // Twilio SDK errors carry .code (numeric) and .message
    const twilioCode = (err as { code?: number })?.code;
    const msg        = err instanceof Error ? err.message : String(err);

    console.error('[send-otp] Twilio ERROR');
    console.error('  → Error Code   :', twilioCode ?? 'n/a');
    console.error('  → Error Message:', msg);
    console.error('  → Phone sent   :', normalisedPhone);
    console.error('  → Common causes: geo-permissions blocked, unverified trial number, invalid Verify Service SID');

    // DEV FALLBACK — keeps testing unblocked when Twilio is configured but
    // returns an error (geo-permissions, trial account limits, etc.).
    // Never printed in production.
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
  console.log('[verify-otp] code       :', code);

  if (!E164_RE.test(normalisedPhone)) {
    console.warn('[verify-otp] REJECTED — not valid E.164 after normalisation:', normalisedPhone);
    res.status(400).json({
      error:  'Invalid phone number',
      detail: `Could not normalise "${rawPhone}" to E.164.`,
    });
    return;
  }

  const tw = getTwilioClient();

  // Dev stub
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
    const token = signJwt(normalisedPhone);
    res.json({ valid: true, token });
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

    const token = signJwt(normalisedPhone);
    res.json({ valid: true, token });
  } catch (err: unknown) {
    const twilioCode = (err as { code?: number })?.code;
    const msg        = err instanceof Error ? err.message : String(err);

    console.error('[verify-otp] Twilio ERROR');
    console.error('  → Error Code   :', twilioCode ?? 'n/a');
    console.error('  → Error Message:', msg);
    console.error('  → Phone sent   :', normalisedPhone);

    // DEV FALLBACK — if Twilio is unreachable or rejecting, still allow
    // verification with the hardcoded dev code so testing is never blocked.
    if (process.env.NODE_ENV !== 'production') {
      console.log('');
      console.log('  ┌──────────────────────────────────────────────┐');
      console.log('  │  DEV FALLBACK — Twilio verify failed         │');
      console.log('  │  Accepting dev code  123456  as valid        │');
      console.log('  └──────────────────────────────────────────────┘');
      console.log('');
      if (code === '123456') {
        const token = signJwt(normalisedPhone);
        res.json({ valid: true, token });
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
function signJwt(phone: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET not configured');
  return jwt.sign({ sub: phone, phone }, secret, { expiresIn: '30d' });
}

export default router;
