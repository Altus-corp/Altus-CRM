import "server-only";
// Mailbox App Passwords, encrypted at rest. Same key (SMTP_ENCRYPTION_KEY) and same iv.tag.ciphertext
// format as the CRM's personal SMTP passwords (app/lib/smtp-settings.ts), which is not changed — its
// decrypt function is private, so this module keeps its own copy instead of editing that file.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { EmailError } from "./guard";

function key() {
  const secret = process.env.SMTP_ENCRYPTION_KEY;
  if (!secret) throw new EmailError("SMTP_ENCRYPTION_KEY is not configured on the server.", 500);
  return createHash("sha256").update(secret).digest();
}

export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), enc].map((p) => p.toString("base64")).join(".");
}

export function decryptSecret(value: string) {
  const [iv, tag, enc] = value.split(".").map((p) => Buffer.from(p, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

export const last4 = (s: string) => s.replace(/\s+/g, "").slice(-4);
