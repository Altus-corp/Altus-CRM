// Users, password hashing (argon2id), TOTP 2FA, recovery codes, refresh-token sessions and login throttling.
// Works on Postgres (Neon) and PGlite through the shared Sql layer.
import * as nodeCrypto from "node:crypto";
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
// node:crypto argon2 (Node >= 24.7); typed here because @types/node in this repo predates it.
type Argon2Params = { message: Buffer; nonce: Buffer; memory: number; passes: number; parallelism: number; tagLength: number };
const argon2Sync = (algo: "argon2id", p: Argon2Params): Buffer => {
  const f = (nodeCrypto as unknown as { argon2Sync?: (a: string, p: Argon2Params) => Buffer }).argon2Sync;
  if (!f) throw new Error("This Node.js version has no argon2 (needs Node 24.7+)");
  return f(algo, p);
};
import type { Sql } from "@mm/lib/db";
import { decrypt, encrypt } from "@mm/lib/app";
import { ACCESS_TTL, REFRESH_TTL, STEP_TTL, randomToken, signJwt } from "@mm/lib/jwt";
export { EMAIL_STEP_TTL } from "@mm/lib/jwt";

export type User = { id: string; username: string; full_name: string | null; email: string | null; role: string; is_active: boolean;
  must_change_password: boolean; totp_enabled: boolean; email2fa_enabled: boolean; email2fa_address: string | null; created_at: string; updated_at: string | null; last_login_at: string | null; locked_until: string | null };
const USER_COLS = "id, username::text, full_name, email::text, role, is_active, must_change_password, totp_enabled, email2fa_enabled, email2fa_address::text, created_at, updated_at, last_login_at, locked_until";
export const ROLES = ["admin", "member"] as const;

// ---------- passwords (argon2id, OWASP profile: m=19 MiB, t=2, p=1) ----------
const A2 = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };
export function hashPassword(pw: string): string {
  const nonce = randomBytes(16);
  const tag = argon2Sync("argon2id", { message: Buffer.from(pw, "utf8"), nonce, ...A2 });
  return "$argon2id$v=19$m=" + A2.memory + ",t=" + A2.passes + ",p=" + A2.parallelism + "$" + nonce.toString("base64url") + "$" + tag.toString("base64url");
}
export function verifyPassword(pw: string, stored: string | null): boolean {
  try {
    const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(stored ?? "");
    if (!m) { argon2Sync("argon2id", { message: Buffer.from(pw), nonce: randomBytes(16), ...A2 }); return false; } // constant-ish time
    const want = Buffer.from(m[5], "base64url");
    const got = argon2Sync("argon2id", { message: Buffer.from(pw, "utf8"), nonce: Buffer.from(m[4], "base64url"), memory: +m[1], passes: +m[2], parallelism: +m[3], tagLength: want.length });
    return timingSafeEqual(got, want);
  } catch { return false; }
}
export function passwordProblems(pw: string, ctx: { username?: string } = {}): string[] {
  const p: string[] = [];
  if (pw.length < 12) p.push("at least 12 characters");
  if (pw.length > 200) p.push("at most 200 characters");
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw)) p.push("upper- and lower-case letters");
  if (!/\d/.test(pw)) p.push("a number");
  if (!/[^A-Za-z0-9]/.test(pw)) p.push("a symbol");
  if (ctx.username && pw.toLowerCase().includes(ctx.username.toLowerCase())) p.push("must not contain the username");
  return p;
}

// ---------- TOTP (RFC 6238, SHA-1, 30 s, 6 digits; works with Google Authenticator / Authy) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(buf: Buffer): string { let bits = 0, val = 0, out = ""; for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; }
function unbase32(s: string): Buffer { const clean = s.replace(/=+$/, "").replace(/\s/g, "").toUpperCase(); let bits = 0, val = 0; const out: number[] = []; for (const c of clean) { const i = B32.indexOf(c); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); }
export function totpAt(secretB32: string, step: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", unbase32(secretB32)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, "0");
}
export const currentStep = () => Math.floor(Date.now() / 30000);
/** Returns the matched time step (±1 window) or null. */
export function checkTotp(secretB32: string, code: string, lastStep?: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = currentStep();
  for (const s of [now, now - 1, now + 1]) {
    if (lastStep != null && s <= Number(lastStep)) continue; // no replay
    const want = Buffer.from(totpAt(secretB32, s)); const got = Buffer.from(code);
    if (timingSafeEqual(want, got)) return s;
  }
  return null;
}
export const newTotpSecret = () => base32(randomBytes(20));
export const otpauthUrl = (secretB32: string, username: string) =>
  "otpauth://totp/" + encodeURIComponent("Marketing Manager:" + username) + "?secret=" + secretB32 + "&issuer=" + encodeURIComponent("Marketing Manager") + "&algorithm=SHA1&digits=6&period=30";

