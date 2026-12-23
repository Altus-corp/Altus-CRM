"use client";
// Browser side of LMS media: ask the server for a one-file CDN ticket (app/api/crm2/lms-media), upload
// straight to the CRM's cPanel CDN with a progress bar, read a video's length from its metadata, and
// take a thumbnail from a frame of a freshly picked file.
import { LMS_MEDIA, type LmsMediaKind } from "@/app/lib/lms/content-types";

type Ticket = { url: string; leadId: string; assignmentId: string; nonce: string; expires: number; signature: string };

/** Checks a picked file before anything is uploaded. Returns a problem in plain words, or null. */
export function mediaProblem(file: File, kind: LmsMediaKind): string | null {
  const rule = LMS_MEDIA[kind];
  if (!(rule.mimes as readonly string[]).includes(file.type)) return `That file type is not allowed. Use ${rule.label}.`;
  if (file.size > rule.maxBytes) return `That file is too big. Use ${rule.label}.`;
  return null;
}

export async function uploadLmsMedia(file: File, kind: LmsMediaKind, onProgress?: (pct: number) => void): Promise<string> {
  const problem = mediaProblem(file, kind);
  if (problem) throw new Error(problem);
  const res = await fetch("/api/crm2/lms-media", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, mime: file.type, size: file.size }) });
  const ticket = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; upload?: Ticket };
  if (!res.ok || !ticket.ok || !ticket.upload) throw new Error(ticket.error ?? "Unable to prepare the upload.");
  const t = ticket.upload;
  const body = new FormData();
  body.set("file", file);
  body.set("lead_id", t.leadId);
  body.set("assignment_id", t.assignmentId);
  body.set("nonce", t.nonce);
  body.set("expires", String(t.expires));
  body.set("signature", t.signature);
  // XMLHttpRequest rather than fetch, only because fetch cannot report upload progress.
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", t.url);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
    xhr.onerror = () => reject(new Error("The upload was interrupted. Check the connection and try again."));
    xhr.onload = () => {
      let out: { ok?: boolean; error?: string; url?: string } = {};
      try { out = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && out.ok && out.url) resolve(out.url);
      else reject(new Error(out.error === "Upload permission expired." ? "The upload took longer than 10 minutes. Try a smaller file or a faster connection." : out.error ?? "The CDN could not upload this file."));
    };
    xhr.send(body);
  });
}

/** Length in whole seconds, read from the video's own metadata (a picked file or an https link). Only
 * the metadata is fetched, not the whole video. Resolves null when it cannot be read. */
export function readVideoLength(src: File | string): Promise<number | null> {
  return new Promise((resolve) => {
    const url = typeof src === "string" ? src : URL.createObjectURL(src);
    const v = document.createElement("video");
    let done = false;
    const finish = (n: number | null) => { if (done) return; done = true; v.removeAttribute("src"); v.load(); if (typeof src !== "string") URL.revokeObjectURL(url); resolve(n); };
    v.preload = "metadata"; v.muted = true;
    v.onloadedmetadata = () => finish(Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration) : null);
    v.onerror = () => finish(null);
    setTimeout(() => finish(null), 20000);
    v.src = url;
  });
}

/** A JPG thumbnail from a frame about a tenth of the way into a picked video file. Works on the local
 * file only (a frame of a CDN link cannot be read back by the browser). Resolves null when it fails. */
export function frameFromFile(file: File): Promise<File | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    let done = false;
    const finish = (f: File | null) => { if (done) return; done = true; v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); resolve(f); };
    v.preload = "auto"; v.muted = true; v.playsInline = true;
    v.onloadedmetadata = () => { v.currentTime = Math.min(Math.max(1, v.duration * 0.1), Math.max(0, v.duration - 0.5)); };
    v.onseeked = () => {
      try {
        const w = Math.min(1280, v.videoWidth || 1280); const h = Math.round(w * ((v.videoHeight || 720) / (v.videoWidth || 1280)));
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        c.getContext("2d")!.drawImage(v, 0, 0, w, h);
        c.toBlob((b) => finish(b ? new File([b], `${file.name.replace(/\.[^.]+$/, "")}-thumb.jpg`, { type: "image/jpeg" }) : null), "image/jpeg", 0.82);
      } catch { finish(null); }
    };
    v.onerror = () => finish(null);
    setTimeout(() => finish(null), 20000);
    v.src = url;
  });
}
