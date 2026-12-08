// Document storage for introducers.
// The binary goes straight from the browser to the cPanel CDN (same receiver as lead attachments — a short-
// lived signed ticket from /api/give-and-ask/documents/ticket, then a direct POST to the CDN); this app only
// ever stores the resulting link, in `"bni-contacts".documents` via /api/give-and-ask/documents. Falls back
// to browser IndexedDB in unconfigured demo mode.
import { downloadBlob } from "./csv";
import type { StoredFile } from "./types";
import { now, uid } from "./utils";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const OK_EXT = /\.(jpe?g|png|gif|webp|heic|pdf|docx?|xlsx?|csv)$/i;

function docsApiBase() {
  return "/api/give-and-ask/documents";
}

type CdnUploadResult = { name: string; type: string; size: number; url: string };

/** Mints a signed ticket for the shared cPanel CDN receiver, then uploads the file directly to it —
 * mirrors app/lib/lead-attachments-client.ts's uploadLeadAttachment, just ticketed from Give & Ask's own
 * endpoint (the introducer id stands in for "lead_id"; there is no assignment here). */
async function uploadToCdn(owner: string, file: File): Promise<CdnUploadResult> {
  const ticketRes = await fetch("/api/give-and-ask/documents/ticket", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ owner }) });
  const ticket = await ticketRes.json() as { ok?: boolean; error?: string; upload?: { url: string; leadId: string; assignmentId: string; nonce: string; expires: number; signature: string } };
  if (!ticketRes.ok || !ticket.ok || !ticket.upload) throw new Error(ticket.error ?? "Unable to prepare the upload.");
  const body = new FormData();
  body.set("file", file);
  body.set("lead_id", ticket.upload.leadId);
  body.set("assignment_id", ticket.upload.assignmentId);
  body.set("nonce", ticket.upload.nonce);
  body.set("expires", String(ticket.upload.expires));
  body.set("signature", ticket.upload.signature);
  const uploadRes = await fetch(ticket.upload.url, { method: "POST", body });
  const payload = await uploadRes.json() as { ok?: boolean; error?: string; url?: string; name?: string; mime?: string; size?: number };
  if (!uploadRes.ok || !payload.ok || !payload.url || !payload.name || !payload.mime || typeof payload.size !== "number") throw new Error(payload.error ?? "The CDN could not upload this file.");
  return { name: payload.name, type: payload.mime, size: payload.size, url: payload.url };
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openIdb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    const r = indexedDB.open("altus_give_ask_files", 1);
    r.onupgradeneeded = () => {
      const s = r.result.createObjectStore("files", { keyPath: "id" });
      s.createIndex("owner", "owner");
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(null);
  });
  return dbPromise;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

const SIGNED_CACHE_TTL_MS = 10 * 60 * 1000;
const signedCache = new Map<string, { files: StoredFile[]; at: number }>();

export function invalidateFilesCache(owner?: string) {
  if (owner) signedCache.delete(owner);
  else signedCache.clear();
}

export async function listFiles(owner: string, useSupabase = false): Promise<StoredFile[]> {
  if (useSupabase) {
    const cached = signedCache.get(owner);
    if (cached && Date.now() - cached.at < SIGNED_CACHE_TTL_MS) return cached.files;
    const res = await fetch(`${docsApiBase()}?owner=${encodeURIComponent(owner)}`, { cache: "no-store" });
    if (!res.ok) return [];
    const json = (await res.json()) as { files?: StoredFile[] };
    const files = json.files ?? [];
    signedCache.set(owner, { files, at: Date.now() });
    return files;
  }
  const db = await openIdb();
  if (!db) return [];
  const st = db.transaction("files", "readonly").objectStore("files");
  return req(st.index("owner").getAll(owner)) as Promise<StoredFile[]>;
}

export type AddResult = { added: number; skipped: string[]; files?: StoredFile[]; error?: string };

export async function addFiles(owner: string, files: File[], useSupabase = false): Promise<AddResult> {
  if (useSupabase) {
    const skipped: string[] = [];
    const valid: File[] = [];
    for (const f of files) {
      if (!OK_EXT.test(f.name)) { skipped.push(f.name + " (type)"); continue; }
      if (f.size > MAX_FILE_BYTES) { skipped.push(f.name + " (over 10 MB)"); continue; }
      valid.push(f);
    }
    if (!valid.length) return { added: 0, skipped };

    const uploaded: CdnUploadResult[] = [];
    for (const f of valid) {
      try {
        uploaded.push(await uploadToCdn(owner, f));
      } catch (e) {
        skipped.push(f.name + " (" + (e instanceof Error ? e.message : "upload failed") + ")");
      }
    }
    if (!uploaded.length) return { added: 0, skipped };

    try {
      const res = await fetch(docsApiBase(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ owner, files: uploaded }) });
      const isJson = res.headers.get("content-type")?.includes("application/json");
      const json = isJson ? ((await res.json()) as AddResult) : null;
      if (!res.ok) return { added: 0, skipped, error: json?.error || `Upload failed (${res.status})` };
      const result: AddResult = {
        added: json?.added ?? 0,
        skipped: [...skipped, ...(json?.skipped ?? [])],
        files: json?.files,
        error: json?.error,
      };
      if (result.files) signedCache.set(owner, { files: result.files, at: Date.now() });
      else signedCache.delete(owner);
      return result;
    } catch (e) {
      return { added: 0, skipped, error: e instanceof Error ? e.message : "Upload failed" };
    }
  }

  const db = await openIdb();
  const skipped: string[] = [];
  let added = 0;
  if (!db) return { added, skipped: files.map((f) => f.name + " (storage unavailable)") };
  for (const f of files) {
    if (!OK_EXT.test(f.name)) { skipped.push(f.name + " (type)"); continue; }
    if (f.size > MAX_FILE_BYTES) { skipped.push(f.name + " (over 10 MB)"); continue; }
    const rec: StoredFile = { id: uid(), owner, name: f.name, type: f.type, size: f.size, blob: f, addedAt: now() };
    await req(db.transaction("files", "readwrite").objectStore("files").put(rec));
    added++;
  }
  return { added, skipped };
}

export async function removeFile(id: string, useSupabase = false, owner?: string) {
  if (useSupabase && owner) {
    signedCache.delete(owner);
    await fetch(`${docsApiBase()}?owner=${encodeURIComponent(owner)}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
    return;
  }
  const db = await openIdb();
  if (!db) return;
  await req(db.transaction("files", "readwrite").objectStore("files").delete(id));
}

export async function removeAllFiles(owner: string, useSupabase = false) {
  if (useSupabase) { signedCache.delete(owner); return; } // Server deleteIntroducerAction cleans up Supabase Storage objects.
  for (const f of await listFiles(owner, false)) await removeFile(f.id, false);
}

export function downloadStoredFile(file: StoredFile) {
  if (file.url) {
    const a = document.createElement("a");
    a.href = file.url;
    a.download = file.name;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.click();
    return;
  }
  if (file.blob) {
    downloadBlob(file.name, file.blob);
  }
}
