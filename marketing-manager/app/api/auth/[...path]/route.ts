// Auth API: login (password → 2FA / forced password change), refresh rotation, logout, account, 2FA, admin user management.
// Writes only app_users, auth_sessions, auth_recovery_codes and auth_attempts.
import QRCode from "qrcode";
import { appDb } from "../../../../lib/app.ts";
import type { Database } from "../../../../lib/db.ts";
import { COOKIE, ACCESS_TTL, REFRESH_TTL, STEP_TTL, EMAIL_STEP_TTL, clearCookie, cookie, readCookie, verifyJwt, type AccessClaims, type StepClaims } from "../../../../lib/jwt.ts";
import * as A from "../../../../lib/auth-store.ts";
import * as E from "../../../../lib/auth-email.ts";
import { loginMailInfo, sendCodeEmail } from "../../../../lib/login-mail.ts";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };
class HttpError extends Error { constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); } }

const json = (data: unknown, status = 200, cookies: string[] = []) => {
  const h = new Headers({ "Content-Type": "application/json", "Cache-Control": "private, no-store" });
  for (const c of cookies) h.append("Set-Cookie", c);
  return new Response(JSON.stringify(data), { status, headers: h });
};
const ipOf = (r: Request) => (r.headers.get("x-real-ip") || r.headers.get("x-forwarded-for")?.split(",")[0] || "local").trim();
const meta = (r: Request) => ({ ip: ipOf(r), ua: r.headers.get("user-agent") ?? "" });
// mm_rt_hint (no secret) tells the page proxy a refresh cookie exists; the refresh token itself is only sent to /api/auth.
const sessionCookies = (s: { access: string; refresh: string }) => [cookie(COOKIE.access, s.access, ACCESS_TTL), cookie(COOKIE.refresh, s.refresh, REFRESH_TTL, { path: "/api/auth" }), cookie("mm_rt_hint", "1", REFRESH_TTL), clearCookie(COOKIE.step, { path: "/api/auth" })];
const signOutCookies = () => [clearCookie(COOKIE.access), clearCookie(COOKIE.refresh, { path: "/api/auth" }), clearCookie("mm_rt_hint"), clearCookie(COOKIE.step, { path: "/api/auth" })];
const str = (v: unknown, max = 200) => (typeof v === "string" ? v : "").slice(0, max);

async function body(r: Request): Promise<Record<string, unknown>> { try { const t = await r.text(); return t ? JSON.parse(t) : {}; } catch { throw new HttpError(400, "Body must be JSON"); } }

async function current(db: Database, r: Request) {
  const c = verifyJwt<AccessClaims>(readCookie(r.headers.get("cookie"), COOKIE.access), "access");
  if (!c) throw new HttpError(401, "Please sign in again.");
  if (!(await A.sessionActive(db, c.sid))) throw new HttpError(401, "This session was signed out.");
  const u = await A.getUser(db, c.sub);
  if (!u || !u.is_active) throw new HttpError(401, "This account is not active.");
  return { user: u, sid: c.sid };
}
async function admin(db: Database, r: Request) { const s = await current(db, r); if (s.user.role !== "admin") throw new HttpError(403, "Only admins can manage users."); return s; }
function step(r: Request, typ: "mfa" | "pwchange") {
  const c = verifyJwt<StepClaims>(readCookie(r.headers.get("cookie"), COOKIE.step), typ);
  if (!c) throw new HttpError(401, "That step timed out. Please sign in again.", { restart: true });
  return c;
}
function strong(pw: string, username?: string) { const p = A.passwordProblems(pw, { username }); if (p.length) throw new HttpError(400, "Password needs " + p.join(", ") + ".", { problems: p }); }
async function finishLogin(db: Database, r: Request, user: A.User, extra: Record<string, unknown> = {}) {
  await A.clearFailures(db, user.id);
  await db.query("update app_users set last_login_at=now() where id=$1", [user.id]);
  const s = await A.startSession(db, user, meta(r));
  return json({ ok: true, ...extra, user: { id: user.id, username: user.username, role: user.role } }, 200, sessionCookies(s));
}
function publicUser(u: A.User) { const { locked_until, email2fa_address, ...rest } = u; return { ...rest, locked: !!locked_until && new Date(locked_until).getTime() > Date.now() }; }
const lockedFor = (u: { locked_until: string | null }) => u.locked_until ? Math.ceil((new Date(u.locked_until).getTime() - Date.now()) / 60000) : 0;

