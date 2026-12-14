import "server-only";
import { createHash } from "node:crypto";
import pino, { type Logger } from "pino";
import { getEnv } from "@lms/config/env";

/**
 * Structured JSON logs (05 §10). Rules: no PII in messages, user IDs are hashed,
 * every request log carries `requestId`, every job log carries `jobId`.
 */

let root: Logger | undefined;

export function logger(): Logger {
  if (!root) {
    const env = getEnv();
    root = pino({
      level: env.LOG_LEVEL,
      base: { app: "altus-lms", env: env.APP_ENV },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: {
        paths: [
          "*.password",
          "*.token",
          "*.authorization",
          "*.cookie",
          "*.secret",
          "headers.authorization",
          "headers.cookie",
        ],
        censor: "[redacted]",
      },
    });
  }
  return root;
}

/** Stable, non-reversible identifier for a user in logs. */
export function hashUserId(userId: string): string {
  return createHash("sha256")
    .update(`${getEnv().IP_HASH_SALT}:user:${userId}`)
    .digest("hex")
    .slice(0, 16);
}

/** Salted hash for IP addresses stored in the database (05 §9 PII). */
export function hashIp(ip: string): string {
  return createHash("sha256").update(`${getEnv().IP_HASH_SALT}:ip:${ip}`).digest("hex");
}
