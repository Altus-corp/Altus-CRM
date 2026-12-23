"use client";
// LMS rules (screen Z7): who sees what in the LMS, and the control rules it enforces. Set once here;
// the server applies them everywhere (app/lib/lms/guard.ts). Admin edits, a Sales Manager with "View"
// sees them read-only. Every saved change is logged with the old value, new value, who and when.
import { useEffect, useMemo, useState } from "react";
import { lmsGetRules, lmsSaveRules, type LmsRulesView } from "@/app/crm/lms-actions";
import { DEFAULT_ACCESS, DEFAULT_RULES, LMS_FEATURES, LMS_ROLES, LMS_ROLE_LABELS, RULE_DEFS, type LmsRole, type LmsRules, type LmsSettings } from "@/app/lib/lms/config";
import { useCrm } from "../context";
import { Icon, fdt, toneStyle, useToast } from "../ui";

const ruleGroups = [...new Set(RULE_DEFS.map((d) => d.group))];

/** Plain-English name for a logged setting key ("access.demo_send.ambassador", "rules.watchPct"). */
function keyLabel(key: string) {
  const [kind, a, b] = key.split(".");
  if (kind === "access") return `${LMS_FEATURES.find((f) => f.k === a)?.label ?? a} · ${LMS_ROLE_LABELS[b as LmsRole] ?? b}`;
  return RULE_DEFS.find((d) => d.k === a)?.label ?? a;
}
/** Display text for a logged value, using the option labels the screen shows. */
function valueLabel(key: string, v: unknown) {
  if (v == null) return "—";
  const [kind, a] = key.split(".");
  if (kind === "access") return LMS_FEATURES.find((f) => f.k === a)?.options.find((o) => o.v === v)?.l ?? String(v);
  const d = RULE_DEFS.find((x) => x.k === a);
  if (!d) return String(v);
  if (d.kind === "bool") return v ? d.on : d.off;
  if (d.kind === "sel") return d.options.find((o) => o.v === String(v))?.l ?? String(v);
  return `${v} ${d.suffix}`;
}

