"use client";
// Email Accounts — ported from Marketing-Manager components/accounts.tsx, in the CRM's own look
// (DataTable + Win + .fld). Admin / Marketing Manager manage; Marketing Executives only see the list.
// The App Password is write-only: sent once, encrypted on the server, shown afterwards as ••••last4.
import { useState } from "react";
import type { EmailAccount, EmailAccountInput, EmailProduct } from "@/app/lib/email/types";
import { DataTable, type Col } from "../DataTable";
import { Icon, Pill, Win, fdt, useToast } from "../ui";
import { emApi } from "./api";
import type { EmailScreenProps } from "./EmailApp";

const STATUS_TONE = { active: "mint", paused: "butter", error: "rose", disabled: "slate" } as const;

export function AccountsScreen({ state, reload }: EmailScreenProps) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [edit, setEdit] = useState<EmailAccount | "new" | null>(null);
  const can = state.canManageAccounts;
  const productName = (id: string) => state.products.find((p) => p.id === id)?.code ?? "—";

  const run = async (key: string, fn: () => Promise<{ message?: string }>, reloadAfter = true) => {
    setBusy(key);
    try { const r = await fn(); toast(r.message ?? "Done."); if (reloadAfter) await reload(); }
    catch (e) { toast(e instanceof Error ? e.message : "Failed."); }
    finally { setBusy(""); }
  };
  const activate = (a: EmailAccount) => {
    if (!confirm(`Activate ${a.email}?\n\nIt sends nothing on its own — only running campaigns send, and only while the master send switch is Test or Live.`)) return;
    void run(a.id + "st", () => emApi(`accounts/${a.id}/status`, { body: { status: "active" } }));
  };
  const remove = (a: EmailAccount) => {
    if (!confirm(`Remove ${a.email}? Its stored password is erased.`)) return;
    void run(a.id + "del", () => emApi(`accounts/${a.id}`, { method: "DELETE" }));
  };

  const cols: Col<EmailAccount>[] = [
    { k: "email", label: "Mailbox", group: false, render: (a) => <span><b>{a.displayName || a.email}</b><span style={{ display: "block", color: "var(--muted)", fontSize: 11 }}>{a.email} · {a.key}</span></span> },
    { k: "status", label: "Status", groupTone: (a) => STATUS_TONE[a.status] ?? "slate", render: (a) => <span title={a.statusMessage}><Pill tone={STATUS_TONE[a.status] ?? "slate"}>{a.status}</Pill></span> },
    { k: "dailyCap", label: "Daily cap", num: true },
    { k: "sentToday", label: "Sent today", num: true },
    { k: "window", label: "Window (IST)", val: (a) => `${a.sendWindowStart}–${a.sendWindowEnd}` },
    { k: "minGapSeconds", label: "Gap (sec)", num: true },
    { k: "products", label: "Products", val: (a) => a.productIds.map(productName).join(", ") || "All" },
    ...(can ? [
      { k: "login", label: "Login", group: false, render: (a: EmailAccount) => <span style={{ fontSize: 11 }}>{a.smtpHost}:{a.smtpPort} · <code>••••{a.secretLast4 || "••••"}</code></span> },
      { k: "verifiedSmtpAt", label: "Last test", group: false, render: (a: EmailAccount) => a.verifiedSmtpAt ? <span style={{ color: "#216B45" }}>✓ {fdt(a.verifiedSmtpAt)}</span> : a.statusMessage ? <span style={{ color: "#B42318", fontSize: 11 }} title={a.statusMessage}>✗ failed</span> : <span style={{ color: "var(--faint)" }}>never</span> },
      { k: "inbox", label: "Inbox check", group: false, render: (a: EmailAccount) => a.inboxStatus === "failed"
        ? <span style={{ color: "#B42318", fontSize: 11 }} title={a.inboxError ?? ""}>✗ failed</span>
        : a.inboxCheckedAt ? <span style={{ fontSize: 11 }} title={a.inboxStatus ?? ""}>✓ {fdt(a.inboxCheckedAt)}</span> : <span style={{ color: "var(--faint)" }}>never</span> },
      { k: "act", label: "Actions", group: false, render: (a: EmailAccount) => <span style={{ display: "inline-flex", gap: 6 }}>
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => void run(a.id + "t", () => emApi<{ passed: boolean }>(`accounts/${a.id}/test`, { body: {} }))}><Icon n="refresh" s="s" /> {busy === a.id + "t" ? "Testing…" : "Test connection"}</button>
        <button type="button" className="btn sm" disabled={!!busy} title={`Sends one email to ${state.userEmail}`} onClick={() => void run(a.id + "ts", () => emApi(`accounts/${a.id}/test-send`, { body: {} }), false)}><Icon n="send" s="s" /> {busy === a.id + "ts" ? "Sending…" : "Send test to me"}</button>
        <button type="button" className="btn sm" disabled={!!busy || !a.verifiedSmtpAt} title={a.verifiedSmtpAt ? "Read this inbox now for replies, bounces and opt-outs (read-only)" : "Run Test connection first"} onClick={() => void run(a.id + "ib", () => emApi(`accounts/${a.id}/inbox`, { body: {} }))}><Icon n="mail" s="s" /> {busy === a.id + "ib" ? "Checking…" : "Check inbox"}</button>
        <button type="button" className="btn sm" onClick={() => setEdit(a)}><Icon n="edit" s="s" /> Edit</button>
        {a.status === "active"
          ? <button type="button" className="btn sm" disabled={!!busy} onClick={() => void run(a.id + "st", () => emApi(`accounts/${a.id}/status`, { body: { status: "paused" } }))}>Pause</button>
          : <button type="button" className="btn sm" disabled={!!busy || !a.verifiedSmtpAt} title={a.verifiedSmtpAt ? "" : "Run Test connection first"} onClick={() => activate(a)}>Activate</button>}
        <button type="button" className="btn sm ghost" disabled={!!busy} title="Remove" onClick={() => remove(a)}><Icon n="x" s="s" /></button>
      </span> },
    ] as Col<EmailAccount>[] : []),
  ];

  return <>
    <div className="bar" style={{ flex: "none" }}>
      <span className="lbl">{state.accounts.length} mailbox{state.accounts.length === 1 ? "" : "es"}</span>
      <span className="sample" style={{ marginLeft: "auto" }}>New mailboxes start paused. Nothing is sent until campaigns run with the master switch on. Inboxes are read every 10 minutes for replies, bounces and opt-outs.</span>
      {can && <button type="button" className="btn red sm" onClick={() => setEdit("new")}><Icon n="plus" s="s" /> Add mailbox</button>}
    </div>
    {state.accounts.length === 0
      ? <div className="empty">No sending mailbox yet.{can ? " Use “Add mailbox” to connect a Gmail account with an App Password." : " Ask an admin or Marketing Manager to add one."}</div>
      : <DataTable<EmailAccount> id="em-accounts" rows={state.accounts} cols={cols} frozen={1} exportName="Email accounts" />}
    {edit && <AccountModal account={edit === "new" ? null : edit} products={state.products} onClose={() => setEdit(null)} onSaved={async (msg) => { setEdit(null); toast(msg); await reload(); }} />}
  </>;
}

