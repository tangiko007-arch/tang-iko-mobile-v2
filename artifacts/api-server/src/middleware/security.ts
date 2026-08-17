/**
 * middleware/security.ts
 *
 * Shared security helpers used across all routes:
 *   - isValidUuid()          — UUID v4 regex check
 *   - validateUuidParam()    — Express middleware factory: 400 on bad UUID path param
 *   - Rate limiters (pre-built instances for all sensitive endpoints)
 */

import { type Request, type Response, type NextFunction } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

// ── UUID validation ───────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(s: string | undefined | null): boolean {
  return UUID_RE.test(s ?? '');
}

/**
 * Express middleware factory.
 * Validates one or more URL path parameters as UUID v4.
 * Returns 400 with a safe message if any param is malformed.
 * Does NOT leak PostgreSQL errors by allowing invalid UUIDs to reach the DB.
 *
 * Usage:  router.get('/:id', requireAuth, validateUuidParam('id'), handler)
 */
export function validateUuidParam(...params: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    for (const param of params) {
      const val = (req.params as Record<string, string>)[param];
      if (!isValidUuid(val)) {
        res.status(400).json({ error: `Invalid ${param} — must be a valid UUID` });
        return;
      }
    }
    next();
  };
}

// ── Rate limiters ─────────────────────────────────────────────────────────────
//
// All limiters use the default in-memory store which is fine for the single-
// process Replit deployment.  The Express trust-proxy setting (app.ts) ensures
// req.ip reflects the real client address behind Replit's reverse proxy.

/** General API ceiling — protects all routes from simple abuse. */
export const generalLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,  // 15 min
  max:            500,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { error: 'Too many requests — please try again later' },
  skip:           (req) => req.path === '/api/health',
});

/** OTP send — per IP. Strict to prevent SMS spam. */
export const otpSendIpLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            5,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { error: 'Too many OTP requests from this device — please wait before trying again' },
});

/** OTP send — per phone number (from parsed body). */
export const otpSendPhoneLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            3,
  standardHeaders: true,
  legacyHeaders:  false,
  keyGenerator:   (req: Request) => {
    // phone may not be parsed yet; fall back to IP.
    // ipKeyGenerator normalises IPv6 to a /56 subnet for fair keying.
    const phone = (req.body as { phone?: string })?.phone;
    return phone ? `phone:${phone}` : ipKeyGenerator(req.ip ?? '');
  },
  message:        { error: 'Too many OTP requests for this number — please wait before trying again' },
});

/** OTP verify — per IP + phone combination. Prevents brute force. */
export const otpVerifyLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            10,
  standardHeaders: true,
  legacyHeaders:  false,
  keyGenerator:   (req: Request) => {
    const phone = (req.body as { phone?: string })?.phone;
    return `${ipKeyGenerator(req.ip ?? '')}:${phone ?? ''}`;
  },
  message:        { error: 'Too many verification attempts — please wait before trying again' },
  // Note: skipSuccessfulRequests reduces the effective window on success,
  // but we keep false here to count all attempts (including correct ones)
  // since a successful bypass is also worth rate limiting.
});

/** Refresh token rotation — per IP. */
export const refreshLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            30,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { error: 'Too many token refresh requests — please try again later' },
});

/** Logout — per IP, very lenient. */
export const logoutLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            20,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { error: 'Too many logout requests' },
});

/** Admin endpoints — authenticated, reasonable ceiling. */
export const adminLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            300,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { error: 'Too many admin requests — please slow down' },
});

/** Emergency request creation — per IP, 10/hour. Prevents fake emergency spam. */
export const emergencyCreateLimiter = rateLimit({
  windowMs:       60 * 60 * 1000,  // 1 hour
  max:            10,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { error: 'Too many emergency requests from this device — please contact support' },
});

/** Booking creation — per IP, 20/hour. */
export const bookingCreateLimiter = rateLimit({
  windowMs:       60 * 60 * 1000,
  max:            20,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { error: 'Too many booking requests — please try again later' },
});
