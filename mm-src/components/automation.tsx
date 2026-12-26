"use client";
// PSO / BSSO automated emails (/automation): per program, the session details the emails need, the switch that
// turns the program's automation on, which template-library emails are on auto, and what was planned, held or sent.
// "Check today" plans and checks without sending. Only CRM admins can change settings or send.
import Link from "@mm/lib/nav-link";
import { useState } from "react";
import { api, ist, useApi } from "@mm/lib/client";
import { PageHeader, useMe } from "@mm/components/shell";
import { Icon } from "@mm/components/ui";

type Settings = { program: "PSO" | "BSSO"; enabled: boolean; sender_account_key: string; session_time: string | null; meeting_id: string | null; passcode: string | null; zoom_link: string | null; register_link: string | null; next_date: string | null; executive_name: string | null; executive_phone: string | null; updated_at: string };
type Row = { id: number; program: string; stage: string; event_date: string; email: string; status: string; reason: string | null; planned_for: string; sent_at: string | null; name: string };
type Data = { settings: Settings[]; counts: { program: string; stage: string; status: string; n: number }[]; recent: Row[]; auto: { program: string; stage: string; n: number }[] };
type RunOut = { planned: { added: number; candidates: number }; dry_run: boolean; checked: number; sent: number; results: { email: string; program: string; stage: string; result: string }[] };

const NAME = { PSO: "Productivity Shastra Orientation", BSSO: "Business Scale-Up Shastra Orientation" } as const;
const MAILBOX: Record<string, string> = { ps: "manan@productivityshastra.com", bss: "manan@businessscaleupshastra.com" };
const STAGES = [["registered", "Registration confirmed", "Once, when a lead gets a session date"], ["three_days", "3 days before", "3 days before the session"], ["one_day", "1 day before", "The day before the session"], ["attended", "Attended", "After the stage moves to Attended"], ["no_show", "Did not attend", "After the stage moves to Not Attended"]] as const;
const FIELDS: [keyof Settings, string, string][] = [["session_time", "Session time", "4:00 PM"], ["meeting_id", "Zoom meeting ID", "812 3456 7890"], ["passcode", "Zoom passcode", ""], ["zoom_link", "Zoom link", "https://zoom.us/j/…"], ["register_link", "Registration link", "https://…"], ["next_date", "Next session date (for no-shows)", "Saturday, 10 January"], ["executive_name", "Name to call", "Priya"], ["executive_phone", "Phone to call", "+91 …"]];
const LIB: Record<string, string> = { PSO: "PSO", BSSO: "BSS" };

function ProgramCard({ s, data, isAdmin, onSaved }: { s: Settings; data: Data; isAdmin: boolean; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map(([k]) => [k, String(s[k] ?? "")])));
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const onAuto = (stage: string) => data.auto.find((a) => a.program === LIB[s.program] && a.stage === stage)?.n ?? 0;
  const count = (status: string) => data.counts.filter((c) => c.program === s.program && c.status === status).reduce((a, c) => a + c.n, 0);
  const save = async () => { setBusy(true); setMsg(""); try { await api(`automation/${s.program}`, { method: "PUT", body: form }); setMsg("Saved."); onSaved(); } catch (e) { setMsg((e as Error).message); } setBusy(false); };
  const flip = async () => {
    if (!s.enabled && !window.confirm(`Turn on automated emails for ${NAME[s.program]}? Emails go to real leads once Marketing Manager's sending switch, the Send email approval and the mailbox password are also in place.`)) return;
    setBusy(true); setMsg(""); try { await api(`automation/${s.program}/switch`, { body: { enabled: !s.enabled } }); onSaved(); } catch (e) { setMsg((e as Error).message); } setBusy(false);
  };
  return <section className={"auto-card" + (s.enabled ? " on" : "")}>
    <div className="auto-h">
      <div><h3>{NAME[s.program]}</h3><span className="lib-small">Sends from {MAILBOX[s.sender_account_key] ?? s.sender_account_key}</span></div>
      <span className="lib-sp" />
      <label className={"lib-switch" + (isAdmin ? "" : " ro")}><input type="checkbox" checked={s.enabled} disabled={!isAdmin || busy} onChange={() => void flip()} /><span /><em>{s.enabled ? "Automation on" : "Automation off"}</em></label>
    </div>
    <div className="auto-stats"><span><b>{count("sent")}</b> sent</span><span><b>{count("planned")}</b> planned</span><span><b>{count("held")}</b> waiting</span><span><b>{count("skipped")}</b> skipped</span></div>
    <div className="auto-stages">{STAGES.map(([k, label, when]) => <div key={k} className={onAuto(k) ? "ok" : ""}>
      <b>{label}</b><small>{when}</small><span>{onAuto(k) ? `${onAuto(k)} template${onAuto(k) > 1 ? "s" : ""} on auto` : "No template on auto"}</span></div>)}</div>
    <p className="lib-small">Turn templates on for each stage in <Link href="/templates?tab=library">Email templates → Template library</Link>. A stage with no template on auto sends nothing.</p>
    <div className="auto-fields">{FIELDS.map(([k, label, ph]) => <label key={k}><span>{label}</span><input value={form[k] ?? ""} placeholder={ph} disabled={!isAdmin} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} /></label>)}</div>
    {isAdmin && <div className="auto-f"><span className="lib-small">{msg}</span><button className="lib-btn green" disabled={busy} onClick={() => void save()}>Save session details</button></div>}
  </section>;
}