const blankInput = (): EmailAccountInput => ({
  key: "", email: "", displayName: "", smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecurity: "ssl", imapHost: "imap.gmail.com", imapPort: 993,
  username: "", secret: "", dailyCap: 50, warmupStartCap: null, warmupStep: null, warmupStepEveryDays: 7,
  sendWindowStart: "11:30", sendWindowEnd: "19:30", minGapSeconds: 60, productIds: [], signatureHtml: "",
});
const fromAccount = (a: EmailAccount): EmailAccountInput => ({
  key: a.key, email: a.email, displayName: a.displayName, smtpHost: a.smtpHost, smtpPort: a.smtpPort, smtpSecurity: a.smtpSecurity, imapHost: a.imapHost, imapPort: a.imapPort,
  username: a.username, secret: "", dailyCap: a.dailyCap, warmupStartCap: a.warmupStartCap, warmupStep: a.warmupStep, warmupStepEveryDays: a.warmupStepEveryDays,
  sendWindowStart: a.sendWindowStart, sendWindowEnd: a.sendWindowEnd, minGapSeconds: a.minGapSeconds, productIds: a.productIds, signatureHtml: a.signatureHtml,
});
const hint = (t: string) => <span style={{ display: "block", marginTop: 3, fontSize: 10.5, color: "var(--faint)" }}>{t}</span>;

