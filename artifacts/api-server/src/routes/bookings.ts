/**
 * routes/bookings.ts
 *
 * POST /api/bookings/create      — Create a scheduled booking (auth required)
 * GET  /api/bookings/my-bookings — Fetch current user's bookings (auth required)
 */

import { Router, type IRouter } from 'express';
import { pool } from '@workspace/db';
import { randomUUID } from 'crypto';
import { z } from 'zod/v4';
import { requireAuth } from '../middleware/requireAuth.js';
import { ensureTablesAndSeed } from './interpreters.js';

const router: IRouter = Router();

// ─── Validation ───────────────────────────────────────────────────────────────

const CreateBookingSchema = z.object({
  interpreterId:     z.string().min(1),
  serviceType:       z.string().min(1),
  preferredLanguage: z.string().min(1),
  purpose:           z.string().min(1),
  bookingDate:       z.string().min(1),   // YYYY-MM-DD
  startTime:         z.string().min(1),   // HH:MM
  duration:          z.number().int().positive(),
  description:       z.string().optional(),
  specialRequests:   z.string().optional(),
});

// ─── POST /api/bookings/create ────────────────────────────────────────────────

router.post('/create', requireAuth, async (req, res) => {
  const parsed = CreateBookingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid booking data', issues: parsed.error.issues });
    return;
  }

  const {
    interpreterId, serviceType, preferredLanguage, purpose,
    bookingDate, startTime, duration, description, specialRequests,
  } = parsed.data;
  const { userId } = req.user!;

  try {
    await ensureTablesAndSeed();

    // Verify interpreter exists
    const interpResult = await pool.query(
      'SELECT id, name FROM interpreters WHERE id = $1',
      [interpreterId]
    );
    if (interpResult.rows.length === 0) {
      res.status(404).json({ error: 'Interpreter not found' });
      return;
    }

    const interpreter = interpResult.rows[0];
    const bookingId = randomUUID();

    await pool.query(
      `INSERT INTO bookings
         (id, user_id, interpreter_id, service_type, preferred_language, purpose,
          booking_date, start_time, duration, description, special_requests, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending')`,
      [
        bookingId, userId, interpreterId, serviceType, preferredLanguage, purpose,
        bookingDate, startTime, duration,
        description ?? null, specialRequests ?? null,
      ]
    );

    console.log(
      `[bookings] CREATED — id:${bookingId} user:${userId} interpreter:${interpreter.name} ` +
      `date:${bookingDate} ${startTime} (${duration}min)`
    );

    res.status(201).json({
      success: true,
      bookingId,
      status: 'pending',
      interpreterName: interpreter.name,
      bookingDate,
      startTime,
      duration,
      serviceType,
      preferredLanguage,
      purpose,
    });
  } catch (err) {
    console.error('[bookings/create] DB error:', err);
    res.status(500).json({ error: 'Failed to create booking' });
  }
});

// ─── GET /api/bookings/my-bookings ───────────────────────────────────────────

router.get('/my-bookings', requireAuth, async (req, res) => {
  const { userId } = req.user!;

  try {
    await ensureTablesAndSeed();

    const { rows } = await pool.query(
      `SELECT
         b.id, b.service_type, b.preferred_language, b.purpose,
         b.booking_date, b.start_time, b.duration, b.status, b.created_at,
         i.id AS interpreter_id, i.name AS interpreter_name,
         i.rating AS interpreter_rating, i.avatar_url
       FROM bookings b
       JOIN interpreters i ON i.id = b.interpreter_id
       WHERE b.user_id = $1
         AND b.status NOT IN ('cancelled','completed')
       ORDER BY b.booking_date ASC, b.start_time ASC`,
      [userId]
    );

    const bookings = rows.map((r) => ({
      id:                r.id,
      serviceType:       r.service_type,
      preferredLanguage: r.preferred_language,
      purpose:           r.purpose,
      bookingDate:       r.booking_date,
      startTime:         r.start_time,
      duration:          r.duration,
      status:            r.status,
      createdAt:         r.created_at,
      interpreter: {
        id:        r.interpreter_id,
        name:      r.interpreter_name,
        rating:    parseFloat(r.interpreter_rating),
        avatarUrl: r.avatar_url,
      },
    }));

    res.json({ bookings });
  } catch (err) {
    console.error('[bookings/my-bookings] DB error:', err);
    res.status(500).json({ error: 'Failed to fetch bookings' });
  }
});

export default router;
