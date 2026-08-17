import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { generalLimiter } from "./middleware/security.js";

const app: Express = express();

// ── Trust Replit's reverse proxy ──────────────────────────────────────────────
// Replit (and most PaaS platforms) sit behind a proxy that terminates TLS.
// Setting trust proxy = 1 makes Express read the real client IP from the
// X-Forwarded-For header so that rate limiters key on the correct address.
// Using "1" (one hop) rather than "true" (trust all) is the minimum required.
app.set("trust proxy", 1);

// ── Security headers (helmet) ─────────────────────────────────────────────────
// Helmet sets sensible HTTP security headers with zero configuration.
// contentSecurityPolicy is disabled because this is a JSON API server, not a
// web app serving HTML — CSP headers are irrelevant here and can break clients.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

// ── CORS allow-list ───────────────────────────────────────────────────────────
//
// Rules:
//   1. Requests without an Origin header (React Native, curl, server-to-server)
//      are always allowed — they cannot be made by a cross-site browser page.
//   2. In production only explicitly listed origins are allowed.
//   3. In development: localhost and *.replit.dev are additionally allowed.
//
// Add extra allowed origins via the CORS_ALLOWED_ORIGINS env var
// (comma-separated URLs, e.g. "https://staging.tangiko.com").

const HARDCODED_ORIGINS = new Set<string>([
  "https://tangiko.com",
  "https://www.tangiko.com",
]);

const EXTRA_ORIGINS = new Set<string>(
  (process.env.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
);

const isProduction = process.env.NODE_ENV === "production";

app.use(
  cors({
    origin(requestOrigin, callback) {
      // No origin — native mobile / non-browser client — always allow.
      if (!requestOrigin) return callback(null, true);

      if (HARDCODED_ORIGINS.has(requestOrigin) || EXTRA_ORIGINS.has(requestOrigin)) {
        return callback(null, true);
      }

      if (!isProduction) {
        // Allow localhost (any port) and any *.replit.dev subdomain in dev.
        if (
          /^https?:\/\/localhost(:\d+)?$/.test(requestOrigin) ||
          requestOrigin.endsWith(".replit.dev")
        ) {
          return callback(null, true);
        }
      }

      // Unknown browser origin — reject.
      callback(new Error(`CORS: origin "${requestOrigin}" is not allowed`));
    },
    credentials: true,
  })
);

// ── Request logging ───────────────────────────────────────────────────────────
app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id:     req.id,
          method: req.method,
          // Strip query string to avoid leaking tokens/codes in query params
          url:    req.url?.split("?")[0],
        };
      },
      res(res) {
        return { statusCode: res.statusCode };
      },
    },
  })
);

// ── Body parsing ──────────────────────────────────────────────────────────────
// 1 MB ceiling for JSON bodies — avatars are uploaded via multipart/form-data
// to POST /api/user/avatar (with its own 2 MB per-file limit in multer), so
// the global JSON limit can be kept tight.  Multipart payloads bypass express.json.
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ limit: "1mb", extended: true }));

// ── Global rate limit ─────────────────────────────────────────────────────────
// Applied after body parsing so custom keyGenerators can read req.body.
// 500 requests per 15 minutes per IP — intended as abuse ceiling, not a
// hard throttle on legitimate traffic.
app.use(generalLimiter);

// ── API routes ────────────────────────────────────────────────────────────────
app.use("/api", router);

// ── Global error handler ──────────────────────────────────────────────────────
// Handles CORS rejections, body-parser 413, and any unhandled route errors.
// Always use the error's own `status`/`statusCode` when present so that, e.g.,
// body-parser's PayloadTooLargeError surfaces as 413 instead of 500.
app.use((err: Error, _req: Request, res: Response, _next: NextFunction): void => {
  // CORS policy rejection from the origin callback
  if (err.message.startsWith("CORS:")) {
    res.status(403).json({ error: "Forbidden — CORS policy" });
    return;
  }

  // Respect the status code the middleware or framework attached to the error.
  // body-parser sets `err.status = 413`; express-rate-limit sets 429, etc.
  const errWithStatus = err as { status?: number; statusCode?: number };
  const status = errWithStatus.status ?? errWithStatus.statusCode ?? 500;

  if (status >= 500) {
    // Server errors are always worth logging fully.
    logger.error({ err }, "Unhandled server error");
  }

  // For 4xx errors (client faults) expose the message; for 5xx in production
  // return a generic message to avoid leaking implementation details.
  const isClientError = status >= 400 && status < 500;
  const message = isClientError || !isProduction ? err.message : "Internal server error";

  res.status(status).json({ error: message });
});

export default app;
