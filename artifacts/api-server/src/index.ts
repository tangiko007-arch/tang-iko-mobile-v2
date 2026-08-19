import app from "./app";
import { logger } from "./lib/logger";
import { pool } from "@workspace/db";
import { randomUUID } from "node:crypto";

// ── Required environment variable validation ──────────────────────────────────
//
// Always required (development + production):
const ALWAYS_REQUIRED = ["JWT_SECRET", "DATABASE_URL"] as const;

// Required in production only (fail fast before serving any request):
const PRODUCTION_REQUIRED = [
  "FIREBASE_SERVICE_ACCOUNT",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "LIVEKIT_URL",
] as const;

const isProduction = process.env.NODE_ENV === "production";

const toValidate: readonly string[] = isProduction
  ? [...ALWAYS_REQUIRED, ...PRODUCTION_REQUIRED]
  : ALWAYS_REQUIRED;

const missing = toValidate.filter((k) => !process.env[k]);

if (missing.length > 0) {
  // Never print the values — only the names of the missing variables.
  console.error(
    `[startup] FATAL — missing required environment variables: ${missing.join(", ")}`
  );
  process.exit(1);
}

if (isProduction) {
  const jwtSecret = process.env.JWT_SECRET!;
  // Minimum 32 chars in production — a short/weak secret is a security failure.
  if (jwtSecret.length < 32) {
    console.error(
      "[startup] FATAL — JWT_SECRET is too short for production (minimum 32 characters)"
    );
    process.exit(1);
  }
}

// ── Port validation ───────────────────────────────────────────────────────────

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided."
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port, nodeEnv: process.env.NODE_ENV ?? "development" }, "Server listening");

  // Ensure is_admin column has a safe default (idempotent, non-destructive)
  pool
    .query(
      `ALTER TABLE IF EXISTS users ALTER COLUMN is_admin SET DEFAULT false`
    )
    .catch((err) =>
      logger.warn({ err }, "[startup] is_admin DEFAULT migration skipped (non-fatal)")
    );

  // ── Global stale session sweep ────────────────────────────────────────────
  // The per-caller sweep in POST /api/calls only runs when the SAME caller
  // makes a new call attempt. Calls abandoned by users who never retry (crash,
  // app kill, network drop) accumulate indefinitely and block future calls.
  // Heartbeats keep live sessions fresh; anything active for 30 s without one
  // is closed regardless of who created it.
  let staleSweepRunning = false;
  async function sweepStaleCalls() {
    if (staleSweepRunning) return;
    staleSweepRunning = true;
    try {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows: stale } = await client.query<{ id: string }>(
          `UPDATE calls
           SET status = 'failed',
               ended_at = COALESCE(ended_at, NOW()),
               last_activity_at = NOW()
           WHERE status IN ('calling', 'ringing', 'connected')
             AND COALESCE(last_activity_at, connected_at, ringing_at, created_at)
                    < NOW() - INTERVAL '30 seconds'
           RETURNING id`
        );
        if (stale.length > 0) {
          const ids = stale.map((r: { id: string }) => r.id);
          await client.query(
            `UPDATE call_participants
             SET participant_status = 'left', left_at = COALESCE(left_at, NOW())
             WHERE call_id = ANY($1::uuid[])
                AND participant_status NOT IN ('left', 'removed')`,
            [ids]
          );
          for (const callId of ids) {
            await client.query(
              `INSERT INTO call_events (id, call_id, actor_user_id, event_type, metadata)
               VALUES ($1, $2, NULL, 'call_failed', $3)`,
              [
                randomUUID(),
                callId,
                JSON.stringify({ reason: "global_stale_timeout", timeoutSeconds: 30 }),
              ],
            );
          }
          logger.info({ count: stale.length, ids }, "[stale-sweep] Swept stale active calls → failed");
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      logger.warn({ err }, "[stale-sweep] Error (non-fatal)");
    } finally {
      staleSweepRunning = false;
    }
  }

  sweepStaleCalls(); // once at startup
  const staleSweepTimer = setInterval(sweepStaleCalls, 10_000);
  staleSweepTimer.unref();
});
