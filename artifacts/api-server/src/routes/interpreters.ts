/**
 * routes/interpreters.ts
 *
 * GET /api/interpreters/available
 *   Returns interpreters available for a given date/time window.
 *   Query params: date (YYYY-MM-DD), startTime (HH:MM), duration (minutes)
 *   Public endpoint — no auth required.
 *
 * On first request, this module creates the `interpreters` and `bookings`
 * tables if they don't exist, then seeds four sample Nigerian interpreters.
 */

import { Router, type IRouter } from 'express';
import { pool } from '@workspace/db';
import { randomUUID } from 'crypto';
import { z } from 'zod/v4';

const router: IRouter = Router();

// ─── Seed data ────────────────────────────────────────────────────────────────

const SEED_INTERPRETERS = [
  {
    id: '11111111-1111-1111-1111-000000000001',
    name: 'Emeka I.',
    avatar_url: null,
    rating: 4.9,
    total_reviews: 48,
    languages: JSON.stringify(['Nigerian Sign Language', 'American Sign Language']),
  },
  {
    id: '11111111-1111-1111-1111-000000000002',
    name: 'Blessing A.',
    avatar_url: null,
    rating: 4.8,
    total_reviews: 35,
    languages: JSON.stringify(['Nigerian Sign Language', 'British Sign Language']),
  },
  {
    id: '11111111-1111-1111-1111-000000000003',
    name: 'John E.',
    avatar_url: null,
    rating: 4.7,
    total_reviews: 62,
    languages: JSON.stringify(['Nigerian Sign Language', 'American Sign Language', 'Hausa Sign Language']),
  },
  {
    id: '11111111-1111-1111-1111-000000000004',
    name: 'Anita U.',
    avatar_url: null,
    rating: 5.0,
    total_reviews: 21,
    languages: JSON.stringify(['Nigerian Sign Language', 'Yoruba Sign Language']),
  },
];

// ─── Bootstrap: create tables + seed ─────────────────────────────────────────

let _bootstrapPromise: Promise<void> | null = null;

async function _doBootstrap() {
  // interpreters table (TEXT pk — seeded with fixed UUID strings)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS interpreters (
      id              TEXT PRIMARY KEY,
      name            TEXT NOT NULL,
      avatar_url      TEXT,
      rating          DOUBLE PRECISION NOT NULL DEFAULT 0,
      total_reviews   INTEGER NOT NULL DEFAULT 0,
      languages       TEXT NOT NULL DEFAULT '[]',
      available_slots TEXT NOT NULL DEFAULT '[]',
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // bookings table — user_id is UUID (matches users.id), interpreter_id is TEXT
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookings (
      id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id            UUID NOT NULL REFERENCES users(id),
      interpreter_id     TEXT NOT NULL REFERENCES interpreters(id),
      service_type       TEXT NOT NULL,
      preferred_language TEXT NOT NULL,
      purpose            TEXT NOT NULL,
      booking_date       TEXT NOT NULL,
      start_time         TEXT NOT NULL,
      duration           INTEGER NOT NULL,
      description        TEXT,
      special_requests   TEXT,
      status             TEXT NOT NULL DEFAULT 'pending',
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const { rows } = await pool.query('SELECT COUNT(*)::int AS cnt FROM interpreters');
  if (parseInt(String(rows[0].cnt), 10) === 0) {
    for (const interp of SEED_INTERPRETERS) {
      await pool.query(
        `INSERT INTO interpreters (id, name, avatar_url, rating, total_reviews, languages)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [interp.id, interp.name, interp.avatar_url, interp.rating, interp.total_reviews, interp.languages]
      );
    }
    console.log('[interpreters] Seeded 4 sample interpreters');
  }
}

function ensureTablesAndSeed(): Promise<void> {
  if (!_bootstrapPromise) {
    _bootstrapPromise = _doBootstrap().catch((err) => {
      // Reset so the next request can retry
      _bootstrapPromise = null;
      console.error('[interpreters] bootstrap error:', err);
      throw err;
    });
  }
  return _bootstrapPromise;
}

// ─── Routes ───────────────────────────────────────────────────────────────────

const AvailableQuerySchema = z.object({
  date:      z.string().optional(),
  startTime: z.string().optional(),
  duration:  z.coerce.number().optional(),
});

router.get('/available', async (req, res) => {
  try {
    await ensureTablesAndSeed();

    const parsed = AvailableQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid query params', issues: parsed.error.issues });
      return;
    }

    // Return all active interpreters (for demo; production would filter by slots)
    const { rows } = await pool.query(
      `SELECT id, name, avatar_url, rating, total_reviews, languages
       FROM interpreters
       ORDER BY rating DESC`
    );

    const interpreters = rows.map((r) => ({
      id:           r.id,
      name:         r.name,
      avatarUrl:    r.avatar_url,
      rating:       parseFloat(r.rating),
      totalReviews: r.total_reviews,
      languages:    JSON.parse(r.languages) as string[],
      availableSlots: [],
    }));

    res.json({ interpreters, date: parsed.data.date, startTime: parsed.data.startTime });
  } catch (err) {
    console.error('[interpreters/available] error:', err);
    res.status(500).json({ error: 'Failed to fetch interpreters' });
  }
});

export { ensureTablesAndSeed };
export default router;
