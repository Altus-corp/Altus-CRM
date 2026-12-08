"use client";
// Section 2 — documents (photos, PDF, Word, Excel; max 10 MB each).
// Uploaded straight to the cPanel CDN (same one lead attachments use); only the link is persisted,
// in `"bni-contacts".documents`.
import { useCallback, useEffect, useState } from "react";
import { addFiles, downloadStoredFile, listFiles, removeFile } from "@/app/lib/give-ask/files";
import type { Introducer, StoredFile } from "@/app/lib/give-ask/types";

export function DocumentsCard({
  introducer,
  useSupabase,
  onChanged,
  toast,
}: {
  introducer: Introducer | null;
  useSupabase: boolean;
  onChanged: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const owner = introducer?.id ?? null;
  const knownDocs = introducer?.documents;
  const [files, setFiles] = useState<StoredFile[]>(() => (useSupabase && knownDocs?.length ? knownDocs : []));
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!owner || (useSupabase && (!knownDocs || knownDocs.length === 0))) {
      setFiles([]);
      return;
    }
    setFiles(await listFiles(owner, useSupabase));
  }, [owner, useSupabase, knownDocs]);

  useEffect(() => {
    if (!owner || (useSupabase && (!knownDocs || knownDocs.length === 0))) return;
    let active = true;
    void listFiles(owner, useSupabase).then((loaded) => {
      if (active) setFiles(loaded);
    });
    return () => { active = false; };
  }, [owner, useSupabase, knownDocs]);

  const visibleFiles = !owner || (useSupabase && (!knownDocs || knownDocs.length === 0)) ? [] : files;

  const add = async (list: FileList | File[]) => {
    if (!owner || busy) return;
    setBusy(true);
    try {
      const r = await addFiles(owner, Array.from(list), useSupabase);
      if (r.error) { toast(r.error); return; }
      if (r.files) setFiles(r.files);
      else await refresh();
      if (useSupabase) void onChanged();
      toast(`${r.added} file(s) added` + (r.skipped.length ? " · skipped: " + r.skipped.join(", ") : ""));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`card ${owner ? "" : "locked"}`}>
      <div className="row">
        <h2>2 · Documents</h2>
        {busy && <span className="small">Uploading…</span>}
      </div>
      <label
        className={`drop ${over ? "over" : ""}`}
        htmlFor="ga-file"
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }}
      >
        <span style={{ fontWeight: "bold" }}>Drag files here or <u>browse</u></span>
        <span className="small">Photos (JPG, PNG), PDF, Word, Excel · max 10 MB each</span>
      </label>
      <input
        id="ga-file"
        type="file"
        multiple
        className="hidden"
        disabled={!owner || busy}
        accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv"
        onChange={(e) => { if (e.target.files) void add(e.target.files); e.target.value = ""; }}
      />
      <div className="chips">
        {visibleFiles.length ? visibleFiles.map((f) => (
          <span className="chip" key={f.id}>
            <span className="ext">{(f.name.split(".").pop() ?? "").toUpperCase().slice(0, 4)}</span>
            <button type="button" className="link" onClick={() => downloadStoredFile(f)}>{f.name}</button>
            <span className="small">{(f.size / 1024).toFixed(0)} KB</span>
            <button
              type="button"
              className="x"
              aria-label={`Remove ${f.name}`}
              onClick={async () => {
                if (!confirm("Remove this document?")) return;
                await removeFile(f.id, useSupabase, owner ?? undefined);
                await refresh();
                if (useSupabase) void onChanged();
              }}
            >×</button>
          </span>
        )) : <span className="small">No documents yet.</span>}
      </div>
    </div>
  );
}