export function AutomationPage() {
  const me = useMe(); const isAdmin = me?.role === "admin"; const canRun = isAdmin || me?.role === "manager";
  const { data, error, reload } = useApi<Data>("automation", [], -1);
  const [out, setOut] = useState<RunOut | null>(null); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const runIt = async (send: boolean) => {
    if (send && !window.confirm("Send the emails that are due now? They go to real leads.")) return;
    setBusy(true); setMsg("");
    try { const r = await api<RunOut>("automation/run", { body: { send } }); setOut(r); void reload(); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return <div className="lib">
    <PageHeader title="PSO and BSSO automated emails" description="Each registered lead gets the right email for their session: on registering, 3 days before, the day before, and after the session. Who gets what comes from the CRM's PSO and BSSO leads, their session date and their stage.">
      {canRun && <button className="lib-btn" disabled={busy} onClick={() => void runIt(false)}><Icon name="eye" size={15} /> {busy ? "Checking…" : "Check today (sends nothing)"}</button>}
      {isAdmin && <button className="lib-btn green" disabled={busy} onClick={() => void runIt(true)}><Icon name="paperplane" size={15} /> Send what&apos;s due</button>}
    </PageHeader>
    <div className="lib-auto-note"><Icon name="shield" size={16} /><span><b>Nothing goes out until all of these are on:</b> the program&apos;s switch below, Marketing Manager&apos;s sending switch and Send email approval (Settings), the mailbox&apos;s app password (Sending accounts), and at least one template on auto for the stage. Leads on the DND list, or who replied, bounced or opted out, are skipped.</span></div>
    {msg && <div className="lib-note">{msg}</div>}
    {error && <div className="lib-note">{error}</div>}
    {out && <div className="auto-run"><b>{out.dry_run ? "Check" : "Run"}: {out.planned.added} new planned, {out.checked} checked, {out.sent} sent.</b>
      {out.results.slice(0, 30).map((r, i) => <div key={i}><span>{r.program} · {r.stage.replace(/_/g, " ")}</span><span>{r.email}</span><span>{r.result}</span></div>)}</div>}
    {data && <div className="auto-grid">{data.settings.map((s) => <ProgramCard key={s.program + s.updated_at} s={s} data={data} isAdmin={isAdmin} onSaved={() => void reload()} />)}</div>}
    {data && <section className="auto-card"><div className="auto-h"><h3>Latest</h3></div>
      {!data.recent.length ? <div className="lib-empty">Nothing planned yet. Press Check today to plan the emails that are due.</div>
        : <div className="auto-table">{data.recent.map((r) => <div key={r.id}><span>{r.name}</span><span>{r.program} · {r.stage.replace(/_/g, " ")}</span><span>Session {r.event_date}</span><span className={"auto-st " + r.status}>{r.status}</span><span className="lib-small">{r.sent_at ? ist(r.sent_at) : r.reason ?? ""}</span></div>)}</div>}
    </section>}
  </div>;
}
