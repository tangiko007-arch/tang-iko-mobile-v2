import app from "./app";
import { logger } from "./lib/logger";
import { pool } from "@workspace/db";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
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

  logger.info({ port }, "Server listening");

  // Idempotent super-admin grant — runs every startup to catch pre-existing rows
  pool.query(`UPDATE users SET is_admin = true WHERE phone LIKE '%8138269899'`)
    .then(({ rowCount }) => {
      if (rowCount && rowCount > 0) {
        logger.info({ rowCount }, "[startup] Super-admin grant applied to existing user(s)");
      }
    })
    .catch((err) => logger.warn({ err }, "[startup] Super-admin grant query failed (non-fatal)"));
});
