"use client";
// Shared bits for scanning a visiting card (front/back upload → /api/crm2/visiting-card → editable field
// guesses), reused by both the Add Contact tab (components/crm2/ContactsTab.tsx) and the Add Lead flow
// (components/crm2/CrmApp.tsx). The actual OCR has no AI/LLM involved — see the API route for how it reads
// the card and guesses which line is which field.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, Win } from "./ui";

export type ScannedFields = { firstName: string; lastName: string; email: string; phone: string; company: string };

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Live in-app camera (getUserMedia) instead of just handing off to the OS picker — rear camera by
 * default, since that's what's used to photograph a card. Needs a secure context (HTTPS, or localhost);
 * on an insecure origin (e.g. testing over plain http://<lan-ip>) the browser refuses camera access, so
 * this falls back to a message pointing at Upload instead of leaving a dead "Capture" button. */
function CameraCapture({ onCapture, onClose }: { onCapture: (dataUrl: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const supported = Boolean(navigator.mediaDevices?.getUserMedia);
    const request = supported ? navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false }) : Promise.reject(new Error("unsupported"));
    request
      .then((stream) => {
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setReady(true);
      })
      .catch(() => { if (!cancelled) setError(supported ? "Could not access the camera — check camera permission, or use Upload instead." : "Camera isn't available in this browser. Use Upload instead."); });
    return () => { cancelled = true; streamRef.current?.getTracks().forEach((t) => t.stop()); };
  }, []);

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    onCapture(canvas.toDataURL("image/jpeg", 0.92));
  };

  return <Win small title="Take a photo" onClose={onClose}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
    {error ? <p style={{ color: "var(--red)", fontSize: 12.5, margin: 0 }}>{error}</p> : <div style={{ width: "100%", aspectRatio: "4 / 3", background: "#000", borderRadius: 10, overflow: "hidden" }}>
      <video ref={videoRef} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
    </div>}
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn red" disabled={!ready || !!error} onClick={capture}><Icon n="camera" s="s" /> Capture</button>
    </div>
  </div></Win>;
}

export function CardSlot({ label, dataUrl, onPick }: { label: string; dataUrl: string | null; onPick: (dataUrl: string) => void }) {
  const [cameraOpen, setCameraOpen] = useState(false);
  return <div className="panel" style={{ display: "flex", flexDirection: "column", gap: 8, padding: 10, minHeight: 110, overflow: "hidden" }}>
    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", minHeight: 56 }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local data: URL preview, next/image can't optimize it */}
      {dataUrl ? <img src={dataUrl} alt={label} style={{ maxWidth: "100%", maxHeight: 90, objectFit: "contain" }} /> : <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{label}</span>}
    </div>
    <div style={{ display: "flex", gap: 6 }}>
      <label className="btn ghost sm" style={{ flex: 1, cursor: "pointer", justifyContent: "center" }}>
        <Icon n="upload" s="s" /> Upload
        {/* `capture` is a mobile-only hint (desktop browsers ignore it): it opens the phone's native camera
            app directly instead of the gallery picker. That makes this button a reliable fallback for the
            live in-browser Camera button below — the native camera app works even where getUserMedia is
            blocked (very old iOS home-screen PWA builds, locked-down work phones, camera permission denied
            for this site specifically but not for the OS camera app). */}
        <input type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) fileToDataUrl(file).then(onPick); }} />
      </label>
      <button type="button" className="btn ghost sm" style={{ flex: 1, justifyContent: "center" }} onClick={() => setCameraOpen(true)}><Icon n="camera" s="s" /> Camera</button>
    </div>
    {cameraOpen && <CameraCapture onCapture={(d) => { onPick(d); setCameraOpen(false); }} onClose={() => setCameraOpen(false)} />}
  </div>;
}

export async function scanCard(front: string | null, back: string | null): Promise<{ ok: boolean; message?: string; fields?: ScannedFields }> {
  try {
    const r = await fetch("/api/crm2/visiting-card", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ front: front ? { dataUrl: front } : undefined, back: back ? { dataUrl: back } : undefined }) });
    return (await r.json()) as { ok: boolean; message?: string; fields?: ScannedFields };
  } catch {
    return { ok: false, message: "Card scan is unavailable right now." };
  }
}

/** The front/back upload step, shared as-is since it's identical everywhere this is used. */
export function CardUploadStep({ front, back, onFront, onBack, busy, onCancel, onScan }: { front: string | null; back: string | null; onFront: (dataUrl: string) => void; onBack: (dataUrl: string) => void; busy: boolean; onCancel: () => void; onScan: () => void }) {
  return <>
    <p style={{ color: "var(--muted)", fontSize: 12, margin: 0 }}>Upload the front (and back, if it has details too) — details are read automatically and you can review them before using them.</p>
    <div style={{ display: "flex", gap: 10 }}>
      <div style={{ flex: 1 }}><CardSlot label="Front" dataUrl={front} onPick={onFront} /></div>
      <div style={{ flex: 1 }}><CardSlot label="Back (optional)" dataUrl={back} onPick={onBack} /></div>
    </div>
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><button type="button" className="btn" onClick={onCancel}>Cancel</button><button type="button" className="btn red" disabled={busy || (!front && !back)} onClick={onScan}>{busy ? "Reading…" : "Scan card"}</button></div>
  </>;
}

/** The editable review step, shared as-is — callers add their own extra controls (e.g. a checkbox) as children. */
export function CardReviewStep({ result, onChange, onRescan, onApply, applyLabel = "Apply", children }: { result: ScannedFields; onChange: (f: ScannedFields) => void; onRescan: () => void; onApply: () => void; applyLabel?: string; children?: ReactNode }) {
  return <>
    <p style={{ color: "var(--muted)", fontSize: 12, margin: 0 }}>Review what was read off the card, then apply it.</p>
    <div className="fgrid" style={{ padding: 0 }}>
      <div className="fld"><label>First name</label><input value={result.firstName} onChange={(e) => onChange({ ...result, firstName: e.target.value })} /></div>
      <div className="fld"><label>Last name</label><input value={result.lastName} onChange={(e) => onChange({ ...result, lastName: e.target.value })} /></div>
      <div className="fld"><label>Email</label><input value={result.email} onChange={(e) => onChange({ ...result, email: e.target.value })} /></div>
      <div className="fld"><label>Phone</label><input value={result.phone} onChange={(e) => onChange({ ...result, phone: e.target.value })} /></div>
      <div className="fld"><label>Company</label><input value={result.company} onChange={(e) => onChange({ ...result, company: e.target.value })} /></div>
    </div>
    {children}
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><button type="button" className="btn" onClick={onRescan}>Rescan</button><button type="button" className="btn red" onClick={onApply}>{applyLabel}</button></div>
  </>;
}

/** Full self-contained flow (upload → scan → review) — use this when there's no extra per-caller UI needed
 * in the review step (e.g. the Add Lead flow). ContactsTab wires the two steps itself instead, since it adds
 * an "also update the lead's Company" checkbox to the review step. */
export function useCardScanState() {
  const [front, setFront] = useState<string | null>(null);
  const [back, setBack] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScannedFields | null>(null);
  const run = async (onFail: (message: string) => void) => {
    if (!front && !back) { onFail("Upload at least one side of the card."); return; }
    setBusy(true);
    const r = await scanCard(front, back);
    setBusy(false);
    if (!r.ok) { onFail(r.message || "Could not read the card."); return; }
    setResult(r.fields ?? null);
  };
  return { front, setFront, back, setBack, busy, result, setResult, run };
}
