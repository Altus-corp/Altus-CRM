"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "@mm/lib/nav";
import { authPost } from "@mm/lib/auth-client";
import { Icon } from "@mm/components/ui";
import { PasswordRules, strongEnough } from "@mm/components/auth-settings";

type Step = "password" | "mfa" | "change";

function Particles() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!; const ctx = c.getContext("2d")!; let raf = 0; let w = 0, h = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => { w = c.clientWidth; h = c.clientHeight; c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    resize(); window.addEventListener("resize", resize);
    const N = Math.round(Math.min(70, (w * h) / 22000));
    const pts = Array.from({ length: N }, () => ({ x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - .5) * .25, vy: (Math.random() - .5) * .25, r: Math.random() * 1.8 + .6, g: Math.random() < .35 }));
    const mouse = { x: -999, y: -999 }; const mm = (e: PointerEvent) => { mouse.x = e.clientX; mouse.y = e.clientY; }; window.addEventListener("pointermove", mm);
    const draw = () => {
      const dark = document.documentElement.dataset.theme === "dark";
      ctx.clearRect(0, 0, w, h);
      for (const p of pts) {
        if (!reduce) { p.x += p.vx; p.y += p.vy; if (p.x < 0 || p.x > w) p.vx *= -1; if (p.y < 0 || p.y > h) p.vy *= -1; const dx = p.x - mouse.x, dy = p.y - mouse.y, d = Math.hypot(dx, dy); if (d < 120) { p.x += dx / d * .6; p.y += dy / d * .6; } }
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fillStyle = p.g ? "rgba(201,162,39,.75)" : dark ? "rgba(120,190,150,.55)" : "rgba(31,107,69,.45)"; ctx.fill();
      }
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i], b = pts[j], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < 130) { ctx.strokeStyle = (dark ? "rgba(201,162,39," : "rgba(31,107,69,") + (0.16 * (1 - d / 130)).toFixed(3) + ")"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
      }
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); window.removeEventListener("pointermove", mm); };
  }, []);
  return <canvas ref={ref} className="auth-particles" aria-hidden />;
}

function CodeBoxes({ value, onChange, onDone, disabled }: { value: string; onChange: (v: string) => void; onDone: (v: string) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => { refs.current[0]?.focus(); }, []);
  const set = (i: number, d: string) => {
    const digits = d.replace(/\D/g, "");
    if (digits.length > 1) { const v = (value.slice(0, i) + digits).slice(0, 6); onChange(v); refs.current[Math.min(v.length, 5)]?.focus(); if (v.length === 6) onDone(v); return; }
    const arr = value.padEnd(6, " ").split(""); arr[i] = digits || " "; const v = arr.join("").replace(/\s+$/, ""); onChange(v);
    if (digits && i < 5) refs.current[i + 1]?.focus();
    if (v.replace(/\s/g, "").length === 6 && !v.includes(" ")) onDone(v);
  };
  return <div className="auth-code" role="group" aria-label="6-digit code">
    {Array.from({ length: 6 }, (_, i) => <input key={i} ref={(el) => { refs.current[i] = el; }} inputMode="numeric" autoComplete={i === 0 ? "one-time-code" : "off"} aria-label={"Digit " + (i + 1)} disabled={disabled}
      value={value[i]?.trim() ?? ""} maxLength={6} onChange={(e) => set(i, e.target.value)}
      onKeyDown={(e) => { if (e.key === "Backspace" && !value[i]?.trim() && i > 0) refs.current[i - 1]?.focus(); if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus(); if (e.key === "ArrowRight" && i < 5) refs.current[i + 1]?.focus(); }}
      onFocus={(e) => e.target.select()} className={value[i]?.trim() ? "filled" : ""} />)}
  </div>;
}