/** Number box that keeps what is being typed locally and applies it (clamped to min–max) on blur or Enter. */
function NumIn({ value, min, max, step, disabled, cls, onCommit }: { value: number; min: number; max: number; step: number; disabled: boolean; cls: string; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const commit = () => { const n = Number(text); const v = text.trim() === "" || !Number.isFinite(n) ? value : Math.min(max, Math.max(min, n)); setText(String(v)); if (v !== value) onCommit(v); };
  return <input type="number" className={cls} min={min} max={max} step={step} value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />;
}

export function RulesPage() {
  const toast = useToast(); const { refresh } = useCrm();
  const [view, setView] = useState<LmsRulesView | null>(null);
  const [draft, setDraft] = useState<LmsSettings | null>(null);
  const [gen, setGen] = useState(0);
  const [busy, setBusy] = useState(false);
  const [showLog, setShowLog] = useState(20);
  useEffect(() => { let live = true; lmsGetRules().then((v) => { if (!live) return; setView(v); setDraft(v.settings ? structuredClone(v.settings) : null); }); return () => { live = false; }; }, [gen]);

  const saved = view?.settings ?? null;
  const changed = useMemo(() => {
    const out = new Set<string>();
    if (!saved || !draft) return out;
    for (const f of LMS_FEATURES) for (const r of LMS_ROLES) if (saved.access[f.k][r] !== draft.access[f.k][r]) out.add(`access.${f.k}.${r}`);
    for (const d of RULE_DEFS) if (saved.rules[d.k] !== draft.rules[d.k]) out.add(`rules.${d.k}`);
    return out;
  }, [saved, draft]);

  if (!view) return <div className="card grow"><div className="empty">Loading LMS rules…</div></div>;
  if (!view.ok || !draft || !saved) return <div className="card grow"><div className="empty">{view.message ?? "LMS rules could not be loaded."}</div></div>;
  const canEdit = view.canEdit && view.ready;

  const setAccess = (f: string, r: LmsRole, v: string) => setDraft((d) => d && ({ ...d, access: { ...d.access, [f]: { ...d.access[f as keyof typeof d.access], [r]: v } } }));
  const setRule = <K extends keyof LmsRules>(k: K, v: LmsRules[K]) => setDraft((d) => d && ({ ...d, rules: { ...d.rules, [k]: v } }));
  const save = async () => {
    setBusy(true);
    const r = await lmsSaveRules(draft);
    setBusy(false); toast(r.message);
    if (r.ok) { setGen((g) => g + 1); await refresh(); }
  };
  const resetDefaults = () => setDraft({ access: structuredClone(DEFAULT_ACCESS), rules: { ...DEFAULT_RULES } });

  return <>
    <div className="lms-head">
      <div><h2>Who sees what, and the rules the LMS enforces</h2>
        <p>Set once; the system enforces them everywhere, including exports.{view.updatedAt ? ` Last saved ${fdt(view.updatedAt)} by ${view.updatedByName ?? "CRM user"}.` : ""}{!view.canEdit ? " You have view access only." : ""}</p></div>
      <span className="sp" />
      {canEdit && <div className="lms-acts">
        {changed.size > 0 && <span className="chg"><Icon n="edit" s="s" />{changed.size} unsaved change{changed.size === 1 ? "" : "s"}</span>}
        <button className="btn" disabled={busy || !changed.size} onClick={() => setDraft(structuredClone(saved))}>Discard</button>
        <button className="btn" disabled={busy} onClick={resetDefaults} title="Fill in the built-in defaults — nothing is saved until you press Save rules">Defaults</button>
        <button className="btn red" disabled={busy || !changed.size} onClick={save}><Icon n="check" s="s" />{busy ? "Saving…" : "Save rules"}</button>
      </div>}
    </div>

    <div className="lms-grid2">
      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("lav")}><Icon n="users" /></span><h3>LMS access by role</h3></div>
        <div style={{ overflowX: "auto" }}><table className="lt">
          <thead><tr><th>Feature</th>{LMS_ROLES.map((r) => <th key={r}>{LMS_ROLE_LABELS[r]}</th>)}</tr></thead>
          <tbody>{LMS_FEATURES.map((f) => <tr key={f.k}>
            <td className="f"><b>{f.label}</b><div className="h">{f.hint}</div></td>
            {LMS_ROLES.map((r) => {
              const k = `access.${f.k}.${r}`; const locked = r === "admin";
              return <td key={r}><select className={`lms-in ${changed.has(k) ? "changed" : ""}`} value={draft.access[f.k][r]} disabled={!canEdit || locked} title={locked ? "Admin always keeps full access" : undefined} onChange={(e) => setAccess(f.k, r, e.target.value)}>
                {f.options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select></td>;
            })}
          </tr>)}</tbody>
        </table></div>
        <div className="foot">Own team = only his own Ambassadors and their leads. Team = every Sales Executive under this Sales Manager. Consultants follow the Sales Exec column. Admin always keeps full access, so the admin column cannot be lowered. Setting every feature to None for a role hides the LMS from that role.</div>
      </div>

      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("rose")}><Icon n="sliders" /></span><h3>Control rules</h3></div>
        {ruleGroups.map((g) => <div key={g} className="rg"><div className="rg-h">{g}</div>
          {RULE_DEFS.filter((d) => d.group === g).map((d) => {
            const k = `rules.${d.k}`; const cls = `lms-in ${changed.has(k) ? "changed" : ""}`; const v = draft.rules[d.k];
            return <div key={d.k} className="rr"><div className="rl"><b>{d.label}</b><span>{d.hint}</span></div><div className="rc">
              {d.kind === "num" && <span className="lms-num"><NumIn key={`${gen}-${String(v)}`} cls={cls} value={Number(v)} min={d.min} max={d.max} step={d.step ?? 1} disabled={!canEdit} onCommit={(n) => setRule(d.k, n as never)} /><span>{d.suffix}</span></span>}
              {d.kind === "bool" && <span className={`seg ${changed.has(k) ? "changed" : ""}`}><button type="button" className={v ? "on" : ""} disabled={!canEdit} onClick={() => setRule(d.k, true as never)}>{d.on}</button><button type="button" className={!v ? "on" : ""} disabled={!canEdit} onClick={() => setRule(d.k, false as never)}>{d.off}</button></span>}
              {d.kind === "sel" && <select className={cls} value={String(v)} disabled={!canEdit} onChange={(e) => setRule(d.k, (typeof DEFAULT_RULES[d.k] === "number" ? Number(e.target.value) : e.target.value) as never)}>{d.options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>}
            </div></div>;
          })}</div>)}
        <div className="foot">Rules apply from the moment they are saved.</div>
      </div>
    </div>

    <div className="card">
      <div className="card-h"><span className="hi" style={toneStyle("slate")}><Icon n="clock" /></span><h3>Change history</h3><span className="sub">{view.log.length ? `${view.log.length} change${view.log.length === 1 ? "" : "s"} logged` : "No changes yet"}</span></div>
      {view.log.length ? <div style={{ overflowX: "auto" }}><table className="lt">
        <thead><tr><th>When</th><th>Who</th><th>Setting</th><th>Change</th></tr></thead>
        <tbody>{view.log.slice(0, showLog).map((l) => <tr key={l.id}><td style={{ whiteSpace: "nowrap" }}>{fdt(l.at)}</td><td>{l.byName}</td><td>{keyLabel(l.key)}</td><td><span style={{ color: "var(--muted)" }}>{valueLabel(l.key, l.old)}</span><span className="arrow">→</span><b>{valueLabel(l.key, l.next)}</b></td></tr>)}</tbody>
      </table>{view.log.length > showLog && <div className="foot"><button className="btn sm" onClick={() => setShowLog((n) => n + 50)}>Show more</button></div>}</div>
        : <div className="empty" style={{ padding: 24 }}>Every saved change will be listed here with the old value, the new value, who changed it and when.</div>}
    </div>
  </>;
}
