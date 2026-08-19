import app from "./app";
import { logger } from "./lib/logger";
import { pool } from "@workspace/db";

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
  // Heartbeats keep live sessions fresh; anything active for 90 s without one
  // is closed regardless of who created it.
  async function sweepStaleCalls() {
    try {
      const { rows: stale } = await pool.query<{ id: string }>(
        `UPDATE calls SET status = 'failed', ended_at = NOW()
         WHERE status IN ('calling', 'ringing', 'connected')
           AND COALESCE(last_activity_at, connected_at, ringing_at, created_at)
                 < NOW() - INTERVAL '90 seconds'
         RETURNING id`
      );
      if (stale.length > 0) {
        const ids = stale.map((r: { id: string }) => r.id);
        await pool.query(
          `UPDATE call_participants
           SET participant_status = 'left', left_at = NOW()
           WHERE call_id = ANY($1::uuid[])
             AND participant_status NOT IN ('left', 'removed')`,
          [ids]
        );
        logger.info({ count: stale.length, ids }, "[stale-sweep] Swept stale pre-connect calls → failed");
      }
    } catch (err) {
      logger.warn({ err }, "[stale-sweep] Error (non-fatal)");
    }
  }

  sweepStaleCalls(); // once at startup
  setInterval(sweepStaleCalls, 5 * 60 * 1000); // then every 5 minutes
});
