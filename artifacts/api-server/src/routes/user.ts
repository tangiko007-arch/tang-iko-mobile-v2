/**
 * routes/user.ts
 *
 * GET  /api/user/me
 *   Returns the authenticated user's current profile from the database.
 *   is_admin is read exclusively from the DB — no phone-based inference.
 *
 * POST /api/user/update-profile
 *   Updates full_name, lga, state.
 *   Does NOT accept avatarUrl — use POST /api/user/avatar instead.
 *   Cannot set is_admin — not in SQL, not via Zod, not via any side-effect.
 *
 * POST /api/user/avatar                     (FIX-023)
 *   Accepts a multipart/form-data upload (field "avatar").
 *   Resizes and stores to Replit Object Storage (GCS).
 *   Writes only a public GCS URL into users.avatar_url — never base64.
 *   Deletes the previous GCS object on success (non-fatal).
 *
 * POST /api/user/profile
 *   Saves onboarding profile (full_name, role, lga, etc.).
 *   Sets is_onboarded = true.
 *   Cannot set is_admin — not in SQL, not via any path.
 *   Admin is not a selectable onboarding role.
 *
 * FIX-020: isAdminPhone() removed. is_admin is DB-authoritative only.
 * FIX-023: avatarUrl removed from update-profile; dedicated /avatar endpoint added.
 */

import { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import { z }         from 'zod/v4';
import multer        from 'multer';
import { pool }      from '@workspace/db';
import { requireAuth } from '../middleware/requireAuth.js';
import {
  uploadAvatarToStorage,
  deleteAvatarIfOwned,
} from '../services/avatarStorage.js';

const router: IRouter = Router();

// ─── Multer — avatar upload middleware ────────────────────────────────────────
//
// Post-compression ceiling: 2 MB.
// Allowed MIME types: image/jpeg, image/png, image/webp.
// Storage: memory (buffer is passed directly to GCS — no temp disk files).

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_AVATAR_BYTES   = 2 * 1024 * 1024; // 2 MB

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: MAX_AVATAR_BYTES },
  fileFilter(_req, file, cb) {
    if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}. Allowed: JPEG, PNG, WebP`));
    }
  },
});

/** Run multer, catching errors and converting them to HTTP responses. */
function runAvatarUpload(req: Request, res: Response, next: NextFunction): void {
  avatarUpload.single('avatar')(req, res, (err: unknown) => {
    if (!err) { next(); return; }
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: `Image too large — maximum ${MAX_AVATAR_BYTES / 1024 / 1024} MB` });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Invalid file upload';
    res.status(415).json({ error: msg });
  });
}

// ─── GET /api/user/me ─────────────────────────────────────────────────────────

router.get('/me', requireAuth, async (req, res) => {
  const userId = req.user!.userId;
  try {
    const { rows } = await pool.query(
      `SELECT id, phone, full_name, lga, state, avatar_url,
              role, approval_status, is_onboarded,
              COALESCE(is_admin, false) AS is_admin,
              COALESCE(availability, 'available') AS availability
       FROM users WHERE id = $1`,
      [userId]
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const row = rows[0];

    res.json({
      id:             row.id,
      phone:          row.phone,
      fullName:       row.full_name,
      lga:            row.lga,
      state:          row.state,
      avatarUrl:      row.avatar_url,
      role:           row.role,
      approvalStatus: row.approval_status,
      isOnboarded:    row.is_onboarded,
      isAdmin:        row.is_admin === true,
      availability:   row.availability ?? 'available',
    });
  } catch (err) {
    console.error('[user/me] error:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// ─── POST /api/user/update-profile ───────────────────────────────────────────
//
// Explicitly excludes is_admin, isAdmin, role promotion, and avatarUrl.
// Avatar updates must use POST /api/user/avatar (FIX-023).

const UpdateProfileSchema = z.object({
  fullName:  z.string().min(1).max(80).optional(),
  lga:       z.string().min(1).max(80).optional(),
  state:     z.string().min(1).max(80).optional(),
});

router.post('/update-profile', requireAuth, async (req, res) => {
  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid data', issues: parsed.error.issues });
    return;
  }

  const { fullName, lga, state } = parsed.data;
  const userId = req.user!.userId;

  try {
    const result = await pool.query(
      `UPDATE users
       SET full_name  = COALESCE($1, full_name),
           lga        = COALESCE($2, lga),
           state      = COALESCE($3, state),
           updated_at = NOW()
       WHERE id = $4
       RETURNING id, phone, full_name, lga, state, avatar_url,
                 COALESCE(is_admin, false) AS is_admin`,
      [fullName ?? null, lga ?? null, state ?? null, userId]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const row = result.rows[0];

    console.log('[user/update-profile] updated userId:', userId);
    res.json({
      success: true,
      user: {
        id:        row.id,
        phone:     row.phone,
        fullName:  row.full_name,
        lga:       row.lga,
        state:     row.state,
        avatarUrl: row.avatar_url,
        isAdmin:   row.is_admin === true,
      },
    });
  } catch (err) {
    console.error('[user/update-profile] error:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// ─── POST /api/user/avatar ────────────────────────────────────────────────────
//
// FIX-023: Dedicated avatar upload endpoint.
//
// Security:
//   - requireAuth: only authenticated users can upload
//   - userId derived from JWT only — client cannot target another user's avatar
//   - file type validated (multer fileFilter)
//   - file size validated (multer limits: 2 MB)
//   - GCS object key server-controlled (not client-supplied)
//   - path traversal impossible (userId and UUID are validated strings)
//
// Failure modes:
//   - GCS upload fails → 500, DB unchanged, old avatar preserved
//   - DB update fails  → 500, GCS orphan cleaned up, old avatar preserved
//   - No file sent     → 400

router.post('/avatar', requireAuth, runAvatarUpload, async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No image file provided — include a field named "avatar"' });
    return;
  }

  const userId = req.user!.userId;
  const { buffer, mimetype, size } = req.file;

  console.log('[user/avatar] upload request — userId:', userId, `| size: ${size} B | type: ${mimetype}`);

  // ── 1. Fetch current avatar URL for later cleanup ─────────────────────────
  let oldAvatarUrl: string | null = null;
  try {
    const { rows } = await pool.query(
      'SELECT avatar_url FROM users WHERE id = $1',
      [userId]
    );
    oldAvatarUrl = (rows[0] as { avatar_url: string | null } | undefined)?.avatar_url ?? null;
  } catch {
    // Non-fatal: cleanup just won't happen if we can't fetch the old URL
  }

  // ── 2. Upload to GCS ──────────────────────────────────────────────────────
  let newAvatarUrl: string;
  try {
    newAvatarUrl = await uploadAvatarToStorage(userId, buffer, mimetype);
  } catch (uploadErr) {
    console.error('[user/avatar] GCS upload failed:', (uploadErr as Error).message);
    res.status(500).json({ error: 'Could not update your profile picture. Please try again.' });
    return;
  }

  // ── 3. Update DB ──────────────────────────────────────────────────────────
  try {
    await pool.query(
      'UPDATE users SET avatar_url = $1, updated_at = NOW() WHERE id = $2',
      [newAvatarUrl, userId]
    );
  } catch (dbErr) {
    console.error('[user/avatar] DB update failed — cleaning up GCS orphan');
    // Roll back the GCS upload so we don't leave orphaned objects
    deleteAvatarIfOwned(newAvatarUrl).catch(() => {});
    res.status(500).json({ error: 'Could not save your profile picture. Please try again.' });
    return;
  }

  // ── 4. Delete old GCS object (non-fatal, after successful DB commit) ──────
  if (oldAvatarUrl) {
    deleteAvatarIfOwned(oldAvatarUrl).catch(() => {});
  }

  console.log('[user/avatar] success — userId:', userId, '| url:', newAvatarUrl);
  res.json({ avatarUrl: newAvatarUrl });
});

// ─── POST /api/user/profile ───────────────────────────────────────────────────
//
// Onboarding profile save.
// Role enum explicitly excludes 'admin' — Admin is a privilege flag, not a role.
// is_admin is not in the SQL UPDATE and not in the response body.
const ProfileSchema = z.object({
  fullName:         z.string().min(1, 'Full name is required').max(80),
  role:             z.enum(['deaf_user', 'doctor_nurse', 'interpreter', 'family_member', 'hearing_user']),
  lga:              z.string().min(1, 'LGA is required'),
  gender:           z.enum(['male', 'female']).optional(),
  emergencyContact: z.string().optional(),
});

router.post('/profile', requireAuth, async (req, res) => {
  const parsed = ProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile data', issues: parsed.error.issues });
    return;
  }

  const { fullName, role, lga, gender, emergencyContact } = parsed.data;
  const userId = req.user!.userId;

  const approvalStatus = role === 'interpreter' ? 'pending_approval' : 'approved';

  try {
    const result = await pool.query(
      `UPDATE users
       SET full_name        = $1,
           occupation_role  = $2,
           lga              = $3,
           gender           = $4,
           emergency_contact= $5,
           role             = $2,
           approval_status  = $6,
           is_onboarded     = true,
           updated_at       = NOW()
       WHERE id = $7
       RETURNING id, phone, full_name, occupation_role, state, lga, role,
                 approval_status, is_onboarded, gender, emergency_contact`,
      [fullName, role, lga, gender ?? null, emergencyContact ?? null, approvalStatus, userId]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const row = result.rows[0];
    console.log('[user/profile] saved for userId:', userId, '— role:', row.role, '| lga:', row.lga);

    res.json({
      success: true,
      user: {
        id:               row.id,
        phone:            row.phone,
        fullName:         row.full_name,
        occupationRole:   row.occupation_role,
        state:            row.state,
        lga:              row.lga,
        role:             row.role,
        approvalStatus:   row.approval_status,
        isOnboarded:      row.is_onboarded,
        gender:           row.gender,
        emergencyContact: row.emergency_contact,
        // is_admin intentionally omitted — not changed by this endpoint
      },
    });
  } catch (err) {
    console.error('[user/profile] DB error:', err);
    res.status(500).json({ error: 'Failed to save profile' });
  }
});

export default router;