// ---- email codes ----
type Sent = { sent: boolean; retry_after?: number; error?: string };
/** Emails a code (never throws). Used at sign-in (purpose login) and when turning email codes on (enroll). */
async function emailCode(db: Database, r: Request, u: A.User, purpose: "login" | "enroll", address: string): Promise<Sent> {
  const ip = ipOf(r); let issued: { id: string; code: string };
  try { issued = await E.issueEmailCode(db, { userId: u.id, purpose, address, ip }); }
  catch (e) { if (e instanceof E.SendLimit) return { sent: false, retry_after: e.retryAfter, error: e.message }; throw e; }
  try { await sendCodeEmail(db, { to: address, code: issued.code, purpose, name: u.full_name || u.username }); }
  catch (e) { await E.voidEmailCode(db, issued.id); console.error("code email failed", e instanceof Error ? e.message.replace(/\S+@\S+/g, "<addr>") : "error"); return { sent: false, error: "We couldn't send the email right now. Try again in a minute, or use another method." }; }
  await A.recordAttempt(db, ip, u.username + " [email-code sent]", true);
  return { sent: true, retry_after: E.COOLDOWN_S };
}
async function mfaStep(db: Database, r: Request, u: A.User) {
  const methods = A.mfaMethods(u); const email = methods.includes("email");
  const ttl = email ? EMAIL_STEP_TTL : STEP_TTL;
  const out: Record<string, unknown> = { step: "mfa", methods, email_hint: email ? E.maskEmail(u.email2fa_address!) : null };
  if (email && methods.length === 1) Object.assign(out, await emailCode(db, r, u, "login", u.email2fa_address!));
  return json(out, 200, [cookie(COOKIE.step, A.stepToken("mfa", u.id, ttl), ttl, { path: "/api/auth" })]);
}
const hasAny2fa = (u: { totp_enabled: boolean; email2fa_enabled: boolean }) => u.totp_enabled || u.email2fa_enabled;

