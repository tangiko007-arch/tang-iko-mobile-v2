/**
 * routes/interpreters.ts
 *
 * GET /api/interpreters/available
 *   Returns real approved Tang Ikô interpreter users who are free for the
 *   requested date/time/duration window.
 *   Query params: date (YYYY-MM-DD), startTime (HH:MM), duration (minutes, 1-480)
 *   Auth required (booking is for signed-in users).
 *
 * ensureTablesAndSeed() — exported for bookings.ts; creates the `interpreters`
 *   shadow table (used only for FK compliance) and the `bookings` table, and
 *   upserts seed profiles.  Seed rows NEVER drive production availability results;
 *   the GET /available query reads from `users` instead.
 */

import { Router, type IRouter } from 'express';
import { pool } from '@workspace/db';
import { z } from 'zod/v4';
import { requireAuth } from '../middleware/requireAuth.js';

const router: IRouter = Router();

// ─── Seed data — kept only for backward compat / dev reference ────────────────
// These rows satisfy the interpreters.id FK for any legacy bookings that may
// exist in the database.  They do NOT appear in production availability results
// because GET /available queries the `users` table exclusively.

const SEED_INTERPRETERS = [
  {
    id: '11111111-1111-1111-1111-000000000001',
    name: 'Dorcas Yinka Idiong',
    avatar_url: null as null,
    rating: 4.9,
    total_reviews: 87,
    languages: JSON.stringify(['Nigerian Sign Language', 'Ibibio Language', 'Oron Language']),
    specialty: 'Medical & Legal Sign Language',
    bio: 'Certified NSL interpreter with 12 years of medical and courtroom experience across Akwa Ibom State.',
  },
  {
    id: '11111111-1111-1111-1111-000000000002',
    name: 'Emeka Chukwuemeka',
    avatar_url: null as null,
    rating: 4.8,
    total_reviews: 64,
    languages: JSON.stringify(['Nigerian Sign Language', 'American Sign Language', 'Igbo Language']),
    specialty: 'Educational & Community Interpreter',
    bio: 'Specialist in academic and community interpreting; trained at the Lagos Centre for Sign Language Studies.',
  },
  {
    id: '11111111-1111-1111-1111-000000000003',
    name: 'Blessing Akpan',
    avatar_url: null as null,
    rating: 4.9,
    total_reviews: 52,
    languages: JSON.stringify(['Nigerian Sign Language', 'Ibibio Language', 'Annang Language']),
    specialty: 'Healthcare & Mental Health Interpreter',
    bio: 'Bilingual NSL/Ibibio interpreter with deep expertise in psychiatric and maternal health settings.',
  },
  {
    id: '11111111-1111-1111-1111-000000000004',
    name: 'Anita Umoren',
    avatar_url: null as null,
    rating: 5.0,
    total_reviews: 38,
    languages: JSON.stringify(['Nigerian Sign Language', 'Oron Language', 'American Sign Language']),
    specialty: 'Government & Conference Interpreter',
    bio: 'Premier conference interpreter with experience at NIMASA, NCC, and federal ministry briefings.',
  },
  {
    id: '11111111-1111-1111-1111-000000000005',
    name: 'John Etuk',
    avatar_url: null as null,
    rating: 4.7,
    total_reviews: 73,
    languages: JSON.stringify(['Nigerian Sign Language', 'Hausa Language', 'Yoruba Language']),
    specialty: 'Legal & Business Interpreter',
    bio: 'Trilingual interpreter covering Northern and South-West Nigeria; NAPTIP and NJC accredited.',
  },
];

// ─── Bootstrap: create tables ─────────────────────────────────────────────────

let _bootstrapPromise: Promise<void> | null = null;

async function _doBootstrap() {
  // interpreters shadow table — TEXT pk to satisfy FK from legacy bookings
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
  await pool.query(`ALTER TABLE interpreters ADD COLUMN IF NOT EXISTS specialty TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE interpreters ADD COLUMN IF NOT EXISTS bio      TEXT NOT NULL DEFAULT ''`);

  // bookings table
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

  // Add TIMESTAMPTZ columns for real overlap detection (additive — safe to run repeatedly)
  await pool.query(`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS scheduled_start TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS scheduled_end   TIMESTAMPTZ`);

  // Upsert seed rows (FK scaffolding only — never returned by GET /available)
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
  console.log('[interpreters] Bootstrap complete — tables ready, seed rows upserted');
}

export function ensureTablesAndSeed(): Promise<void> {
  if (!_bootstrapPromise) {
    _bootstrapPromise = _doBootstrap().catch((err) => {
      _bootstrapPromise = null;
      console.error('[interpreters] bootstrap error:', err);
      throw err;
    });
  }
  return _bootstrapPromise;
}

// ─── Query schema ─────────────────────────────────────────────────────────────

