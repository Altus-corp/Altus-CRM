"use client";
import { mmHref } from "@mm/lib/base";
// Settings → Users (admins) and Settings → My account (everyone): password, 2FA, sessions.
import { useEffect, useState } from "react";
import { ist } from "@mm/lib/client";
import { authPost } from "@mm/lib/auth-client";
import { Avatar, useMe } from "@mm/components/shell";
import { Icon } from "@mm/components/ui";

type U = { id: string; username: string; full_name: string | null; email: string | null; role: string; is_active: boolean; must_change_password: boolean; totp_enabled: boolean; email2fa_enabled: boolean; email2fa_address?: string; created_at: string; updated_at: string | null; last_login_at: string | null; locked: boolean; recovery_left?: number };

const RULES: [string, (p: string) => boolean][] = [
  ["12+ characters", (p) => p.length >= 12], ["Upper & lower case", (p) => /[a-z]/.test(p) && /[A-Z]/.test(p)], ["A number", (p) => /\d/.test(p)], ["A symbol", (p) => /[^A-Za-z0-9]/.test(p)],
];
export function PasswordRules({ pw }: { pw: string }) {
  return <div className="auth-rules">{RULES.map(([l, f]) => <span key={l} className={f(pw) ? "ok" : ""}><Icon name={f(pw) ? "check" : "x"} size={12} />{l}</span>)}</div>;
}
export const strongEnough = (p: string) => RULES.every(([, f]) => f(p));
function suggest() { const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; const s = "!@#$%&*?"; const r = crypto.getRandomValues(new Uint32Array(16)); let out = Array.from(r.slice(0, 13), (x) => a[x % a.length]).join(""); out += s[r[13] % s.length] + String(r[14] % 10) + "a" + "Z"; return out; }

