import pino from "pino";
import { env } from "./env.js";

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "req.url",
      "req.body.password",
      "req.body.currentPassword",
      "req.body.newPassword",
      "req.body.token",
      "req.body.refreshToken",
      "req.body.pin",
      "req.body.resendApiKey",
      "req.body.whatsappAccessToken",
      "req.body.apiKey",
      "req.body.accessToken",
    ],
    censor: "[REDACTED]",
  },
});
