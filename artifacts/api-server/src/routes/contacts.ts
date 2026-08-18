/**
 * routes/contacts.ts
 *
 * GET    /api/contacts            — list saved contacts for the authenticated user
 * POST   /api/contacts/add        — add a Tang Ikô user as a contact (search by phone)
 * DELETE /api/contacts/:id        — remove a saved contact
 *
 * Requires: Authorization: Bearer <accessToken>
 *
 * The contacts table is created on first request if it doesn't exist.
 */

import { Router, type IRouter } from 'express';
import { z } from 'zod/v4';
import { pool } from '@workspace/db';
import { requireAuth } from '../middleware/requireAuth.js';

const router: IRouter = Router();

// ─── Ensure contacts table exists ────────────────────────────────────────────

let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contacts (
      id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id         TEXT        NOT NULL,
      contact_name     TEXT        NOT NULL,
      contact_phone    TEXT        NOT NULL,
      contact_user_id  UUID,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(owner_id, contact_phone)
    )
  `);
  // Migrate existing TEXT column to UUID if created by an older schema version
  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'contacts'
          AND column_name = 'contact_user_id'
          AND data_type = 'text'
      ) THEN
        ALTER TABLE contacts
          ALTER COLUMN contact_user_id TYPE UUID USING contact_user_id::uuid;
      END IF;
    END
    $$;
  `);
  tableReady = true;
}

// ─── GET /api/contacts ────────────────────────────────────────────────────────

router.get('/', requireAuth, async (req, res) => {
  try {
    await ensureTable();
    const ownerId = req.user!.userId;
    const { rows } = await pool.query(
      `SELECT c.id, c.contact_name, c.contact_phone, c.contact_user_id, c.created_at,
              u.avatar_url, u.occupation_role AS role
       FROM contacts c
       LEFT JOIN users u ON u.id = c.contact_user_id
       WHERE c.owner_id = $1
       ORDER BY c.contact_name ASC`,
      [ownerId]
    );
    res.json({
      contacts: rows.map((r) => ({
        id:            r.id,
        name:          r.contact_name,
        phone:         r.contact_phone,
        userId:        r.contact_user_id,
        avatarUrl:     r.avatar_url ?? null,
        role:          r.role ?? null,
        addedAt:       r.created_at,
      })),
    });
  } catch (err) {
    console.error('[contacts/list] error:', err);
    res.status(500).json({ error: 'Failed to fetch contacts' });
  }
});

// ─── POST /api/contacts/add ───────────────────────────────────────────────────

const AddContactSchema = z.object({
  phone: z.string().min(5, 'Phone is required'),
});

router.post('/add', requireAuth, async (req, res) => {
  const parsed = AddContactSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Phone number is required' });
    return;
  }

  try {
    await ensureTable();
    const ownerId = req.user!.userId;
    const rawPhone = parsed.data.phone.replace(/\s+/g, '');

    // Look up the user in Tang Ikô
    const { rows: userRows } = await pool.query(
      `SELECT id, phone, full_name, occupation_role, avatar_url
       FROM users WHERE phone = $1 OR phone = $2`,
      [rawPhone, '+' + rawPhone.replace(/^\+/, '')]
    );

    const foundUser = userRows[0] ?? null;
    if (!foundUser) {
      res.status(404).json({ error: 'No Tang Ikô user found with that phone number' });
      return;
    }

    // Prevent adding yourself
    if (foundUser.id === ownerId) {
      res.status(400).json({ error: 'You cannot add yourself as a contact' });
      return;
    }

    const contactName  = foundUser.full_name ?? foundUser.phone;
    const contactPhone = foundUser.phone;
    const contactUserId = foundUser.id;

    const { rows } = await pool.query(
      `INSERT INTO contacts (owner_id, contact_name, contact_phone, contact_user_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (owner_id, contact_phone) DO UPDATE
         SET contact_name = EXCLUDED.contact_name,
             contact_user_id = EXCLUDED.contact_user_id
       RETURNING id, contact_name, contact_phone, contact_user_id, created_at`,
      [ownerId, contactName, contactPhone, contactUserId]
    );

    const row = rows[0];
    console.log('[contacts/add] Added contact:', row.id, 'for user:', ownerId);
    res.json({
      success: true,
      contact: {
        id:        row.id,
        name:      row.contact_name,
        phone:     row.contact_phone,
        userId:    row.contact_user_id,
        avatarUrl: foundUser.avatar_url ?? null,
        role:      foundUser.occupation_role ?? null,
        addedAt:   row.created_at,
      },
    });
  } catch (err) {
    console.error('[contacts/add] error:', err);
    res.status(500).json({ error: 'Failed to add contact' });
  }
});

// ─── POST /api/contacts/match ─────────────────────────────────────────────────
// Bulk phone-number lookup against registered Tang Ikô users.
// Used by the mobile app to auto-match device contacts (WhatsApp-style).

const MatchSchema = z.object({
  phones: z.array(z.string().min(1)).min(1).max(500),
});

router.post('/match', requireAuth, async (req, res) => {
  const parsed = MatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'phones array is required (max 500 entries)' });
    return;
  }

  try {
    const callerId = req.user!.userId;

    // Normalise each phone: strip whitespace / dashes / parens,
    // convert leading 00 → +, expand local 0XXXXXXXXX → +234XXXXXXXXX
    const expanded: string[] = [];
    for (const raw of parsed.data.phones) {
      const s = raw.replace(/[\s\-().]/g, '');
      const norm = s.startsWith('00') ? '+' + s.slice(2) : s;
      expanded.push(norm);
      // Nigerian local format: 0XXXXXXXXX (10 digits)
      if (/^0\d{9}$/.test(norm)) expanded.push('+234' + norm.slice(1));
    }

    const { rows } = await pool.query<{
      id:              string;
      full_name:       string | null;
      phone:           string;
      avatar_url:      string | null;
      occupation_role: string | null;
    }>(
      `SELECT id, full_name, phone, avatar_url, occupation_role
       FROM users
       WHERE phone = ANY($1)
         AND is_approved = TRUE
         AND id != $2`,
      [[...new Set(expanded)], callerId]   // deduplicate before query
    );

    res.json({
      users: rows.map((r) => ({
        userId:    r.id,
        name:      r.full_name ?? r.phone,
        phone:     r.phone,
        avatarUrl: r.avatar_url ?? null,
        role:      r.occupation_role ?? null,
      })),
    });
  } catch (err) {
    console.error('[contacts/match] error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── DELETE /api/contacts/:id ─────────────────────────────────────────────────

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    await ensureTable();
    const ownerId   = req.user!.userId;
    const contactId = req.params.id;

    const result = await pool.query(
      `DELETE FROM contacts WHERE id = $1 AND owner_id = $2 RETURNING id`,
      [contactId, ownerId]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }

    console.log('[contacts/delete] Deleted contact:', contactId, 'owner:', ownerId);
    res.json({ success: true });
  } catch (err) {
    console.error('[contacts/delete] error:', err);
    res.status(500).json({ error: 'Failed to delete contact' });
  }
});

export default router;
