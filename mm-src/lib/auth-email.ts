// Email one-time codes for 2FA: issue (with cooldown + hourly limits), verify (hashed, single use, 5 tries).
// Writes only auth_email_codes. Never touches the campaign queue, send logs or caps.
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { Sql } from "@mm/lib/db";

export const CODE_TTL_MIN = 10, MAX_CODE_ATTEMPTS = 5, COOLDOWN_S = 60, MAX_SENDS_PER_HOUR = 5;

export class SendLimit extends Error {
  constructor(public retryAfter: number, public kind: "cooldown" | "hourly", message: string) { super(message); }
}

function hashCode(id: string, code: string): string {
  const s = process.env.MM_JWT_SECRET;
  if (!s || s.length < 32) throw new Error("MM_JWT_SECRET is not set");
  return createHmac("sha256", s).update("email-code:" + id + ":" + code).digest("hex");
}

/** Creates a new code (older unused ones for the same purpose stop working). Throws SendLimit when sending too fast or too often. */
export async function issueEmailCode(db: Sql, a: { userId: string; purpose: "login" | "enroll"; address: string; ip: string }): Promise<{ id: string; code: string }> {
  await db.query("delete from auth_email_codes where created_at < now() - interval '1 day'");
  const [c] = await db.query<{ u: number; i: number; since: number | null; u_oldest: number | null; i_oldest: number | null }>(`
    select count(*) filter (where user_id=$1)::int u, count(*) filter (where ip=$2)::int i,
      extract(epoch from now() - max(created_at) filter (where user_id=$1))::float since,
      extract(epoch from now() - min(created_at) filter (where user_id=$1))::float u_oldest,
      extract(epoch from now() - min(created_at) filter (where ip=$2))::float i_oldest
    from auth_email_codes where created_at > now() - interval '1 hour' and (user_id=$1 or ip=$2)`, [a.userId, a.ip]);
  if (c?.since != null && c.since < COOLDOWN_S) throw new SendLimit(Math.ceil(COOLDOWN_S - c.since), "cooldown", "Please wait a moment before asking for another code.");
  if ((c?.u ?? 0) >= MAX_SENDS_PER_HOUR || (c?.i ?? 0) >= MAX_SENDS_PER_HOUR) {
    const age = (c?.u ?? 0) >= MAX_SENDS_PER_HOUR ? c.u_oldest ?? 0 : c.i_oldest ?? 0;
    throw new SendLimit(Math.max(60, Math.ceil(3600 - age)), "hourly", "Too many codes were requested. Try again later.");
  }
  const id = randomUUID(); const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.query("update auth_email_codes set used_at=now() where user_id=$1 and purpose=$2 and used_at is null", [a.userId, a.purpose]);
  await db.query("insert into auth_email_codes(id, user_id, purpose, address, code_hash, ip, expires_at) values ($1,$2,$3,$4,$5,$6, now() + ($7 || ' minutes')::interval)",
    [id, a.userId, a.purpose, a.address, hashCode(id, code), a.ip.slice(0, 64), String(CODE_TTL_MIN)]);
  return { id, code };
}

/** Marks a code that could not be emailed as dead, so it can't be guessed. */
export async function voidEmailCode(db: Sql, id: string) { await db.query("update auth_email_codes set used_at=now() where id=$1 and used_at is null", [id]); }

export type VerifyResult = { ok: true; address: string } | { ok: false; reason: "none" | "wrong"; left?: number };
export async function verifyEmailCode(db: Sql, userId: string, purpose: "login" | "enroll", code: string): Promise<VerifyResult> {
  const [row] = await db.query<{ id: string; code_hash: string; address: string }>(
    "select id, code_hash, address::text address from auth_email_codes where user_id=$1 and purpose=$2 and used_at is null and expires_at > now() and attempts < $3 order by created_at desc limit 1", [userId, purpose, MAX_CODE_ATTEMPTS]);
  if (!row) return { ok: false, reason: "none" };
  const [bumped] = await db.query<{ attempts: number }>("update auth_email_codes set attempts=attempts+1 where id=$1 and used_at is null and attempts < $2 returning attempts", [row.id, MAX_CODE_ATTEMPTS]);
  if (!bumped) return { ok: false, reason: "none" };
  const want = Buffer.from(row.code_hash, "hex"), got = Buffer.from(hashCode(row.id, code), "hex");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, reason: "wrong", left: Math.max(0, MAX_CODE_ATTEMPTS - bumped.attempts) };
  const [used] = await db.query<{ id: string }>("update auth_email_codes set used_at=now() where id=$1 and used_at is null returning id", [row.id]);
  return used ? { ok: true, address: row.address } : { ok: false, reason: "none" };
}

export const maskEmail = (e: string) => { const [l, d] = e.split("@"); return (l.length <= 2 ? l[0] : l.slice(0, 2)) + "••••@" + d; };