export function LoginScreen() {
  const sp = useSearchParams();
  const [step, setStep] = useState<Step>("password");
  const [username, setUsername] = useState(""); const [password, setPassword] = useState(""); const [show, setShow] = useState(false);
  const [code, setCode] = useState(""); const [rcode, setRcode] = useState("");
  const [methods, setMethods] = useState<string[]>([]); const [method, setMethod] = useState<"totp" | "email" | "recovery" | null>("totp"); const [hint, setHint] = useState(""); const [sent, setSent] = useState(false); const [wait, setWait] = useState(0);
  const [npw, setNpw] = useState(""); const [npw2, setNpw2] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string>(); const [shake, setShake] = useState(0); const [done, setDone] = useState(false);
  const [dark, setDark] = useState(false);
  useEffect(() => { setDark(document.documentElement.dataset.theme === "dark"); }, []);
  const toggle = () => { const n = !dark; setDark(n); if (n) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme; try { localStorage.setItem("mm.theme", n ? "dark" : "light"); } catch { /* ignore */ } };
  const next = () => { const n = sp.get("next"); return n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/login") ? n : "/"; };
  const fail = (e: unknown) => { const x = e as Error & { data?: { restart?: boolean } }; setErr(x.message); setShake((s) => s + 1); if (x.data?.restart) { setStep("password"); setPassword(""); setCode(""); } };
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);
  const after = (r: { ok?: boolean; step?: Step; recovery_used?: boolean; recovery_left?: number; methods?: string[]; email_hint?: string; sent?: boolean; retry_after?: number; error?: string }) => {
    if (r.step === "mfa") {
      const m = r.methods?.length ? r.methods : ["totp"]; setMethods(m); setHint(r.email_hint ?? ""); setCode(""); setRcode(""); setSent(!!r.sent); setWait(r.retry_after ?? 0);
      setMethod(m.length > 1 ? null : (m[0] as "totp" | "email")); setErr(r.sent === false && r.error ? r.error : undefined); setStep("mfa"); return;
    }
    if (r.step) { setErr(undefined); setStep(r.step); return; }
    setDone(true); setTimeout(() => window.location.assign(next() + (r.recovery_used ? (next().includes("?") ? "&" : "?") + "recovery_left=" + r.recovery_left : "")), 650);
  };
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(undefined); try { after(await fn() as never); } catch (e) { fail(e); } finally { setBusy(false); } };
  const signIn = (e: React.FormEvent) => { e.preventDefault(); void run(() => authPost("login", { username, password })); };
  const verify = (c?: string) => { const rec = method === "recovery"; const v = rec ? rcode : (c ?? code); if (!rec && v.length !== 6) return; void run(async () => { try { return await authPost("login/2fa", { code: v, method: rec ? undefined : method }); } catch (e) { setCode(""); throw e; } }); };
  const sendEmail = async () => { setBusy(true); setErr(undefined); try { const r = await authPost<{ retry_after?: number }>("login/2fa/email-send", {}); setSent(true); setWait(r.retry_after ?? 60); return true; } catch (e) { const x = e as Error & { data?: { retry_after?: number } }; if (x.data?.retry_after) setWait(Math.min(x.data.retry_after, 3600)); fail(e); return false; } finally { setBusy(false); } };
  const chooseEmail = async () => { setMethod("email"); setCode(""); setErr(undefined); if (!sent || wait === 0) await sendEmail(); };
  const switchTo = (m: "totp" | "email" | "recovery") => { setErr(undefined); setCode(""); setRcode(""); if (m === "email") void chooseEmail(); else setMethod(m); };
  const change = (e: React.FormEvent) => { e.preventDefault(); void run(() => authPost("login/change", { new_password: npw })); };
  const idx = { password: 0, mfa: 1, change: 1 }[step];

  return <div className="auth-root">
    <div className="auth-bg" aria-hidden><span className="blob b1" /><span className="blob b2" /><span className="blob b3" /></div>
    <Particles />
    <button type="button" className="auth-theme" onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}><Icon name={dark ? "sun" : "moon"} size={18} /></button>
    <main className="auth-wrap">
      <section className="auth-brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <div className="auth-logo"><img src="/marketing-manager/altus-logo.png" alt="Altus Corp" /></div>
        <h1>Marketing <span>Manager</span></h1>
        <p>Campaigns, contacts, opens and replies for Altus Corp, all in one place.</p>
        <ul className="auth-points">
          <li style={{ animationDelay: ".15s" }}><Icon name="mail" size={16} /> Every campaign and follow-up, live from Kartik</li>
          <li style={{ animationDelay: ".3s" }}><Icon name="chart" size={16} /> Opens, clicks and replies as they happen</li>
          <li style={{ animationDelay: ".45s" }}><Icon name="shield" size={16} /> Private sign-in with two-factor protection</li>
        </ul>
      </section>
      <section className={"auth-card" + (done ? " done" : "") + (shake ? (shake % 2 ? " shake-a" : " shake-b") : "")}>
        <div className="auth-progress"><span className={idx >= 0 ? "on" : ""} /><span className={idx >= 1 ? "on" : ""} /></div>
        <div className="auth-steps" style={{ transform: "translateX(" + (-idx * 100) + "%)" }}>
          <form className="auth-step" onSubmit={signIn} aria-hidden={step !== "password"}>
            <h2>Welcome back</h2><p className="auth-sub">Sign in to your workspace.</p>
            <label className="auth-field"><span>Username or email</span>
              <div className="auth-input"><Icon name="user" size={16} /><input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} disabled={step !== "password"} required /></div></label>
            <label className="auth-field"><span>Password</span>
              <div className="auth-input"><Icon name="lock" size={16} /><input type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={step !== "password"} required />
                <button type="button" className="auth-eye" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} tabIndex={step === "password" ? 0 : -1}><Icon name={show ? "eyeOff" : "eye"} size={16} /></button></div></label>
            {step === "password" && err && <div className="auth-error" role="alert"><Icon name="warning" size={15} />{err}</div>}
            <button className="auth-btn" disabled={busy || !username || !password || step !== "password"}>{busy && step === "password" ? <span className="auth-spin" /> : done ? <Icon name="check" size={16} /> : <>Sign in <Icon name="arrowRight" size={15} /></>}</button>
          </form>
          {step !== "change" ? <form className="auth-step" onSubmit={(e) => { e.preventDefault(); verify(); }} aria-hidden={step !== "mfa"}>
            <div className="auth-shield"><Icon name={method === "email" ? "mail" : "shield"} size={22} /></div>
            {step === "mfa" && method === null ? <>
              <h2>Verify it&apos;s you</h2><p className="auth-sub">Choose how you&apos;d like to get your sign-in code.</p>
              <div className="auth-choices">
                <button type="button" className="auth-choice" onClick={() => setMethod("totp")}><span className="ac-ico"><Icon name="shield" size={18} /></span><span><b>Authenticator app</b><small>Use the 6-digit code from your phone</small></span><Icon name="arrowRight" size={15} /></button>
                <button type="button" className="auth-choice" disabled={busy} onClick={() => void chooseEmail()}><span className="ac-ico gold"><Icon name="mail" size={18} /></span><span><b>Email me a code</b><small>Sent to {hint}</small></span>{busy ? <span className="auth-spin dark" /> : <Icon name="arrowRight" size={15} />}</button>
              </div>
              {err && <div className="auth-error" role="alert"><Icon name="warning" size={15} />{err}</div>}
              <div className="auth-links"><button type="button" onClick={() => setMethod("recovery")}>Use a recovery code</button>
                <button type="button" onClick={() => { setStep("password"); setErr(undefined); setPassword(""); }}><Icon name="chevronLeft" size={13} /> Back</button></div>
            </> : <>
              <h2>{method === "email" ? "Check your email" : "Two-step check"}</h2>
              <p className="auth-sub">{method === "recovery" ? "Enter one of your saved recovery codes." : method === "email" ? (sent ? "We emailed a 6-digit code to " + hint + ". It works for 10 minutes." : "Tap “Send a new code” and we'll email a 6-digit code to " + hint + ".") : "Enter the 6-digit code from your authenticator app."}</p>
              {step === "mfa" && (method === "recovery"
                ? <div className="auth-input"><Icon name="key" size={16} /><input autoFocus className="mono" placeholder="xxxxx-xxxxx" value={rcode} onChange={(e) => setRcode(e.target.value)} /></div>
                : <CodeBoxes key={method ?? "x"} value={code} onChange={setCode} onDone={(v) => verify(v)} disabled={busy} />)}
              {step === "mfa" && err && <div className="auth-error" role="alert"><Icon name="warning" size={15} />{err}</div>}
              <button className="auth-btn" disabled={busy || (method === "recovery" ? rcode.length < 8 : code.length !== 6)}>{busy ? <span className="auth-spin" /> : done ? <Icon name="check" size={16} /> : "Verify"}</button>
              <div className="auth-links auth-links-wrap">
                {method === "email" && <button type="button" disabled={busy || wait > 0} onClick={() => void sendEmail()}>{wait > 0 ? "Send a new code in " + wait + "s" : "Send a new code"}</button>}
                {methods.length > 1 && method !== "totp" && <button type="button" onClick={() => switchTo("totp")}>Use the authenticator app</button>}
                {methods.includes("email") && method !== "email" && <button type="button" onClick={() => void chooseEmail()}>Email me a code instead</button>}
                {method !== "recovery" && <button type="button" onClick={() => switchTo("recovery")}>Use a recovery code</button>}
                {method === "recovery" && <button type="button" onClick={() => switchTo(methods.includes("totp") ? "totp" : "email")}>{methods.includes("totp") ? "Use the authenticator code" : "Use an email code"}</button>}
                <button type="button" onClick={() => { setStep("password"); setErr(undefined); setPassword(""); }}><Icon name="chevronLeft" size={13} /> Back</button></div>
            </>}
          </form> : <form className="auth-step" onSubmit={change}>
            <div className="auth-shield gold"><Icon name="key" size={22} /></div>
            <h2>Set your password</h2><p className="auth-sub">You signed in with a temporary password. Choose your own to continue.</p>
            <label className="auth-field"><span>New password</span><div className="auth-input"><Icon name="lock" size={16} /><input autoFocus type={show ? "text" : "password"} autoComplete="new-password" value={npw} onChange={(e) => setNpw(e.target.value)} />
              <button type="button" className="auth-eye" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}><Icon name={show ? "eyeOff" : "eye"} size={16} /></button></div></label>
            <PasswordRules pw={npw} />
            <label className="auth-field"><span>Repeat it</span><div className="auth-input"><Icon name="lock" size={16} /><input type={show ? "text" : "password"} autoComplete="new-password" value={npw2} onChange={(e) => setNpw2(e.target.value)} /></div></label>
            {npw2 && npw !== npw2 && <div className="auth-error"><Icon name="warning" size={15} />The passwords don&apos;t match.</div>}
            {err && <div className="auth-error" role="alert"><Icon name="warning" size={15} />{err}</div>}
            <button className="auth-btn" disabled={busy || !strongEnough(npw) || npw !== npw2}>{busy ? <span className="auth-spin" /> : "Save and continue"}</button>
          </form>}
        </div>
        <p className="auth-foot">Altus Corp · private workspace</p>
      </section>
    </main>
  </div>;
}
