/**
 * routes/transcripts.ts
 *
 * GET    /api/transcripts      — list all transcripts the authenticated user can access
 * DELETE /api/transcripts/:id  — permanently delete a transcript (creator only)
 *
 * The save (POST) and fetch-by-call (GET) endpoints live in calls.ts as
 * POST /api/calls/:id/transcript and GET /api/calls/:id/transcript.
 */

import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { requireAuth } from "../middleware/requireAuth.js";
import { validateUuidParam } from "../middleware/security.js";
import { initTranscriptTables } from "../transcriptDb.js";

const router: IRouter = Router();

// ── GET /api/transcripts ─────────────────────────────────────────────────────

router.get("/", requireAuth, async (req, res) => {
  const userId = req.user!.userId;
  await initTranscriptTables();

  try {
    const result = await pool.query(
      `SELECT
         t.id,
         t.call_id,
         t.created_by,
         t.created_at,
         t.saved_at,
         c.call_type,
         c.started_at                                        AS call_started_at,
         c.ended_at                                          AS call_ended_at,
         (SELECT ts.text
            FROM transcript_segments ts
           WHERE ts.transcript_id = t.id
           ORDER BY ts.sequence_number ASC, ts.started_at ASC NULLS LAST
           LIMIT 1)                                          AS preview_text,
         COALESCE(
           array_agg(DISTINCT u.full_name ORDER BY u.full_name)
             FILTER (WHERE u.full_name IS NOT NULL),
           '{}'
         )                                                   AS participant_names
       FROM call_transcripts t
       JOIN calls            c  ON c.id  = t.call_id
       JOIN call_participants cp ON cp.call_id = c.id AND cp.user_id = $1
       JOIN call_participants cp2 ON cp2.call_id = c.id
       JOIN users             u  ON u.id  = cp2.user_id
       GROUP BY t.id, c.id
       ORDER BY t.saved_at DESC`,
      [userId]
    );

    res.json({ transcripts: result.rows });
  } catch (err) {
    console.error("[transcripts GET /] error:", err);
    res.status(500).json({ error: "Failed to load transcripts" });
  }
});

// ── DELETE /api/transcripts/:id ──────────────────────────────────────────────

router.delete("/:id", requireAuth, validateUuidParam('id'), async (req, res) => {
  const { id } = req.params as Record<string, string>;
  const userId = req.user!.userId;
  await initTranscriptTables();

  try {
    // Segments are removed automatically via ON DELETE CASCADE
    const result = await pool.query(
      `DELETE FROM call_transcripts WHERE id = $1 AND created_by = $2 RETURNING id`,
      [id, userId]
    );

    if ((result.rowCount ?? 0) === 0) {
      res.status(404).json({ error: "Transcript not found or you are not the owner" });
      return;
    }

    res.json({ ok: true });
  } catch (err) {
    console.error("[transcripts DELETE /:id] error:", err);
    res.status(500).json({ error: "Failed to delete transcript" });
  }
});

export default router;