function Field({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return <label className="rd-form-row"><span className="rd-form-label"><b>{label}</b>{help && <small>{help}</small>}</span><span className="rd-form-input">{children}</span></label>;
}

// ---------------- Users (admin) ----------------
export function UsersPanel() {
  const me = useMe();
  const [users, setUsers] = useState<U[]>(); const [err, setErr] = useState<string>(); const [msg, setMsg] = useState<string>();
  const [form, setForm] = useState({ username: "", full_name: "", email: "", role: "member", temp_password: "" });
  const [reset, setReset] = useState<{ id: string; pw: string } | null>(null);
  const [lm, setLm] = useState<{ configured: boolean; email?: string; host?: string; port?: number; has_secret?: boolean }>();
  const load = async () => { try { setUsers(await authPost<U[]>("users", undefined, "GET")); setErr(undefined); } catch (e) { setErr((e as Error).message); } };
  useEffect(() => { void load(); void authPost<typeof lm>("login-mail", undefined, "GET").then(setLm).catch(() => {}); }, []);
  const act = async (fn: () => Promise<unknown>, ok: string) => { setMsg(undefined); setErr(undefined); try { await fn(); setMsg(ok); await load(); } catch (e) { setErr((e as Error).message); } };
  const create = () => act(async () => { await authPost("users", form); setForm({ username: "", full_name: "", email: "", role: "member", temp_password: "" }); }, "User created. Share the temporary password privately; they'll set their own on first sign-in.");
  return <div className="stack">
    <div className="card stack">
      <div className="row between"><h3 style={{ margin: 0 }}>Sign-in code email</h3><span className="pill">read-only</span></div>
      {lm?.configured
        ? <p className="small">Codes are emailed from <b>{lm.email}</b> over SMTP ({lm.host}:{lm.port}). This is a separate path from campaigns: it isn&apos;t queued, logged or counted against any daily cap. {lm.has_secret ? "" : <b>No stored app password for this mailbox, so codes can&apos;t be sent.</b>}</p>
        : <p className="small">No mailbox is set up for sign-in codes.</p>}
    </div>
    <div className="card rd-form">
      <div className="rd-form-head"><div><h3>Add a user</h3><p className="small muted">Each person gets their own sign-in. You set a temporary password; they must change it the first time they sign in.</p></div></div>
      <section className="rd-form-section">
        <Field label="Username" help="Letters, numbers, dots or dashes"><input className="input" value={form.username} autoComplete="off" onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })} placeholder="e.g. priya" /></Field>
        <Field label="Full name"><input className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} placeholder="e.g. Priya Shah" /></Field>
        <Field label="Email" help="Optional; can also be used to sign in"><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Role" help="Admins can manage users"><select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="member">Member</option><option value="admin">Admin</option></select></Field>
        <Field label="Temporary password">
          <span className="stack" style={{ gap: 6, width: "100%" }}>
            <span className="row" style={{ flexWrap: "nowrap" }}><input className="input mono" value={form.temp_password} autoComplete="new-password" onChange={(e) => setForm({ ...form, temp_password: e.target.value })} /><button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, temp_password: suggest() })}>Generate</button></span>
            <PasswordRules pw={form.temp_password} />
          </span>
        </Field>
      </section>
      {err && <div className="notice red">{err}</div>}{msg && <div className="notice green">{msg}</div>}
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}><button className="btn btn-primary" disabled={!form.username || !strongEnough(form.temp_password)} onClick={create}><Icon name="plus" size={13} /> Create user</button></div>
    </div>
    <div className="card stack">
      <h3>People with access</h3>
      <table className="list-table"><thead><tr><th>User</th><th>Role</th><th>Status</th><th>2FA</th><th>Last sign-in</th><th /></tr></thead>
        <tbody>{(users ?? []).map((u) => <tr key={u.id}>
          <td><div className="row" style={{ flexWrap: "nowrap", gap: 10 }}><Avatar name={u.full_name || u.username} /><div><b>{u.full_name || u.username}</b>{u.id === me?.id && <span className="pill pill-gold" style={{ marginLeft: 6 }}>you</span>}<br /><span className="small muted">{u.username}{u.email ? " · " + u.email : ""}</span><br /><span className="mono small muted" title="User ID">{u.id}</span></div></div></td>
          <td><select className="input" style={{ width: 110 }} value={u.role} disabled={u.id === me?.id} onChange={(e) => act(() => authPost("users/" + u.id, { role: e.target.value }, "PATCH"), "Role updated.")}><option value="member">Member</option><option value="admin">Admin</option></select></td>
          <td>{u.is_active ? <span className="pill pill-green">active</span> : <span className="pill pill-red">deactivated</span>}{u.locked && <span className="pill pill-amber" style={{ marginLeft: 4 }}>locked</span>}{u.must_change_password && <span className="pill pill-gold" style={{ marginLeft: 4 }}>must change password</span>}</td>
          <td>{u.totp_enabled || u.email2fa_enabled ? <>{u.totp_enabled && <span className="pill pill-green">app</span>}{u.email2fa_enabled && <span className="pill pill-green" style={{ marginLeft: u.totp_enabled ? 4 : 0 }}>email</span>}</> : <span className="pill">off</span>}</td>
          <td className="small">{ist(u.last_login_at)}</td>
          <td><div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
            <button className="btn btn-sm" onClick={() => setReset({ id: u.id, pw: suggest() })}>Reset password</button>
            {(u.totp_enabled || u.email2fa_enabled) && <button className="btn btn-sm" onClick={() => confirm("Turn off 2FA for " + u.username + "? They'll sign in with just their password until they set it up again.") && act(() => authPost("users/" + u.id + "/reset-2fa"), "2FA reset.")}>Reset 2FA</button>}
            {u.id !== me?.id && (u.is_active
              ? <button className="btn btn-sm btn-danger" onClick={() => confirm("Deactivate " + u.username + "? They're signed out everywhere.") && act(() => authPost("users/" + u.id, { is_active: false }, "PATCH"), "User deactivated.")}>Deactivate</button>
              : <button className="btn btn-sm btn-gold" onClick={() => act(() => authPost("users/" + u.id, { is_active: true }, "PATCH"), "User reactivated.")}>Reactivate</button>)}
          </div>
          {reset?.id === u.id && <div className="stack" style={{ marginTop: 8, gap: 6 }}>
            <span className="row" style={{ flexWrap: "nowrap" }}><input className="input mono" value={reset.pw} onChange={(e) => setReset({ ...reset, pw: e.target.value })} /><button className="btn btn-sm btn-primary" disabled={!strongEnough(reset.pw)} onClick={() => act(async () => { await authPost("users/" + u.id + "/reset-password", { temp_password: reset.pw }); setReset(null); }, "Password reset. They must change it at next sign-in, and were signed out everywhere.")}>Set</button><button className="btn btn-sm" onClick={() => setReset(null)}>Cancel</button></span>
            <PasswordRules pw={reset.pw} /></div>}
          </td></tr>)}</tbody></table>
      {users?.length === 0 && <div className="empty">No users yet.</div>}
    </div>
  </div>;
}