async function handle(r: Request, ctx: Ctx): Promise<Response> {
  const path = (await ctx.params).path.join("/");
  const m = r.method.toUpperCase();
  const db = await appDb();
  const route = m + " " + path;

  // ----- login flow -----
  if (route === "POST login") {
    const b = await body(r); const username = str(b.username, 120).trim(); const password = str(b.password, 300);
    const ip = ipOf(r);
    if (await A.ipBlocked(db, ip)) throw new HttpError(429, "Too many failed sign-ins from this network. Wait 15 minutes and try again.");
    if (!username || !password) throw new HttpError(400, "Enter your username and password.");
    const u = await A.findByLogin(db, username);
    if (u && lockedFor(u) > 0) { await A.recordAttempt(db, ip, username, false); throw new HttpError(423, "Too many wrong attempts. This account is locked for " + lockedFor(u) + " more minute" + (lockedFor(u) === 1 ? "" : "s") + ".", { locked: true }); }
    const ok = !!u && u.is_active && A.verifyPassword(password, u.password_hash);
    await A.recordAttempt(db, ip, username, ok);
    if (!u || !ok) {
      if (u) { await A.registerFailure(db, u.id); const left = A.LOCK_AFTER - (u.failed_attempts + 1); if (left <= 0) throw new HttpError(423, "Too many wrong attempts. This account is locked for " + A.LOCK_MINUTES + " minutes.", { locked: true }); }
      throw new HttpError(401, "Wrong username or password.");
    }
    if (u.must_change_password) return json({ step: "change" }, 200, [cookie(COOKIE.step, A.stepToken("pwchange", u.id), STEP_TTL, { path: "/api/auth" })]);
    if (hasAny2fa(u)) return mfaStep(db, r, u);
    return finishLogin(db, r, u);
  }
  if (route === "POST login/change") {
    const c = step(r, "pwchange"); const b = await body(r); const pw = str(b.new_password, 300);
    const u = await A.getUser(db, c.sub); if (!u || !u.is_active) throw new HttpError(401, "This account is not active.", { restart: true });
    const sec = await A.getUserSecret(db, u.id);
    strong(pw, u.username);
    if (A.verifyPassword(pw, sec?.password_hash ?? null)) throw new HttpError(400, "Choose a password different from the temporary one.");
    await db.query("update app_users set password_hash=$2, must_change_password=false, updated_at=now() where id=$1", [u.id, A.hashPassword(pw)]);
    await A.revokeAll(db, u.id);
    if (hasAny2fa(u)) return mfaStep(db, r, u);
    return finishLogin(db, r, { ...u, must_change_password: false });
  }
  if (route === "POST login/2fa/email-send") {
    const c = step(r, "mfa"); const ip = ipOf(r);
    const u = await A.getUser(db, c.sub); if (!u || !u.is_active || !u.email2fa_enabled || !u.email2fa_address) throw new HttpError(401, "Please sign in again.", { restart: true });
    if (lockedFor(u) > 0) throw new HttpError(423, "Too many wrong codes. This account is locked for " + lockedFor(u) + " more minutes.", { locked: true, restart: true });
    if (await A.ipBlocked(db, ip)) throw new HttpError(429, "Too many failed attempts from this network. Wait 15 minutes and try again.");
    const res = await emailCode(db, r, u, "login", u.email2fa_address);
    if (!res.sent && res.retry_after) throw new HttpError(429, res.error!, { retry_after: res.retry_after });
    if (!res.sent) throw new HttpError(502, res.error!);
    return json({ ok: true, sent: true, email_hint: E.maskEmail(u.email2fa_address), retry_after: res.retry_after });
  }
  if (route === "POST login/2fa") {
    const c = step(r, "mfa"); const b = await body(r); const code = str(b.code, 40).trim(); const method = str(b.method, 10);
    const u = await A.getUser(db, c.sub); if (!u || !u.is_active || !hasAny2fa(u)) throw new HttpError(401, "Please sign in again.", { restart: true });
    if (lockedFor(u) > 0) throw new HttpError(423, "Too many wrong codes. This account is locked for " + lockedFor(u) + " more minutes.", { locked: true, restart: true });
    const sec = await A.getUserSecret(db, u.id);
    let ok = false, recovery = false, viaEmail = false, msg = "That code didn't work. Check your authenticator app and try again.";
    const digits = code.replace(/\s/g, "");
    if (/^\d{6}$/.test(digits)) {
      viaEmail = method === "email" || (method !== "totp" && !u.totp_enabled);
      if (viaEmail) {
        msg = "That code didn't match. Check the email and try again.";
        if (u.email2fa_enabled) {
          const v = await E.verifyEmailCode(db, u.id, "login", digits); ok = v.ok;
          if (!v.ok && v.reason === "none") msg = "That code has expired or was already used. Tap “Send a new code”.";
          else if (!v.ok && v.left === 0) msg = "That was the last try for this code. Tap “Send a new code”.";
        }
      } else if (u.totp_enabled && sec?.totp_secret_enc) {
        const s = A.checkTotp(A.openSecret(sec.totp_secret_enc), digits, sec.totp_last_step == null ? null : Number(sec.totp_last_step));
        if (s != null) { ok = true; await db.query("update app_users set totp_last_step=$2 where id=$1", [u.id, s]); }
      }
    } else if (code.length >= 8) { ok = await A.useRecoveryCode(db, u.id, code); recovery = ok; msg = "That recovery code didn't work."; }
    await A.recordAttempt(db, ipOf(r), u.username + (viaEmail ? " [email]" : ""), ok);
    if (!ok) { await A.registerFailure(db, u.id); throw new HttpError(401, msg); }
    return finishLogin(db, r, u, recovery ? { recovery_used: true, recovery_left: await A.recoveryLeft(db, u.id) } : {});
  }

  // ----- session -----
  if (path === "refresh" && (m === "POST" || m === "GET")) {
    const rt = readCookie(r.headers.get("cookie"), COOKIE.refresh);
    const res = rt ? await A.rotateSession(db, rt, meta(r)) : { kind: "invalid" as const };
    if (m === "GET") {
      const next = new URL(r.url).searchParams.get("next") || "/";
      const safe = next.startsWith("/") && !next.startsWith("//") ? next : "/";
      const h = new Headers({ "Cache-Control": "private, no-store" });
      if (res.kind === "ok") { for (const c of sessionCookies(res)) h.append("Set-Cookie", c); h.set("Location", safe); }
      else if (res.kind === "grace") h.set("Location", safe);
      else { for (const c of signOutCookies()) h.append("Set-Cookie", c); h.set("Location", "/login?next=" + encodeURIComponent(safe)); }
      return new Response(null, { status: 303, headers: h });
    }
    if (res.kind === "ok") return json({ ok: true }, 200, sessionCookies(res));
    if (res.kind === "grace") return json({ ok: true, grace: true });
    return json({ error: "Please sign in again." }, 401, signOutCookies());
  }
  if (route === "POST logout") {
    const rt = readCookie(r.headers.get("cookie"), COOKIE.refresh);
    if (rt) await A.revokeByToken(db, rt);
    return json({ ok: true }, 200, signOutCookies());
  }
  if (route === "POST logout-all") { const { user } = await current(db, r); await A.revokeAll(db, user.id); return json({ ok: true }, 200, signOutCookies()); }
  if (route === "GET me") { const { user } = await current(db, r); return json({ ...publicUser(user), email2fa_address: user.email2fa_address, recovery_left: hasAny2fa(user) ? await A.recoveryLeft(db, user.id) : 0 }); }

  // ----- my account -----
  if (route === "POST password") {
    const { user } = await current(db, r); const b = await body(r);
    const sec = await A.getUserSecret(db, user.id);
    if (!A.verifyPassword(str(b.current_password, 300), sec?.password_hash ?? null)) throw new HttpError(400, "Your current password is not right.");
    const pw = str(b.new_password, 300); strong(pw, user.username);
    if (A.verifyPassword(pw, sec?.password_hash ?? null)) throw new HttpError(400, "The new password must be different.");
    await db.query("update app_users set password_hash=$2, must_change_password=false, updated_at=now() where id=$1", [user.id, A.hashPassword(pw)]);
    await A.revokeAll(db, user.id);
    const s = await A.startSession(db, user, meta(r));
    return json({ ok: true, message: "Password changed. Other sessions were signed out." }, 200, sessionCookies(s));
  }
  if (route === "POST 2fa/setup") {
    const { user } = await current(db, r);
    if (user.totp_enabled) throw new HttpError(409, "Two-factor sign-in is already on.");
    const secret = A.newTotpSecret();
    await db.query("update app_users set totp_pending_enc=$2, updated_at=now() where id=$1", [user.id, A.sealSecret(secret)]);
    const url = A.otpauthUrl(secret, user.username);
    const qr = await QRCode.toDataURL(url, { margin: 1, width: 232, errorCorrectionLevel: "M", color: { dark: "#141414", light: "#FFFFFF" } });
    return json({ secret: secret.replace(/(.{4})/g, "$1 ").trim(), otpauth: url, qr });
  }
  if (route === "POST 2fa/enable") {
    const { user } = await current(db, r); const b = await body(r);
    const sec = await A.getUserSecret(db, user.id);
    if (!sec?.totp_pending_enc) throw new HttpError(409, "Start the set-up again.");
    const secret = A.openSecret(sec.totp_pending_enc);
    const s = A.checkTotp(secret, str(b.code, 12).replace(/\s/g, ""));
    if (s == null) throw new HttpError(400, "That code didn't match. Make sure the phone's time is set automatically and try the newest code.");
    await db.query("update app_users set totp_secret_enc=totp_pending_enc, totp_pending_enc=null, totp_enabled=true, totp_last_step=$2, updated_at=now() where id=$1", [user.id, s]);
    const codes = await A.newRecoveryCodes(db, user.id);
    return json({ ok: true, recovery_codes: codes });
  }
  if (route === "POST 2fa/disable") {
    const { user } = await current(db, r); const b = await body(r);
    const sec = await A.getUserSecret(db, user.id);
    if (!user.totp_enabled || !sec?.totp_secret_enc) throw new HttpError(409, "Two-factor sign-in is not on.");
    if (!A.verifyPassword(str(b.password, 300), sec.password_hash)) throw new HttpError(400, "Your password is not right.");
    const code = str(b.code, 40).replace(/\s/g, "");
    const ok = /^\d{6}$/.test(code) ? A.checkTotp(A.openSecret(sec.totp_secret_enc), code, sec.totp_last_step == null ? null : Number(sec.totp_last_step)) != null : await A.useRecoveryCode(db, user.id, code);
    if (!ok) throw new HttpError(400, "That code didn't work.");
    await db.query("update app_users set totp_enabled=false, totp_secret_enc=null, totp_pending_enc=null, totp_last_step=null, updated_at=now() where id=$1", [user.id]);
    if (!user.email2fa_enabled) await db.query("delete from auth_recovery_codes where user_id=$1", [user.id]);
    return json({ ok: true });
  }
  if (route === "POST 2fa/recovery-codes") {
    const { user } = await current(db, r); const b = await body(r);
    const sec = await A.getUserSecret(db, user.id);
    if (!hasAny2fa(user)) throw new HttpError(409, "Turn on two-factor sign-in first.");
    if (!A.verifyPassword(str(b.password, 300), sec?.password_hash ?? null)) throw new HttpError(400, "Your password is not right.");
    return json({ ok: true, recovery_codes: await A.newRecoveryCodes(db, user.id) });
  }

  // ----- email codes (second 2FA method) -----
  if (route === "POST email2fa/start") {
    const { user } = await current(db, r); const b = await body(r);
    if (user.email2fa_enabled) throw new HttpError(409, "Email codes are already on. Turn them off first to use a different address.");
    const address = str(b.address, 200).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new HttpError(400, "That email doesn't look right.");
    const res = await emailCode(db, r, user, "enroll", address);
    if (!res.sent && res.retry_after) throw new HttpError(429, res.error!, { retry_after: res.retry_after });
    if (!res.sent) throw new HttpError(502, res.error!);
    return json({ ok: true, sent: true, retry_after: res.retry_after });
  }
  if (route === "POST email2fa/enable") {
    const { user } = await current(db, r); const b = await body(r);
    if (user.email2fa_enabled) throw new HttpError(409, "Email codes are already on.");
    const v = await E.verifyEmailCode(db, user.id, "enroll", str(b.code, 12).replace(/\s/g, ""));
    await A.recordAttempt(db, ipOf(r), user.username + " [email-enroll]", v.ok);
    if (!v.ok) throw new HttpError(400, v.reason === "none" ? "That code has expired or was already used. Send a new one." : "That code didn't match. Check the email and try again.");
    await db.query("update app_users set email2fa_enabled=true, email2fa_address=$2, updated_at=now() where id=$1", [user.id, v.address]);
    await db.query("delete from auth_email_codes where user_id=$1 and purpose='enroll'", [user.id]);
    const codes = user.totp_enabled ? null : await A.newRecoveryCodes(db, user.id);
    return json({ ok: true, recovery_codes: codes });
  }
  if (route === "POST email2fa/disable") {
    const { user } = await current(db, r); const b = await body(r);
    if (!user.email2fa_enabled) throw new HttpError(409, "Email codes are not on.");
    const sec = await A.getUserSecret(db, user.id);
    if (!A.verifyPassword(str(b.password, 300), sec?.password_hash ?? null)) throw new HttpError(400, "Your password is not right.");
    await db.query("update app_users set email2fa_enabled=false, email2fa_address=null, updated_at=now() where id=$1", [user.id]);
    await db.query("delete from auth_email_codes where user_id=$1", [user.id]);
    if (!user.totp_enabled) await db.query("delete from auth_recovery_codes where user_id=$1", [user.id]);
    return json({ ok: true });
  }
  if (route === "GET login-mail") { await admin(db, r); return json(await loginMailInfo(db)); }

  // ----- admin: users -----
  if (route === "GET users") { await admin(db, r); return json((await A.listUsers(db)).map(publicUser)); }
  if (route === "POST users") {
    await admin(db, r); const b = await body(r);
    const username = str(b.username, 60).trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new HttpError(400, "Username: 3–40 letters, numbers, dots, dashes or underscores.");
    const role = str(b.role, 20) || "member"; if (!(A.ROLES as readonly string[]).includes(role)) throw new HttpError(400, "Role must be admin or member.");
    const email = str(b.email, 200).trim(); if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "That email doesn't look right.");
    const pw = str(b.temp_password, 300); strong(pw, username);
    if (await A.findByLogin(db, username) || (email && await A.findByLogin(db, email))) throw new HttpError(409, "That username or email is already used.");
    const u = await A.createUser(db, { username, full_name: str(b.full_name, 120), email: email || null, role, password: pw, must_change: true });
    return json(publicUser(u), 201);
  }
  const um = /^users\/([0-9a-f-]{36})(?:\/(reset-password|reset-2fa))?$/i.exec(path);
  if (um) {
    const me = await admin(db, r); const id = um[1]; const action = um[2];
    const target = await A.getUser(db, id); if (!target || !target.username) throw new HttpError(404, "User not found.");
    if (m === "PATCH" && !action) {
      const b = await body(r);
      if (b.role !== undefined) {
        const role = str(b.role, 20); if (!(A.ROLES as readonly string[]).includes(role)) throw new HttpError(400, "Role must be admin or member.");
        if (target.role === "admin" && role !== "admin" && (await A.countAdmins(db, id)) === 0) throw new HttpError(409, "Keep at least one active admin.");
        await db.query("update app_users set role=$2, updated_at=now() where id=$1", [id, role]);
      }
      if (b.is_active !== undefined) {
        const active = !!b.is_active;
        if (!active && id === me.user.id) throw new HttpError(409, "You can't deactivate your own account.");
        if (!active && target.role === "admin" && (await A.countAdmins(db, id)) === 0) throw new HttpError(409, "Keep at least one active admin.");
        await db.query("update app_users set is_active=$2, updated_at=now() where id=$1", [id, active]);
        if (!active) await A.revokeAll(db, id);
      }
      if (b.full_name !== undefined || b.email !== undefined) await db.query("update app_users set full_name=coalesce($2, full_name), email=coalesce($3, email), updated_at=now() where id=$1", [id, b.full_name === undefined ? null : str(b.full_name, 120) || null, b.email === undefined ? null : str(b.email, 200) || null]);
      return json(publicUser((await A.getUser(db, id))!));
    }
    if (m === "POST" && action === "reset-password") {
      const b = await body(r); const pw = str(b.temp_password, 300); strong(pw, target.username);
      await db.query("update app_users set password_hash=$2, must_change_password=true, failed_attempts=0, locked_until=null, updated_at=now() where id=$1", [id, A.hashPassword(pw)]);
      await A.revokeAll(db, id);
      return json({ ok: true });
    }
    if (m === "POST" && action === "reset-2fa") {
      await db.query("update app_users set totp_enabled=false, totp_secret_enc=null, totp_pending_enc=null, totp_last_step=null, email2fa_enabled=false, email2fa_address=null, updated_at=now() where id=$1", [id]);
      await db.query("delete from auth_email_codes where user_id=$1", [id]);
      await db.query("delete from auth_recovery_codes where user_id=$1", [id]);
      await A.revokeAll(db, id);
      return json({ ok: true });
    }
    if (m === "DELETE" && !action) {
      if (id === me.user.id) throw new HttpError(409, "You can't delete your own account.");
      if (target.role === "admin" && (await A.countAdmins(db, id)) === 0) throw new HttpError(409, "Keep at least one active admin.");
      try { await db.query("delete from app_users where id=$1", [id]); } catch { throw new HttpError(409, "This user is linked to other records; deactivate them instead."); }
      return json({ ok: true });
    }
  }
  throw new HttpError(404, "Not found");
}

async function run(r: Request, ctx: Ctx) {
  try { return await handle(r, ctx); }
  catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status, e.status === 401 && !e.extra.restart && e.message.startsWith("Please sign in") ? signOutCookies() : []);
    console.error("auth error", e instanceof Error ? e.message : e);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
export const GET = run, POST = run, PATCH = run, DELETE = run;
