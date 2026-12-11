import "server-only";
// The WhatsApp bot's second factor: a short PIN a staff member types after "Hey Bot" to prove which
// employee they are. WhatsApp only proves a phone number, and a number can change hands — so writing
// to a lead must never be authorized by the number alone. Hashed the same way a password is (never
// reversible); unlike the WhatsApp access token (app/lib/whatsapp/crypto.ts), nothing ever needs this
// value back, only to check whether a typed PIN matches, so scrypt + compare is the right shape here,
// not AES.
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";

const SCRYPT_KEYLEN = 32;

export function isValidTpin(pin: string) {
  return /^\d{4,6}$/.test(pin);
}

/** A PIN this weak must never repeat across staff, or a worse-case brute force (above) becomes a
 * dictionary of in-use PINs. Generation still cannot promise uniqueness by itself — the caller must
 * retry on a unique-constraint failure, same as it would for any other generated credential. */
export function generateTpin() {
  return String(randomInt(1000, 1000000)).padStart(6, "0");
}

export function hashTpin(pin: string) {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, SCRYPT_KEYLEN);
  return `${salt.toString("base64")}.${hash.toString("base64")}`;
}

/** Constant-time compare — a PIN check must not leak, via response timing, how many leading digits
 * were already correct. */
export function verifyTpin(pin: string, stored: string | null): boolean {
  if (!stored) return false;
  const [saltB64, hashB64] = stored.split(".");
  if (!saltB64 || !hashB64) return false;
  const salt = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(hashB64, "base64");
  if (expected.length !== SCRYPT_KEYLEN) return false;
  const actual = scryptSync(pin, salt, SCRYPT_KEYLEN);
  return timingSafeEqual(actual, expected);
}
