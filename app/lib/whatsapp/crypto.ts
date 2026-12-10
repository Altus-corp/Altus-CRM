import "server-only";
// Account access tokens at rest. Same construction as the SMTP password helper
// (app/lib/smtp-settings.ts): AES-256-GCM, random 12-byte IV, auth tag kept alongside, all base64 and
// joined with dots. Kept separate from that file so WhatsApp uses its own key and a leak of one secret
// does not expose the other.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { credentialKey } from "./config";

function key() {
  const secret = credentialKey();
  if (!secret) throw new Error("WHATSAPP_CREDENTIAL_ENCRYPTION_KEY is not configured on the server.");
  return createHash("sha256").update(secret).digest();
}

export function encryptToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64")).join(".");
}

export function decryptToken(value: string) {
  const [iv, tag, encrypted] = value.split(".").map((part) => Buffer.from(part, "base64"));
  if (!iv || !tag || !encrypted) throw new Error("Stored WhatsApp credentials are unreadable.");
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

/** The only part of a token the UI is ever given. */
export const tokenLast4 = (token: string) => token.trim().slice(-4);
