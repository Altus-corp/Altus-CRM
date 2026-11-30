"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { v2MySignature, v2UploadMySignature } from "@/app/crm/actions";

export function SignatureMenuItem({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [designation, setDesignation] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const show = async () => {
    setOpen(true); setMessage("");
    try { const current = await v2MySignature(); setUrl(current?.url ?? null); setDesignation(current?.designation ?? ""); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not load your signature."); }
  };
  const save = async () => {
    if (!file) { setMessage("Choose a PNG or JPG image first."); return; }
    if (file.size > 750 * 1024) { setMessage("The signature image must be 750 KB or smaller."); return; }
    setPending(true); setMessage("");
    try {
      const form = new FormData(); form.set("file", file); form.set("designation", designation);
      const result = await v2UploadMySignature(form);
      setMessage(result.message);
      if (result.ok) { setFile(null); const current = await v2MySignature(); setUrl(current?.url ?? null); }
    } catch { setMessage("Unable to save your signature."); }
    finally { setPending(false); }
  };
  return <><button type="button" className={className} onClick={show}>My signature</button>
    {open && typeof document !== "undefined" && createPortal(<div onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} className="fixed inset-0 z-[300] grid place-items-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-label="My signature">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl text-slate-900">
        <div className="flex justify-between items-center"><h2 className="text-lg font-extrabold">My signature</h2><button type="button" onClick={() => setOpen(false)} disabled={pending} aria-label="Close" className="p-2">✕</button></div>
        <p className="mt-2 text-sm text-slate-600">Upload your signature for use on Ambassador agreements. PNG or JPG, up to 750 KB.</p>
        {url && <div className="mt-3 rounded border border-slate-200 bg-white p-2"><img src={url} alt="Your saved signature" className="max-h-24 max-w-full object-contain" /></div>}
        <label className="mt-3 block text-sm font-bold">Signature image<input type="file" accept="image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 block w-full text-sm" /></label>
        <label className="mt-3 block text-sm font-bold">Designation<input value={designation} onChange={(e) => setDesignation(e.target.value)} maxLength={160} placeholder="e.g. Proprietor" className="mt-1 block w-full rounded-lg border border-slate-300 p-2 text-sm" /></label>
        {message && <p role="status" className="mt-3 text-sm text-slate-700">{message}</p>}
        <button type="button" onClick={save} disabled={pending} className="mt-4 rounded-lg bg-red-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-60">{pending ? "Saving..." : "Save signature"}</button>
      </div>
    </div>, document.body)}
  </>;
}
