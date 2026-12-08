"use client";
// Bulk upload: pick type + template → upload .csv/.xlsx → review every row → import valid rows.
import { useState } from "react";
import { KIND_INFO, TEMPLATES, validateBulk, type BulkRecord } from "@/app/lib/give-ask/bulk";
import { downloadCsv, readRowsFromFile, toCsv } from "@/app/lib/give-ask/csv";
import type { GiveAskStore } from "@/app/lib/give-ask/store";
import type { BulkKind } from "@/app/lib/give-ask/types";

const KINDS: BulkKind[] = ["introducers", "gives", "asks"];

export function BulkUploadView({ store, toast }: { store: GiveAskStore; toast: (m: string) => void }) {
  const [kind, setKind] = useState<BulkKind>("introducers");
  const [recs, setRecs] = useState<BulkRecord[] | null>(null);
  const [fileMsg, setFileMsg] = useState("");
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const reset = () => { setRecs(null); setFileMsg(""); };
  const step = recs ? 3 : 1;

  const read = async (file: File) => {
    try {
      const rows = await readRowsFromFile(file);
      if (rows.length < 2) throw new Error("No data rows found under the header row.");
      setFileMsg(`${file.name} · ${rows.length - 1} rows read`);
      setRecs(validateBulk(kind, rows.slice(1).map((r) => r.map((c) => String(c ?? "").trim())), store.db));
    } catch (e) {
      const m = e instanceof Error ? e.message : "Could not read the file.";
      setFileMsg(m);
      toast(m);
    }
  };

  const good = recs?.filter((r) => !r.errs.length).length ?? 0;
  const bad = (recs?.length ?? 0) - good;
  const head = kind === "introducers"
    ? ["First name", "Last name", "Cell no.", "Email"]
    : ["Introducer cell", "Introducer", "First name", "Last name", "Company", ...(kind === "gives" ? ["Transfer to lead"] : [])];

  const cells = (r: BulkRecord): string[] =>
    kind === "introducers"
      ? [r.fn, r.ln, r.cell, r.email]
      : [r.cell, r.introName ?? "—", r.fn, r.ln, r.co, ...(kind === "gives" ? [r.lead ? "Y" : "N"] : [])];

  return (
    <main className="page col" style={{ maxWidth: 1100 }}>
      <div className="steps">
        {[["Step 1", "Choose type & template"], ["Step 2", "Upload file"], ["Step 3", "Review & import"]].map(([a, b], i) => (
          <div key={a} className={`step ${i + 1 <= step ? "on" : ""}`}><b style={{ fontSize: 12 }}>{a}</b><span>{b}</span></div>
        ))}
      </div>

      <div className="two" style={{ width: "100%" }}>
        <div className="card">
          <h2>1 · Pick what you are uploading</h2>
          {KINDS.map((k) => (
            <label className="radio" key={k}>
              <input type="radio" name="ga-kind" checked={kind === k} onChange={() => { setKind(k); reset(); }} />
              <span><b>{KIND_INFO[k].label}</b><br /><span className="small">{KIND_INFO[k].hint}</span></span>
            </label>
          ))}
          <button type="button" className="btn outline" onClick={() => downloadCsv(`give-ask-${kind}-template.csv`, toCsv([TEMPLATES[kind]]))}>↓ Download template (CSV)</button>
        </div>

        <div className="card">
          <h2>2 · Upload file</h2>
          <label
            className={`drop ${over ? "over" : ""}`}
            htmlFor="ga-bulk"
            style={{ flex: 1, minHeight: 150, justifyContent: "center" }}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void read(f); }}
          >
            <span style={{ fontWeight: "bold" }}>Drop .csv or .xlsx here or <u>browse</u></span>
            <span className="small">Gives &amp; asks are matched to introducers by cell no.</span>
          </label>
          <input id="ga-bulk" type="file" className="hidden" accept=".csv,.xlsx" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} />
          <div className="small">{fileMsg}</div>
        </div>
      </div>

      <div className="card" style={{ width: "100%" }}>
        <div className="row">
          <h2>3 · Review before import</h2>
          <span className="small">
            {recs ? <><span className="pill ok">{good} ready</span> {bad > 0 && <span className="pill err">{bad} need fixing</span>}</> : "No file yet"}
          </span>
        </div>
        <div className="tablewrap">
          <table>
            {recs ? (
              <>
                <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}<th>Status</th></tr></thead>
                <tbody>
                  {recs.map((r, idx) => (
                    <tr key={idx}>
                      {cells(r).map((c, j) => <td key={j}>{c || "—"}</td>)}
                      <td>{r.errs.length ? <span className="pill err">{r.errs.join("; ")}</span> : <span className="pill ok">Ready</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </>
            ) : (
              <tbody><tr><td className="empty">Upload a file to preview rows here.</td></tr></tbody>
            )}
          </table>
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button
            type="button"
            className="btn"
            disabled={!bad}
            onClick={() => recs && downloadCsv(
              `give-ask-${kind}-errors.csv`,
              toCsv([[...TEMPLATES[kind], "Error"], ...recs.filter((r) => r.errs.length).map((r) => [...r.raw.slice(0, TEMPLATES[kind].length), r.errs.join("; ")])]),
            )}
          >Download error rows</button>
          <button
            type="button"
            className="btn primary"
            disabled={!good || busy}
            onClick={async () => {
              if (!recs || busy) return;
              setBusy(true);
              const r = await store.importBulk(kind, recs);
              setBusy(false);
              if (r.error) { toast(r.error); return; }
              reset();
              toast(`Imported ${r.n} row(s)` + (r.leads ? ` · ${r.leads} sent to CRM` : ""));
            }}
          >{busy ? "Importing…" : good ? `Import ${good} row${good === 1 ? "" : "s"}` : "Import rows"}</button>
        </div>
      </div>
    </main>
  );
}
