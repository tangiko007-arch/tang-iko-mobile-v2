import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: [
      // HTTP headers
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers['set-cookie']",
      // JWT / token fields wherever they appear in logged objects
      "*.accessToken",
      "*.refreshToken",
      "*.token",
      "*.jwt",
      // OTP / auth codes
      "*.code",
      "*.otp",
      "*.password",
      // Firebase / LiveKit credentials (never log the full service account JSON)
      "*.serviceAccount",
      "*.apiKey",
      "*.apiSecret",
      "*.privateKey",
    ],
    censor: "[REDACTED]",
  },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});