// ---------------- My account ----------------
export function AccountPanel() {
  const [me, setMe] = useState<U>(); const load = async () => setMe(await authPost<U>("me", undefined, "GET"));
  useEffect(() => { void load().catch(() => {}); }, []);
  const [pw, setPw] = useState({ current_password: "", new_password: "", confirm: "" }); const [pwMsg, setPwMsg] = useState<{ ok: boolean; t: string }>();
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null); const [code, setCode] = useState(""); const [codes, setCodes] = useState<string[] | null>(null);
  const [emAddr, setEmAddr] = useState(""); const [emSent, setEmSent] = useState(false); const [emCode, setEmCode] = useState(""); const [em, setEm] = useState<{ ok: boolean; t: string }>(); const [emCodes, setEmCodes] = useState<string[] | null>(null); const [emDis, setEmDis] = useState(false); const [emPw, setEmPw] = useState("");
  const emStart = async () => { setEm(undefined); try { await authPost("email2fa/start", { address: emAddr.trim() }); setEmSent(true); setEmCode(""); setEm({ ok: true, t: "Code sent to " + emAddr.trim() + ". Check your inbox (and spam)." }); } catch (e) { setEm({ ok: false, t: (e as Error).message }); } };
  const emEnable = async () => { try { const r = await authPost<{ recovery_codes: string[] | null }>("email2fa/enable", { code: emCode }); setEmCodes(r.recovery_codes); setEmSent(false); setEmCode(""); setEm({ ok: true, t: "Email codes are on." }); await load(); } catch (e) { setEm({ ok: false, t: (e as Error).message }); } };
  const emDisable = async () => { try { await authPost("email2fa/disable", { password: emPw }); setEmDis(false); setEmPw(""); setEmCodes(null); setEm({ ok: true, t: "Email codes are off." }); await load(); } catch (e) { setEm({ ok: false, t: (e as Error).message }); } };
  const [fa, setFa] = useState<{ ok: boolean; t: string }>(); const [dis, setDis] = useState({ password: "", code: "" }); const [showDis, setShowDis] = useState(false);
  const changePw = async () => { setPwMsg(undefined); try { const r = await authPost<{ message: string }>("password", pw); setPw({ current_password: "", new_password: "", confirm: "" }); setPwMsg({ ok: true, t: r.message }); } catch (e) { setPwMsg({ ok: false, t: (e as Error).message }); } };
  const start = async () => { setFa(undefined); setCodes(null); try { setSetup(await authPost("2fa/setup")); setCode(""); } catch (e) { setFa({ ok: false, t: (e as Error).message }); } };
  const enable = async () => { try { const r = await authPost<{ recovery_codes: string[] }>("2fa/enable", { code }); setCodes(r.recovery_codes); setSetup(null); setFa({ ok: true, t: "Two-factor sign-in is on." }); await load(); } catch (e) { setFa({ ok: false, t: (e as Error).message }); } };
  const disable = async () => { try { await authPost("2fa/disable", dis); setDis({ password: "", code: "" }); setShowDis(false); setCodes(null); setFa({ ok: true, t: "Two-factor sign-in is off." }); await load(); } catch (e) { setFa({ ok: false, t: (e as Error).message }); } };
  const signOutAll = async () => { if (!confirm("Sign out of every browser and device, including this one?")) return; await authPost("logout-all"); window.location.assign(mmHref("/login")); };
  if (!me) return <div className="card"><div className="empty">Loading…</div></div>;
  return <div className="stack">
    <div className="card rd-form">
      <div className="rd-form-head"><div className="row" style={{ gap: 12, flexWrap: "nowrap" }}><Avatar name={me.full_name || me.username} /><div><h3 style={{ margin: 0 }}>{me.full_name || me.username}</h3><p className="small muted" style={{ margin: 0 }}>{me.username} · {me.role}{me.email ? " · " + me.email : ""} · last sign-in {ist(me.last_login_at)}</p></div></div>
        <button className="btn btn-sm" onClick={signOutAll}><Icon name="logout" size={13} /> Sign out everywhere</button></div>
    </div>
    <div className="card rd-form">
      <div className="rd-form-head"><div><h3>Change password</h3><p className="small muted">You need your current password. Changing it signs out your other sessions.</p></div></div>
      <section className="rd-form-section">
        <Field label="Current password"><input className="input" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
        <Field label="New password"><span className="stack" style={{ gap: 6, width: "100%" }}><input className="input" type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /><PasswordRules pw={pw.new_password} /></span></Field>
        <Field label="Repeat new password"><input className="input" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
      </section>
      {pw.confirm && pw.confirm !== pw.new_password && <div className="notice red">The two new passwords don&apos;t match.</div>}
      {pwMsg && <div className={"notice " + (pwMsg.ok ? "green" : "red")}>{pwMsg.t}</div>}
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}><button className="btn btn-primary" disabled={!pw.current_password || !strongEnough(pw.new_password) || pw.new_password !== pw.confirm} onClick={changePw}>Change password</button></div>
    </div>
    <div className="card rd-form">
      <div className="rd-form-head"><div><h3>Authenticator app (2FA) {me.totp_enabled ? <span className="pill pill-green">on</span> : <span className="pill pill-amber">off</span>}</h3><p className="small muted">After your password, you also type a 6-digit code from Google Authenticator, Authy or a similar app on your phone.</p></div></div>
      {fa && <div className={"notice " + (fa.ok ? "green" : "red")}>{fa.t}</div>}
      {!me.totp_enabled && !setup && !codes && <div><button className="btn btn-primary" onClick={start}><Icon name="shield" size={13} /> Set up 2FA</button></div>}
      {setup && <div className="auth-setup">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qr} alt="QR code for your authenticator app" width={196} height={196} />
        <div className="stack" style={{ gap: 10 }}>
          <div><b>1.</b> Open your authenticator app and scan this QR code.</div>
          <div className="small muted">Can&apos;t scan? Add an account manually with this key (time-based):<br /><span className="mono auth-key">{setup.secret}</span></div>
          <div><b>2.</b> Type the 6-digit code it shows.</div>
          <div className="row" style={{ flexWrap: "nowrap" }}><input className="input mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" style={{ maxWidth: 160, letterSpacing: 4 }} /><button className="btn btn-primary" disabled={code.length !== 6} onClick={enable}>Turn on</button><button className="btn" onClick={() => setSetup(null)}>Cancel</button></div>
        </div></div>}
      {codes && <div className="notice">
        <b>Save these recovery codes now. They won&apos;t be shown again.</b> Each one works once if you lose your phone.
        <div className="auth-codes mono">{codes.map((c) => <span key={c}>{c}</span>)}</div>
        <div className="row"><button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(codes.join("\n"))}>Copy</button><button className="btn btn-sm" onClick={() => setCodes(null)}>I&apos;ve saved them</button></div>
      </div>}
      {me.totp_enabled && !codes && <div className="stack">
        <p className="small">Recovery codes left: <b>{me.recovery_left ?? 0}</b></p>
        {!showDis ? <div><button className="btn btn-sm btn-danger" onClick={() => setShowDis(true)}>Turn off 2FA</button></div> : <section className="rd-form-section">
          <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={dis.password} onChange={(e) => setDis({ ...dis, password: e.target.value })} /></Field>
          <Field label="Code" help="From your app, or a recovery code"><input className="input mono" value={dis.code} onChange={(e) => setDis({ ...dis, code: e.target.value })} /></Field>
          <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={() => setShowDis(false)}>Cancel</button><button className="btn btn-danger" disabled={!dis.password || !dis.code} onClick={disable}>Turn off 2FA</button></div>
        </section>}
      </div>}
    </div>
    <div className="card rd-form">
      <div className="rd-form-head"><div><h3>Email codes (2FA) {me.email2fa_enabled ? <span className="pill pill-green">on</span> : <span className="pill pill-amber">off</span>}</h3><p className="small muted">A second way to sign in. If you can&apos;t use your authenticator app, we email a 6-digit code instead. Each code works once and expires in 10 minutes.</p></div></div>
      {em && <div className={"notice " + (em.ok ? "green" : "red")}>{em.t}</div>}
      {!me.email2fa_enabled && !emSent && <section className="rd-form-section">
        <Field label="Email address" help="We'll send a code here to confirm it"><input className="input" type="email" autoComplete="email" placeholder="you@example.com" value={emAddr} onChange={(e) => setEmAddr(e.target.value)} /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn btn-primary" disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emAddr.trim())} onClick={emStart}><Icon name="mail" size={13} /> Send code</button></div>
      </section>}
      {!me.email2fa_enabled && emSent && <section className="rd-form-section">
        <Field label="6-digit code" help={"Sent to " + emAddr.trim()}><input className="input mono" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={emCode} onChange={(e) => setEmCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" style={{ maxWidth: 160, letterSpacing: 4 }} /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={() => { setEmSent(false); setEmCode(""); setEm(undefined); }}>Use another address</button><button className="btn" onClick={emStart}>Send a new code</button><button className="btn btn-primary" disabled={emCode.length !== 6} onClick={emEnable}>Verify and turn on</button></div>
      </section>}
      {emCodes && <div className="notice">
        <b>Save these recovery codes now. They won&apos;t be shown again.</b> Each one works once if you lose access to your email and your phone.
        <div className="auth-codes mono">{emCodes.map((c) => <span key={c}>{c}</span>)}</div>
        <div className="row"><button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(emCodes.join("\n"))}>Copy</button><button className="btn btn-sm" onClick={() => setEmCodes(null)}>I&apos;ve saved them</button></div>
      </div>}
      {me.email2fa_enabled && <div className="stack">
        <p className="small">Codes go to <b>{me.email2fa_address}</b>. Recovery codes left: <b>{me.recovery_left ?? 0}</b></p>
        {!emDis ? <div><button className="btn btn-sm btn-danger" onClick={() => setEmDis(true)}>Turn off email codes</button></div> : <section className="rd-form-section">
          <Field label="Password" help="Needed to turn this off"><input className="input" type="password" autoComplete="current-password" value={emPw} onChange={(e) => setEmPw(e.target.value)} /></Field>
          <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={() => { setEmDis(false); setEmPw(""); }}>Cancel</button><button className="btn btn-danger" disabled={!emPw} onClick={emDisable}>Turn off email codes</button></div>
        </section>}
      </div>}
    </div>
  </div>;
}