// ---------- recovery codes ----------
const sha = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");
const normCode = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, "");
export async function newRecoveryCodes(db: Sql, userId: string): Promise<string[]> {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const codes = Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join("").replace(/^(.{5})/, "$1-"));
  await db.query("delete from auth_recovery_codes where user_id=$1", [userId]);
  for (const c of codes) await db.query("insert into auth_recovery_codes(user_id, code_hash) values ($1,$2)", [userId, sha(normCode(c))]);
  return codes;
}
export async function redeemRecoveryCode(db: Sql, userId: string, code: string): Promise<boolean> {
  const rows = await db.query<{ id: number }>("update auth_recovery_codes set used_at=now() where id=(select id from auth_recovery_codes where user_id=$1 and code_hash=$2 and used_at is null limit 1) returning id", [userId, sha(normCode(code))]);
  return rows.length > 0;
}
export async function recoveryLeft(db: Sql, userId: string): Promise<number> {
  const [r] = await db.query<{ n: number }>("select count(*)::int n from auth_recovery_codes where user_id=$1 and used_at is null", [userId]);
  return r?.n ?? 0;
}

// ---------- 2FA secret storage ----------
export const sealSecret = (s: string) => encrypt(s);
export const openSecret = (blob: string) => decrypt(blob);

// ---------- users ----------
export async function getUser(db: Sql, id: string): Promise<User | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [u] = await db.query<User>("select " + USER_COLS + " from app_users where id=$1", [id]);
  return u ?? null;
}
export async function getUserSecret(db: Sql, id: string) {
  const [u] = await db.query<{ password_hash: string | null; totp_secret_enc: string | null; totp_pending_enc: string | null; totp_last_step: string | null }>("select password_hash, totp_secret_enc, totp_pending_enc, totp_last_step from app_users where id=$1", [id]);
  return u ?? null;
}
export async function findByLogin(db: Sql, login: string) {
  const [u] = await db.query<User & { password_hash: string | null; failed_attempts: number }>("select " + USER_COLS + ", password_hash, failed_attempts from app_users where username=$1 or email=$1 limit 1", [login.trim()]);
  return u ?? null;
}
export async function listUsers(db: Sql): Promise<User[]> {
  return db.query<User>("select " + USER_COLS + " from app_users where username is not null order by created_at");
}
export async function createUser(db: Sql, input: { username: string; full_name?: string | null; email?: string | null; role: string; password: string; must_change?: boolean }): Promise<User> {
  const id = randomUUID();
  await db.query("insert into app_users(id, username, full_name, email, role, password_hash, must_change_password, is_active, updated_at) values ($1,$2,$3,$4,$5,$6,$7,true,now())",
    [id, input.username.trim(), input.full_name?.trim() || null, input.email?.trim() || null, input.role, hashPassword(input.password), input.must_change ?? true]);
  return (await getUser(db, id))!;
}
export async function countAdmins(db: Sql, exceptId?: string) {
  const [r] = await db.query<{ n: number }>("select count(*)::int n from app_users where role='admin' and is_active and username is not null and id <> coalesce($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid)", [exceptId ?? null]);
  return r?.n ?? 0;
}

// ---------- throttling ----------
export const LOCK_AFTER = 5, LOCK_MINUTES = 15, IP_LIMIT = 20;
export async function ipBlocked(db: Sql, ip: string): Promise<boolean> {
  await db.query("delete from auth_attempts where at < now() - interval '1 day'");
  const [r] = await db.query<{ n: number }>("select count(*)::int n from auth_attempts where ip=$1 and not ok and at > now() - interval '15 minutes'", [ip]);
  return (r?.n ?? 0) >= IP_LIMIT;
}
export async function recordAttempt(db: Sql, ip: string, username: string, ok: boolean) {
  await db.query("insert into auth_attempts(ip, username, ok) values ($1,$2,$3)", [ip, username.slice(0, 120), ok]);
}
export async function registerFailure(db: Sql, userId: string) {
  await db.query("update app_users set failed_attempts=failed_attempts+1, locked_until=case when failed_attempts+1 >= $2 then now() + ($3 || ' minutes')::interval else locked_until end where id=$1", [userId, LOCK_AFTER, String(LOCK_MINUTES)]);
}
export async function clearFailures(db: Sql, userId: string) { await db.query("update app_users set failed_attempts=0, locked_until=null where id=$1", [userId]); }

