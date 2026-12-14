import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { getEnv } from "@lms/config/env";
import { safeEqual } from "./security";

/**
 * Secrets at rest (05 §9): OAuth refresh tokens are stored as AES-256-GCM ciphertext
 * under LMS_ENCRYPTION_KEY. Layout: 12-byte IV ‖ 16-byte tag ‖ ciphertext.
 */

function key(): Buffer {
  return Buffer.from(getEnv().LMS_ENCRYPTION_KEY, "base64");
}

export function encryptSecret(plain: string, k: Buffer = key()): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decryptSecret(blob: Buffer, k: Buffer = key()): string {
  if (blob.length < 29) throw new Error("Encrypted value is too short");
  const decipher = createDecipheriv("aes-256-gcm", k, blob.subarray(0, 12));
  decipher.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString("utf8");
}

/** Short-lived signed value (OAuth `state`): payload.expiry.signature, HMAC-SHA256. */
export function signState(payload: string, ttlSeconds: number, now = Date.now()): string {
  const body = `${Buffer.from(payload).toString("base64url")}.${Math.floor(now / 1000) + ttlSeconds}`;
  const sig = createHmac("sha256", key()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyState(state: string, now = Date.now()): string | null {
  const parts = state.split(".");
  if (parts.length !== 3) return null;
  const [payload, exp, sig] = parts as [string, string, string];
  const expected = createHmac("sha256", key()).update(`${payload}.${exp}`).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 < now) return null;
  return Buffer.from(payload, "base64url").toString("utf8");
}
