"use client";
// Makes Altus CRM installable straight from the browser: registers the service worker (public/sw.js) and shows
// a small "Install the app" button when the browser allows it (Chrome, Edge, Android). On an iPhone or iPad,
// where Safari has no install button, it shows once how to add it from the Share menu. Dismissed for 14 days.
import { useEffect, useState } from "react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
const KEY = "altus.pwa.dismissed";
const quiet = () => { try { return Date.now() - Number(localStorage.getItem(KEY) ?? 0) < 14 * 86400000; } catch { return false; } };

export function PwaSetup() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone || quiet()) return;
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvent); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    const ua = navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Mac") && navigator.maxTouchPoints > 1);
    const t = isIos && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua) ? setTimeout(() => setIos(true), 4000) : undefined;
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); if (t) clearTimeout(t); };
  }, []);
  const dismiss = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* private mode */ } setEvt(null); setIos(false); };
  if (!evt && !ios) return null;
  return <div className="pwa-chip" role="dialog" aria-label="Install Altus CRM">
    <img src="/pwa/icon-192.png" alt="" width={34} height={34} />
    <span>{evt ? <><b>Install Altus CRM</b><small>Opens like an app, from your home screen.</small></> : <><b>Add Altus CRM to your home screen</b><small>Tap Share, then Add to Home Screen.</small></>}</span>
    {evt && <button type="button" className="pwa-go" onClick={async () => { await evt.prompt(); await evt.userChoice.catch(() => null); dismiss(); }}>Install</button>}
    <button type="button" className="pwa-x" aria-label="Not now" onClick={dismiss}>×</button>
    <style>{`.pwa-chip{position:fixed;left:12px;right:12px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:1300;max-width:420px;margin:0 auto;display:flex;align-items:center;gap:10px;padding:10px 10px 10px 12px;border-radius:18px;background:#FFFDF7;border:1px solid rgba(201,162,39,.45);box-shadow:0 14px 36px rgba(22,37,28,.18);font:14px/1.35 var(--mm-inter,system-ui),system-ui,sans-serif;color:#1E2A22}
.pwa-chip img{border-radius:9px;flex:none}.pwa-chip span{display:flex;flex-direction:column;flex:1;min-width:0}.pwa-chip small{color:#6E6A60;font-size:12px}
.pwa-go{border:0;border-radius:999px;background:#1F6B45;color:#fff;font:inherit;font-weight:600;padding:8px 16px;cursor:pointer}.pwa-x{border:0;background:none;color:#6E6A60;font-size:20px;line-height:1;width:30px;height:30px;border-radius:50%;cursor:pointer}
@media (min-width:801px){.pwa-chip{left:auto;right:20px;bottom:20px;margin:0}}`}</style>
  </div>;
}
