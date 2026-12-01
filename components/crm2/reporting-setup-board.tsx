"use client";
// Admin Panel → Reporting Setup — lets admin turn on a daily activity-summary email for Sales Executives /
// Sales Managers, pick what time it sends, which metrics it covers, and who receives it. Off by default.
// The actual send happens in app/api/cron/reporting-setup/route.ts, polled by the same external scheduler
// that already runs the other app/api/cron/* jobs — this page only edits the settings row it reads from.
import { useEffect, useState } from "react";
import { v2GetReportingSetup, v2PreviewReportingReport, v2SaveReportingSetup } from "@/app/crm/actions";
import { REPORT_METRICS, type ReportingSetup } from "@/app/lib/reporting-setup-shared";
import { ROLE_LABELS } from "@/app/lib/roles";
import { Icon, useToast } from "./ui";

const ROLE_CHOICES = ["sales_executive", "sales_manager", "consultant"] as const;

export function ReportingSetupPage() {
  const toast = useToast();
  const [setup, setSetup] = useState<ReportingSetup | null>(null);
  const [recipientsText, setRecipientsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [nowIst, setNowIst] = useState("");

  // Nothing configured yet (first visit) defaults the recipient box to the admin's own email — they can
  // still add more, comma-separated, or remove it entirely before saving.
  useEffect(() => { v2GetReportingSetup().then((s) => { setSetup(s); setRecipientsText(s.recipientEmails.length ? s.recipientEmails.join(", ") : s.adminEmail); }).catch(() => toast("Unable to load Reporting Setup.")); }, [toast]);

  // Updates automatically whenever the role/metric selection changes (debounced) — shows exactly what today's
  // email would look like with the current, not-yet-saved selection.
  useEffect(() => {
    if (!setup) return;
    const t = setTimeout(() => {
      setPreviewing(true);
      v2PreviewReportingReport(setup.roles, setup.metrics).then(setPreview).catch(() => toast("Unable to load the preview.")).finally(() => setPreviewing(false));
    }, 350);
    return () => clearTimeout(t);
  }, [setup?.roles, setup?.metrics, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const tick = () => setNowIst(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date()));
    tick(); const id = setInterval(tick, 30_000); return () => clearInterval(id);
  }, []);

  if (!setup) return <div className="empty">Loading…</div>;

  const toggleRole = (role: string) => setSetup((s) => (s ? { ...s, roles: s.roles.includes(role) ? s.roles.filter((r) => r !== role) : [...s.roles, role] } : s));
  const toggleMetric = (key: string) => setSetup((s) => (s ? { ...s, metrics: s.metrics.includes(key) ? s.metrics.filter((m) => m !== key) : [...s.metrics, key] } : s));

  const save = async () => {
    if (!setup) return;
    setSaving(true);
    const recipientEmails = recipientsText.split(",").map((e) => e.trim()).filter(Boolean);
    const r = await v2SaveReportingSetup({ ...setup, recipientEmails });
    setSaving(false);
    toast(r.message);
    if (r.ok) setSetup({ ...setup, recipientEmails });
  };

  return <div style={{ padding: 16, display: "grid", gridTemplateColumns: "minmax(0,480px) 1fr", gap: 20, alignItems: "start" }}>
    <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
      <div>
        <h3 style={{ margin: "0 0 4px" }}>Reporting Setup</h3>
        <p style={{ color: "var(--muted)", fontSize: 12.5, margin: 0 }}>Send yourself (or anyone) a daily activity-summary email for your sales team — calls, proposals, meetings and activity resolution updates. Off by default.</p>
      </div>

      <label className="panel" style={{ padding: 14, display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
        <input type="checkbox" className="cb" checked={setup.enabled} onChange={(e) => setSetup({ ...setup, enabled: e.target.checked })} />
        <span><b>{setup.enabled ? "On" : "Off"}</b> — {setup.enabled ? "a daily report will be emailed automatically." : "no report will be sent."}</span>
      </label>

      <div className="fld">
        <label>Send at — India time (IST)</label>
        <input type="time" value={setup.sendTime.slice(0, 5)} onChange={(e) => setSetup({ ...setup, sendTime: e.target.value })} style={{ maxWidth: 160 }} />
        <p style={{ margin: "6px 0 0", fontSize: 11, color: "var(--muted)", display: "flex", alignItems: "center", gap: 5 }}><Icon n="clock" s="s" /> This is always IST (Asia/Kolkata), regardless of your own device&apos;s time zone — it&apos;s {nowIst} in India right now.</p>
      </div>

      <div>
        <div className="lbl" style={{ marginBottom: 8 }}>Whose activity to include</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
          {ROLE_CHOICES.map((role) => <label key={role} style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}><input type="checkbox" className="cb" checked={setup.roles.includes(role)} onChange={() => toggleRole(role)} /> {ROLE_LABELS[role]}</label>)}
        </div>
      </div>

      <div>
        <div className="lbl" style={{ marginBottom: 8 }}>What to include</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
          {REPORT_METRICS.map((m) => <label key={m.key} style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}><input type="checkbox" className="cb" checked={setup.metrics.includes(m.key)} onChange={() => toggleMetric(m.key)} /> {m.label}</label>)}
        </div>
      </div>

      <div className="fld"><label>Recipient emails (comma-separated)</label><input value={recipientsText} onChange={(e) => setRecipientsText(e.target.value)} placeholder="you@company.com, manager@company.com" /></div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}><button type="button" className="btn red" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save"}</button></div>
    </div>

    <div className="panel" style={{ minHeight: 0, position: "sticky", top: 0 }}>
      <div className="panel-h"><span className="lbl">Email preview</span><span style={{ color: "var(--muted)", fontSize: 11.5 }}>{previewing ? "Updating…" : "Using today's real data"}</span></div>
      <div style={{ padding: 10 }}>
        <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>Subject</div>
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10 }}>{preview?.subject ?? "—"}</div>
        <iframe title="Report email preview" srcDoc={preview?.html ?? "<p style='font-family:Arial;color:#9ca3af;padding:16px'>Loading…</p>"} style={{ width: "100%", height: 560, border: "1px solid var(--line)", borderRadius: 10, background: "#fff" }} />
      </div>
    </div>
  </div>;
}