// ---------- sessions (rotating, hashed refresh tokens) ----------
export async function startSession(db: Sql, user: User, meta: { ip: string; ua: string }, family?: string) {
  const token = randomToken(32);
  const sid = randomUUID();
  await db.query("insert into auth_sessions(id, user_id, family, token_hash, expires_at, ip, user_agent) values ($1,$2,$3,$4, now() + ($5 || ' seconds')::interval, $6, $7)",
    [sid, user.id, family ?? randomUUID(), sha(token), String(REFRESH_TTL), meta.ip.slice(0, 64), meta.ua.slice(0, 300)]);
  const access = signJwt({ typ: "access", sub: user.id, sid, role: user.role, name: user.full_name || user.username }, ACCESS_TTL);
  return { access, refresh: token, sid };
}
export type RotateResult = { kind: "ok"; access: string; refresh: string; user: User } | { kind: "grace" } | { kind: "invalid" };
export async function rotateSession(db: Sql, refresh: string, meta: { ip: string; ua: string }): Promise<RotateResult> {
  const [s] = await db.query<{ id: string; user_id: string; family: string; revoked_at: string | null; replaced_by: string | null; expires_at: string }>("select id, user_id, family, revoked_at, replaced_by, expires_at from auth_sessions where token_hash=$1", [sha(refresh)]);
  if (!s) return { kind: "invalid" };
  if (s.revoked_at) {
    // A rotated token reused within 60 s is a parallel request from the same browser; later reuse means theft: kill the family.
    if (s.replaced_by && Date.now() - new Date(s.revoked_at).getTime() < 60000) return { kind: "grace" };
    await db.query("update auth_sessions set revoked_at=coalesce(revoked_at, now()) where family=$1", [s.family]);
    return { kind: "invalid" };
  }
  if (new Date(s.expires_at).getTime() < Date.now()) return { kind: "invalid" };
  const user = await getUser(db, s.user_id);
  if (!user || !user.is_active) { await db.query("update auth_sessions set revoked_at=now() where id=$1", [s.id]); return { kind: "invalid" }; }
  const next = await startSession(db, user, meta, s.family);
  await db.query("update auth_sessions set revoked_at=now(), replaced_by=$2, last_used_at=now() where id=$1", [s.id, next.sid]);
  return { kind: "ok", access: next.access, refresh: next.refresh, user };
}
export async function revokeByToken(db: Sql, refresh: string) {
  const [s] = await db.query<{ family: string }>("select family from auth_sessions where token_hash=$1", [sha(refresh)]);
  if (s) await db.query("update auth_sessions set revoked_at=coalesce(revoked_at, now()) where family=$1", [s.family]);
}
export async function revokeAll(db: Sql, userId: string) {
  await db.query("update auth_sessions set revoked_at=coalesce(revoked_at, now()) where user_id=$1", [userId]);
  await db.query("delete from auth_sessions where expires_at < now() - interval '7 days'");
}
export async function sessionActive(db: Sql, sid: string): Promise<boolean> {
  const [s] = await db.query<{ ok: boolean }>("select exists(select 1 from auth_sessions f where f.family=(select family from auth_sessions where id=$1) and f.revoked_at is null and f.expires_at > now()) ok", [sid]);
  return !!s?.ok;
}
export const stepToken = (typ: "mfa" | "pwchange", userId: string, ttl = STEP_TTL) => signJwt({ typ, sub: userId }, ttl);
export const mfaMethods = (u: { totp_enabled: boolean; email2fa_enabled: boolean; email2fa_address: string | null }) => [...(u.totp_enabled ? ["totp"] : []), ...(u.email2fa_enabled && u.email2fa_address ? ["email"] : [])] as ("totp" | "email")[];