const AvailableQuerySchema = z.object({
  date:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'startTime must be HH:MM'),
  duration:  z.coerce.number().int().min(1).max(480),
  language:  z.string().optional(),
  serviceType: z.string().optional(),
});

// ─── GET /api/interpreters/available ─────────────────────────────────────────

router.get('/available', requireAuth, async (req, res) => {
  try {
    await ensureTablesAndSeed();

    const parsed = AvailableQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid query params', issues: parsed.error.issues });
      return;
    }

    const { date, startTime, duration, language } = parsed.data;

    // Build TIMESTAMPTZ interval (Nigeria = UTC+1, no DST)
    // e.g. "2024-08-20 10:00:00+01:00"
    const requestedStart = `${date} ${startTime}:00+01:00`;
    const requestedEnd   = `${date} ${startTime}:00+01:00`; // computed via SQL below

    // Validate: must be in the future
    const nowCheck = await pool.query(
      `SELECT ($1::timestamptz) <= NOW() AS is_past`,
      [requestedStart]
    );
    if (nowCheck.rows[0]?.is_past) {
      res.status(400).json({ error: 'Requested time is in the past' });
      return;
    }

    // Active statuses that block an interpreter's availability
    const BLOCKING_STATUSES = ['pending', 'confirmed', 'accepted'];

    // Language filter — applied only when the users table has a languages field.
    // Currently users don't store a structured languages column, so we skip the
    // filter rather than return false positives.  This is documented in the report.
    const languageFilter = '';  // intentionally empty — see PART 8 report note

    const { rows } = await pool.query(
      `
      SELECT
        u.id,
        u.full_name          AS name,
        u.avatar_url,
        u.lga,
        u.state,
        -- Rating from shadow table if a real entry exists, else 0
        COALESCE(i.rating, 0)          AS rating,
        COALESCE(i.total_reviews, 0)   AS total_reviews,
        COALESCE(i.specialty, '')      AS specialty,
        COALESCE(i.bio, '')            AS bio,
        COALESCE(i.languages, '[]')    AS languages
      FROM users u
      LEFT JOIN interpreters i ON i.id = u.id::text
      WHERE u.role = 'interpreter'
        AND u.approval_status = 'approved'
        -- Exclude interpreters with an overlapping active booking
        AND NOT EXISTS (
          SELECT 1 FROM bookings b
          WHERE b.interpreter_id = u.id::text
            AND b.status = ANY($1::text[])
            AND b.scheduled_start IS NOT NULL
            AND b.scheduled_start < ($2::timestamptz + ($3 || ' minutes')::interval)
            AND b.scheduled_end   > $2::timestamptz
        )
      ORDER BY u.full_name ASC
      `,
      [BLOCKING_STATUSES, requestedStart, duration]
    );

    const interpreters = rows.map((r) => ({
      id:           r.id as string,
      name:         r.name as string,
      avatarUrl:    r.avatar_url as string | null,
      lga:          r.lga as string | null,
      state:        r.state as string | null,
      rating:       parseFloat(r.rating as string) || 0,
      totalReviews: parseInt(r.total_reviews as string, 10) || 0,
      specialty:    r.specialty as string,
      bio:          r.bio as string,
      languages:    JSON.parse(r.languages as string) as string[],
      availableSlots: [] as string[],
    }));

    console.log(
      `[interpreters/available] date=${date} start=${startTime} dur=${duration}min` +
      (language ? ` lang=${language}` : '') +
      ` → ${interpreters.length} result(s)`
    );

    res.json({
      interpreters,
      date,
      startTime,
      duration,
      requestedStart,
    });
  } catch (err) {
    console.error('[interpreters/available] error:', err);
    res.status(500).json({ error: 'Failed to fetch interpreters' });
  }
});

// ─── GET /api/interpreters/immediate ─────────────────────────────────────────
// Returns approved interpreters who are currently available for immediate calling.
// No date/time params — this is for the "Find an Interpreter right now" flow,
// NOT for scheduled booking (which uses GET /available with date/startTime/duration).

router.get('/immediate', requireAuth, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         u.id,
         u.full_name   AS full_name,
         u.avatar_url,
         u.lga,
         u.state,
         u.availability
       FROM users u
       WHERE u.role            = 'interpreter'
         AND u.approval_status = 'approved'
         AND u.availability    = 'available'
       ORDER BY u.full_name ASC`
    );

    const interpreters = rows.map((r) => ({
      id:           r.id           as string,
      fullName:     r.full_name    as string,
      avatarUrl:    r.avatar_url   as string | null,
      lga:          r.lga          as string | null,
      state:        r.state        as string | null,
      availability: r.availability as string,
    }));

    console.log(`[interpreters/immediate] → ${interpreters.length} result(s)`);
    res.json({ interpreters });
  } catch (err) {
    console.error('[interpreters/immediate] error:', err);
    res.status(500).json({ error: 'Failed to fetch interpreters' });
  }
});

export default router;
