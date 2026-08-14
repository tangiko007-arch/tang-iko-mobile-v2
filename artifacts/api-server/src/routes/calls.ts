/**
 * routes/calls.ts
 *
 * POST /api/calls/token
 * Generates a LiveKit room access token for a participant.
 *
 * Body: { roomName, participantIdentity, participantName }
 *
 * In dev mode (LIVEKIT_API_KEY not set) returns a stub token so the
 * mobile app's mock path can be tested end-to-end.
 */

import { Router, type IRouter } from 'express';
import { AccessToken, type VideoGrant } from 'livekit-server-sdk';
import { z } from 'zod/v4';

const router: IRouter = Router();

const TokenRequestSchema = z.object({
  roomName:            z.string().min(1).max(120),
  participantIdentity: z.string().min(1).max(120),
  participantName:     z.string().min(1).max(120),
});

router.post('/token', async (req, res) => {
  const parsed = TokenRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
    return;
  }

  const { roomName, participantIdentity, participantName } = parsed.data;

  // ── Dev stub (no credentials configured) ──────────────────────────────────
  if (!process.env.LIVEKIT_API_KEY || !process.env.LIVEKIT_API_SECRET) {
    if (process.env.NODE_ENV !== 'production') {
      // Return a clearly-marked stub token in non-production envs.
      res.json({
        token:  'dev_stub_token_no_livekit_credentials',
        wsUrl:  process.env.LIVEKIT_URL ?? 'wss://dev.livekit.example',
        _stub:  true,
      });
      return;
    }
    res.status(503).json({ error: 'LiveKit credentials not configured' });
    return;
  }

  // ── Real token generation ──────────────────────────────────────────────────
  const grant: VideoGrant = {
    room:           roomName,
    roomJoin:       true,
    canPublish:     true,
    canSubscribe:   true,
    canPublishData: true,          // needed for DataChannel / notepad sync
  };

  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: participantIdentity,
      name:     participantName,
      ttl:      '2h',
    }
  );
  token.addGrant(grant);

  const wsUrl = process.env.LIVEKIT_URL;

  // Validate wsUrl: must be set and must use ws: or wss: scheme.
  const wsUrlValid = (() => {
    if (!wsUrl) return false;
    try {
      const { protocol } = new URL(wsUrl);
      return protocol === 'ws:' || protocol === 'wss:';
    } catch {
      return false;
    }
  })();

  if (!wsUrlValid) {
    console.error(
      `[calls/token] LIVEKIT_URL is ${wsUrl ? `invalid or unsupported protocol ("${wsUrl}")` : 'not set'} — cannot return a usable wsUrl to the client`,
    );
    if (process.env.NODE_ENV === 'production') {
      res.status(503).json({ error: 'LiveKit server URL not configured or is invalid' });
      return;
    }
  }

  res.json({
    token:  await token.toJwt(),
    wsUrl:  wsUrlValid ? wsUrl! : 'wss://your-livekit-server.example',
  });
});

export default router;