function AccountModal({ account, products, onClose, onSaved }: { account: EmailAccount | null; products: EmailProduct[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [v, setV] = useState<EmailAccountInput>(() => (account ? fromAccount(account) : blankInput()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof EmailAccountInput>(k: K, x: EmailAccountInput[K]) => setV((p) => ({ ...p, [k]: x }));
  const num = (x: string) => (x === "" ? 0 : Number(x));
  const optNum = (x: string) => (x === "" ? null : Number(x));
  const ready = v.email.trim() && (account || v.secret?.trim());
  const preset = (sec: "ssl" | "starttls") => setV((p) => ({ ...p, smtpHost: "smtp.gmail.com", smtpPort: sec === "ssl" ? 465 : 587, smtpSecurity: sec, imapHost: "imap.gmail.com", imapPort: 993 }));

  const save = async () => {
    setBusy(true); setError("");
    try {
      const r = account ? await emApi(`accounts/${account.id}`, { method: "PATCH", body: v }) : await emApi("accounts", { body: v });
      onSaved(r.message ?? "Saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Save failed."); }
    finally { setBusy(false); }
  };

  return <Win small title={account ? `Edit · ${account.email}` : "Add sending mailbox"} onClose={onClose}><div className="win-b">
    <div className="fgrid">
      <div className="fld"><label>From email *</label><input value={v.email} placeholder="name@altuscorp.in" onChange={(e) => set("email", e.target.value)} /></div>
      <div className="fld"><label>Display name</label><input value={v.displayName} placeholder="Manan Vasa" onChange={(e) => set("displayName", e.target.value)} /></div>
      <div className="fld"><label>Short key</label><input value={v.key} placeholder="e.g. altus" onChange={(e) => set("key", e.target.value)} />{hint("Defaults to the part before @")}</div>
      <div className="fld"><label>{account ? "Replace App Password" : "Gmail App Password *"}</label><input type="password" autoComplete="new-password" value={v.secret ?? ""} onChange={(e) => set("secret", e.target.value)} />
        {hint(account ? `Leave blank to keep the stored one (••••${account.secretLast4 || "••••"})` : "Google Account → Security → App passwords. Encrypted on save.")}</div>
      <div className="fld"><label>SMTP host</label><input value={v.smtpHost} onChange={(e) => set("smtpHost", e.target.value)} />
        <span style={{ display: "flex", gap: 6, marginTop: 4 }}><button type="button" className="btn sm" onClick={() => preset("ssl")}>Gmail 465 SSL</button><button type="button" className="btn sm" onClick={() => preset("starttls")}>Gmail 587 TLS</button></span></div>
      <div className="fld"><label>SMTP port</label><input type="number" value={v.smtpPort} onChange={(e) => set("smtpPort", num(e.target.value))} /></div>
      <div className="fld"><label>Security</label><select value={v.smtpSecurity} onChange={(e) => set("smtpSecurity", e.target.value as EmailAccountInput["smtpSecurity"])}><option value="ssl">SSL/TLS (465)</option><option value="starttls">STARTTLS (587)</option><option value="none">None</option></select></div>
      <div className="fld"><label>Username</label><input value={v.username} placeholder="defaults to the email" onChange={(e) => set("username", e.target.value)} /></div>
      <div className="fld"><label>IMAP host (bounces & replies)</label><input value={v.imapHost} onChange={(e) => set("imapHost", e.target.value)} />{hint("Used from Phase 5")}</div>
      <div className="fld"><label>Daily cap</label><input type="number" value={v.dailyCap} onChange={(e) => set("dailyCap", num(e.target.value))} /></div>
      <div className="fld"><label>Send window start (IST)</label><input type="time" value={v.sendWindowStart} onChange={(e) => set("sendWindowStart", e.target.value)} /></div>
      <div className="fld"><label>Send window end (IST)</label><input type="time" value={v.sendWindowEnd} onChange={(e) => set("sendWindowEnd", e.target.value)} /></div>
      <div className="fld"><label>Gap between emails (sec)</label><input type="number" value={v.minGapSeconds} onChange={(e) => set("minGapSeconds", num(e.target.value))} /></div>
      <div className="fld"><label>Warm-up start cap</label><input type="number" value={v.warmupStartCap ?? ""} placeholder="off" onChange={(e) => set("warmupStartCap", optNum(e.target.value))} />{hint("Optional — start low, grow to the daily cap")}</div>
      <div className="fld"><label>Warm-up step (+ per step)</label><input type="number" value={v.warmupStep ?? ""} placeholder="off" onChange={(e) => set("warmupStep", optNum(e.target.value))} /></div>
      <div className="fld"><label>Warm-up step every (days)</label><input type="number" value={v.warmupStepEveryDays} onChange={(e) => set("warmupStepEveryDays", num(e.target.value))} /></div>
    </div>
    <div style={{ padding: "0 14px 10px" }}>
      <div className="fld"><label>Sends for products</label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
          {products.map((p) => { const on = v.productIds.includes(p.id); return <button key={p.id} type="button" className={`fchip ${on ? "on" : ""}`} onClick={() => set("productIds", on ? v.productIds.filter((x) => x !== p.id) : [...v.productIds, p.id])}>{p.code}</button>; })}
        </div>{hint("None selected = any product")}</div>
    </div>
    <div style={{ padding: "0 14px 10px" }}>
      <div className="fld"><label>Signature (HTML)</label><textarea rows={3} value={v.signatureHtml} placeholder="<b>Manan Vasa</b><br>Altus Corp" onChange={(e) => set("signatureHtml", e.target.value)} /></div>
    </div>
    {error && <div style={{ padding: "0 14px" }}><div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div></div>}
    <div style={{ padding: 14, display: "flex", gap: 8, alignItems: "center" }}>
      <span style={{ color: "var(--muted)", fontSize: 11.5, flex: 1 }}>{account ? "Changing the login or password pauses the mailbox until it is tested again." : "Saved paused. Then use “Test connection”."}</span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || !ready} onClick={() => void save()}><Icon n="check" s="s" /> {busy ? "Saving…" : "Save"}</button>
    </div>
  </div></Win>;
}
