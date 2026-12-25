"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { login } from "./actions";

const TURN_MS = 1050;

// A geofenced user's login depends on their device's current location, so
// submission has to request it from the browser first — a plain
// <form action={login}> can't do that itself.
export function LoginForm({ error, year }: { error?: string; year: number }) {
  const [isPending, startTransition] = useTransition();
  const [locating, setLocating] = useState(false);
  const [turning, setTurning] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const submitted = useRef(false);

  // If the sign-in fails, the server sends us back here with an error:
  // lay the page flat again so the form can be used.
  useEffect(() => {
    if (submitted.current && !isPending && !locating) {
      submitted.current = false;
      const id = window.setTimeout(() => setTurning(false), 0);
      return () => window.clearTimeout(id);
    }
  }, [isPending, locating, error]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    submitted.current = true;
    setLocating(true);
    setTurning(true);
    const turned = new Promise((resolve) => window.setTimeout(resolve, TURN_MS));
    const located = new Promise<GeolocationCoordinates | undefined>((resolve) => {
      if (!navigator.geolocation) { resolve(undefined); return; }
      navigator.geolocation.getCurrentPosition(
        (position) => resolve(position.coords),
        () => resolve(undefined),
        { enableHighAccuracy: true, timeout: 10_000 },
      );
    });
    void Promise.all([located, turned]).then(([coords]) => {
      if (coords) {
        formData.set("lat", String(coords.latitude));
        formData.set("lng", String(coords.longitude));
      } else {
        formData.set("geoDenied", "1");
      }
      setLocating(false);
      startTransition(() => {
        void login(formData);
      });
    });
  }

  const busy = isPending || locating;

  return (
    <section className={`kh-page kh-right${turning ? " kh-turning" : ""}`} aria-label="Sign in">
      <div className="kh-under kh-paper" aria-live="polite">
        {turning && (
          <>
            <span className="kh-spin" aria-hidden="true" />
            <span className="kh-hand text-[22px] text-[var(--kh-ink-2)]">{locating ? "Checking your location…" : "Opening today's book…"}</span>
          </>
        )}
      </div>
      <div className="kh-leaf kh-paper">
        <div className="kh-ink flex items-center justify-end gap-2.5" style={{ ["--s" as string]: "0.2s" }}>
          <span className="text-[13px] font-bold tracking-[0.22em]">ALTUS CRM</span>
          <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><rect width="30" height="30" fill="#141414" /><path d="M8 22 L15 7 L22 22 M11 17 H19" fill="none" stroke="#FAF6EC" strokeWidth="2.4" strokeLinecap="square" /><circle cx="23" cy="7" r="2.4" fill="#2E8A5C" /></svg>
        </div>

        <div className="kh-stamp" aria-hidden="true">
          <span className="relative text-[10px] font-bold tracking-[0.2em]">ALTUS · {year}</span>
          <span className="kh-hand relative text-[26px] font-bold leading-[1.1]">शुभ लाभ</span>
          <span className="relative text-[8.5px] font-bold tracking-[0.16em]">#NOGYAANONLYGAIN</span>
        </div>

        <span className="flex-1" />
        <form onSubmit={submit} className="w-full max-w-[400px]">
          <div className="kh-eyebrow kh-rise" style={{ ["--s" as string]: "0.4s" }}>TODAY&apos;S KHATA</div>
          <h1 className="kh-serif kh-title kh-rise" style={{ ["--s" as string]: "0.5s" }}>Open today&apos;s<br /><em>book.</em></h1>
          <p className="kh-rise mt-[clamp(10px,2vh,16px)] text-[15px] leading-relaxed text-[var(--kh-muted)]" style={{ ["--s" as string]: "0.6s" }}>Sign in with the email on your CRM account. Your call list and every promise from yesterday are waiting.</p>
          {error && <p role="alert" className="kh-alert">{error}</p>}

          <label className="kh-field kh-rise" style={{ ["--s" as string]: "0.7s" }}>
            <span>YOUR EMAIL</span>
            <span className="kh-input-wrap"><input className="kh-input" name="email" type="email" required autoComplete="email" placeholder="you@altuscorp.in" /></span>
          </label>
          <label className="kh-field kh-rise" style={{ ["--s" as string]: "0.8s" }}>
            <span>PASSWORD</span>
            <span className="kh-input-wrap">
              <input className="kh-input" name="password" type={showPassword ? "text" : "password"} required autoComplete="current-password" placeholder="Enter your password" />
              <button type="button" className="kh-eye" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"} title={showPassword ? "Hide password" : "Show password"}>
                {showPassword ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
              </button>
            </span>
          </label>

          <div className="kh-rise mt-[clamp(20px,4vh,34px)]" style={{ ["--s" as string]: "0.9s" }}>
            <button type="submit" className="kh-open" disabled={busy} aria-disabled={busy}>
              <span>{locating ? "Checking your location…" : isPending ? "Opening…" : "Open the book"}</span>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" /></svg>
            </button>
          </div>
          <div className="kh-rise mt-4 flex flex-wrap items-baseline justify-between gap-2" style={{ ["--s" as string]: "1s" }}>
            <Link href="/forgot-password" className="kh-hand kh-forgot">Forgot your password?</Link>
            <span className="text-[12.5px] text-[var(--kh-faint)]">We&apos;ll email a reset code.</span>
          </div>
        </form>
        <span className="flex-1" />
        <div className="kh-swipe mt-4 hidden items-center justify-center gap-2 text-[12px] font-medium tracking-[0.14em] text-[var(--kh-faint)]">↓ SWIPE UP FOR TODAY&apos;S KHATA</div>
        <div className="kh-foot mt-[clamp(14px,3vh,28px)]"><span>ALTUS CORP · MUMBAI</span><span>#NOGYAANONLYGAIN</span></div>
      </div>
    </section>
  );
}
