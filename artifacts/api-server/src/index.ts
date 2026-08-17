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
});
