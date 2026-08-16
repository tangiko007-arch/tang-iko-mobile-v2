/**
 * requireAuth middleware
 *
 * Extracts and verifies the Bearer JWT from the Authorization header.
 * Attaches { userId, phone } to req.user on success.
 * Returns 401 if missing or invalid.
 */

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

export interface AuthPayload {
  userId: string;
  phone: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized — missing Bearer token' });
    return;
  }
  const token = auth.slice(7);
  try {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET not configured');
    const payload = jwt.verify(token, secret) as AuthPayload & { tokenType?: string };
    // Explicitly reject refresh tokens — they must only be used at /api/auth/refresh.
    // Legacy tokens without a tokenType claim are still accepted for backward compatibility.
    if (payload.tokenType === 'refresh') {
      res.status(401).json({ error: 'Unauthorized — refresh token cannot be used for API access' });
      return;
    }
    req.user = { userId: payload.userId, phone: payload.phone };
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized — invalid or expired token' });
  }
}
