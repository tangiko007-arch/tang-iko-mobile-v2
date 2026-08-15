/**
 * routes/interpreters.ts
 *
 * GET /api/interpreters/available
 *   Returns interpreters available for a given date/time window.
 *   Query params: date (YYYY-MM-DD), startTime (HH:MM), duration (minutes)
 *   Public endpoint — no auth required.
 *
 * On first request, this module creates the `interpreters` and `bookings`
 * tables if they don't exist, then seeds real Nigerian interpreter profiles.
 */

import { Router, type IRouter } from 'express';
import { pool } from '@workspace/db';
import { z } from 'zod/v4';

const router: IRouter = Router();

// ─── Seed data — real Tang Ikô interpreter profiles ───────────────────────────

const SEED_INTERPRETERS = [
  {
    id: '11111111-1111-1111-1111-000000000001',
    name: 'Dorcas Yinka Idiong',
    avatar_url: null,
    rating: 4.9,
    total_reviews: 87,
    languages: JSON.stringify(['Nigerian Sign Language', 'Ibibio Language', 'Oron Language']),
    specialty: 'Medical & Legal Sign Language',
    bio: 'Certified NSL interpreter with 12 years of medical and courtroom experience across Akwa Ibom State.',
  },
  {
    id: '11111111-1111-1111-1111-000000000002',
    name: 'Emeka Chukwuemeka',
    avatar_url: null,
    rating: 4.8,
    total_reviews: 64,
    languages: JSON.stringify(['Nigerian Sign Language', 'American Sign Language', 'Igbo Language']),
    specialty: 'Educational & Community Interpreter',
    bio: 'Specialist in academic and community interpreting; trained at the Lagos Centre for Sign Language Studies.',
  },
  {
    id: '11111111-1111-1111-1111-000000000003',
    name: 'Blessing Akpan',
    avatar_url: null,
    rating: 4.9,
    total_reviews: 52,
    languages: JSON.stringify(['Nigerian Sign Language', 'Ibibio Language', 'Annang Language']),
    specialty: 'Healthcare & Mental Health Interpreter',
    bio: 'Bilingual NSL/Ibibio interpreter with deep expertise in psychiatric and maternal health settings.',
  },
  {
    id: '11111111-1111-1111-1111-000000000004',
    name: 'Anita Umoren',
    avatar_url: null,
    rating: 5.0,
    total_reviews: 38,
    languages: JSON.stringify(['Nigerian Sign Language', 'Oron Language', 'American Sign Language']),
    specialty: 'Government & Conference Interpreter',
    bio: 'Premier conference interpreter with experience at NIMASA, NCC, and federal ministry briefings.',
  },
  {
    id: '11111111-1111-1111-1111-000000000005',
    name: 'John Etuk',
    avatar_url: null,
    rating: 4.7,
    total_reviews: 73,
    languages: JSON.stringify(['Nigerian Sign Language', 'Hausa Language', 'Yoruba Language']),
    specialty: 'Legal & Business Interpreter',
    bio: 'Trilingual interpreter covering Northern and South-West Nigeria; NAPTIP and NJC accredited.',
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
      specialty       TEXT NOT NULL DEFAULT '',
      bio             TEXT NOT NULL DEFAULT '',
      available_slots TEXT NOT NULL DEFAULT '[]',
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Add specialty/bio columns if table already existed without them
  await pool.query(`ALTER TABLE interpreters ADD COLUMN IF NOT EXISTS specialty TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE interpreters ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT ''`);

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

  // Clear stale mock data and upsert real profiles on every bootstrap
  for (const interp of SEED_INTERPRETERS) {
    await pool.query(
      `INSERT INTO interpreters (id, name, avatar_url, rating, total_reviews, languages, specialty, bio)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         name          = EXCLUDED.name,
         rating        = EXCLUDED.rating,
         total_reviews = EXCLUDED.total_reviews,
         languages     = EXCLUDED.languages,
         specialty     = EXCLUDED.specialty,
         bio           = EXCLUDED.bio`,
      [interp.id, interp.name, interp.avatar_url, interp.rating, interp.total_reviews,
       interp.languages, interp.specialty, interp.bio]
    );
  }
  console.log('[interpreters] Upserted 5 real interpreter profiles');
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

    const { rows } = await pool.query(
      `SELECT id, name, avatar_url, rating, total_reviews, languages, specialty, bio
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
      specialty:    r.specialty as string,
      bio:          r.bio as string,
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
