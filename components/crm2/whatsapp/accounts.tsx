"use client";
// WhatsApp Accounts — connect, test, activate/deactivate and set the default account.
// The access token is write-only by design: it is sent once to the server, encrypted there, and the UI
// only ever gets the last 4 characters back (see app/lib/whatsapp/accounts.ts → toAccount).
import { useState } from "react";
import { waAddAccount, waTestAccount, waUpdateAccount } from "@/app/crm/whatsapp-actions";
import type { WaAccount } from "@/app/lib/whatsapp/types";
import { DataTable, type Col } from "../DataTable";
import { Icon, Pill, Win, fdt, useToast } from "../ui";
import type { WaScreenProps } from "./WhatsAppApp";

const STATUS_TONE = { connected: "mint", pending: "butter", error: "rose", disconnected: "slate" } as const;

export function AccountsScreen({ state, reload, onAdd }: WaScreenProps & { onAdd: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [edit, setEdit] = useState<WaAccount | null>(null);
  const can = state.canManageAccounts;

  const run = async (id: string, label: string, fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(id + label); const r = await fn(); setBusy(""); toast(r.message); if (r.ok) await reload();
  };

  const cols: Col<WaAccount>[] = [
    { k: "name", label: "Account", group: false, render: (a) => <span><b>{a.name}</b>{a.isDefault && <span className="lbl" style={{ marginLeft: 6 }}>default</span>}{a.description && <span style={{ display: "block", color: "var(--muted)", fontSize: 11 }}>{a.description}</span>}</span> },
    { k: "displayPhoneNumber", label: "Phone number", render: (a) => a.displayPhoneNumber || <span style={{ color: "var(--faint)" }}>—</span> },
    { k: "verifiedName", label: "Verified name", render: (a) => a.verifiedName || <span style={{ color: "var(--faint)" }}>—</span> },
    { k: "phoneNumberId", label: "Phone Number ID" },
    { k: "wabaId", label: "WABA ID" },
    { k: "tokenLast4", label: "Token", group: false, render: (a) => <code style={{ fontSize: 11 }}>••••{a.tokenLast4 || "••••"}</code> },
    { k: "status", label: "Status", groupTone: (a) => STATUS_TONE[a.status] ?? "slate", render: (a) => <Pill tone={a.isActive ? STATUS_TONE[a.status] ?? "slate" : "slate"}>{a.isActive ? a.status : "disconnected"}</Pill> },
    { k: "lastVerifiedAt", label: "Last checked", group: false, render: (a) => (a.lastVerifiedAt ? fdt(a.lastVerifiedAt) : <span style={{ color: "var(--faint)" }}>never</span>) },
    { k: "act", label: "Actions", group: false, render: (a) => <span style={{ display: "inline-flex", gap: 6 }}>
      <button type="button" className="btn sm" disabled={!!busy} onClick={() => void run(a.id, "test", () => waTestAccount(a.id))}><Icon n="refresh" s="s" /> {busy === a.id + "test" ? "Testing…" : "Test"}</button>
      {can && <button type="button" className="btn sm" onClick={() => setEdit(a)}><Icon n="edit" s="s" /> Edit</button>}
      {can && <button type="button" className="btn sm" disabled={!!busy} onClick={() => void run(a.id, "act", () => waUpdateAccount(a.id, { isActive: !a.isActive }))}>{a.isActive ? "Disconnect" : "Reconnect"}</button>}
    </span> },
  ];

  return <>
    <div className="bar" style={{ flex: "none" }}>
      <span className="lbl">{state.accounts.length} connected</span>
      <span className="sample" style={{ marginLeft: "auto" }}>Disconnecting keeps all history — campaigns, chats and billing for that account stay readable.</span>
      {can && <button type="button" className="btn red sm" onClick={onAdd}><Icon n="plus" s="s" /> Add WhatsApp account</button>}
    </div>
    {state.accounts.length === 0
      ? <div className="empty">No WhatsApp Business account connected yet.{can ? " Use “Add WhatsApp account” to connect the first one." : " Ask an admin or Marketing Manager to connect one."}</div>
      : <DataTable<WaAccount> id="wa-accounts" rows={state.accounts} cols={cols} frozen={1} exportName="WhatsApp accounts" />}
    {edit && <EditAccountModal account={edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await reload(); }} />}
  </>;
}

const FIELD = (label: string, value: string, set: (v: string) => void, extra?: { type?: string; placeholder?: string; hint?: string }) =>
  <div className="fld"><label>{label}</label><input type={extra?.type ?? "text"} value={value} placeholder={extra?.placeholder} onChange={(e) => set(e.target.value)} />{extra?.hint && <span style={{ display: "block", marginTop: 3, fontSize: 10.5, color: "var(--faint)" }}>{extra.hint}</span>}</div>;

export function AddAccountModal({ onClose, onSaved }: { onClose: () => void; onSaved: (accountId: string) => void }) {
  const toast = useToast();
  const [v, setV] = useState({ name: "", wabaId: "", phoneNumberId: "", displayPhoneNumber: "", accessToken: "", metaAppId: "", description: "" });
  const [isDefault, setIsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof v) => (x: string) => setV((p) => ({ ...p, [k]: x }));
  const ready = v.name.trim() && v.wabaId.trim() && v.phoneNumberId.trim() && v.accessToken.trim();

  const save = async () => {
    setBusy(true); setError("");
    const r = await waAddAccount({ ...v, isDefault });
    setBusy(false);
    if (!r.ok || !r.account) { setError(r.message); return; }
    toast(r.message); onSaved(r.account.id);
  };

  return <Win small title="Add WhatsApp Business account" onClose={onClose}><div className="win-b">
    <div className="fgrid">
      {FIELD("Account name *", v.name, set("name"), { placeholder: "Altus Main" })}
      {FIELD("WhatsApp Business Account ID (WABA) *", v.wabaId, set("wabaId"), { placeholder: "1234567890", hint: "Numeric id from Meta Business Manager" })}
      {FIELD("Phone Number ID *", v.phoneNumberId, set("phoneNumberId"), { placeholder: "1234567890", hint: "The numeric id, not the phone number" })}
      {FIELD("WhatsApp business phone number", v.displayPhoneNumber, set("displayPhoneNumber"), { placeholder: "+91 XXXXX XXXXX", hint: "Filled in from Meta if left blank" })}
      {FIELD("Access token *", v.accessToken, set("accessToken"), { type: "password", hint: "Encrypted on save · shown only as ••••last4 afterwards" })}
      {FIELD("Meta App ID", v.metaAppId, set("metaAppId"), { placeholder: "Optional" })}
      {FIELD("Description", v.description, set("description"), { placeholder: "Optional — e.g. which team uses this number" })}
      <div className="fld"><label>Default account</label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>
          <input type="checkbox" className="cb" checked={isDefault} onChange={() => setIsDefault((x) => !x)} /> Select this account by default
        </label></div>
    </div>
    {error && <div style={{ padding: "0 14px" }}><div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div></div>}
    <div style={{ padding: 14, display: "flex", gap: 8, alignItems: "center" }}>
      <span style={{ color: "var(--muted)", fontSize: 11.5, flex: 1 }}>The credentials are checked against Meta before the account is saved, so a wrong id or an expired token is caught here.</span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || !ready} onClick={() => void save()}><Icon n="check" s="s" /> {busy ? "Checking with Meta…" : "Connect account"}</button>
    </div>
  </div></Win>;
}

function EditAccountModal({ account, onClose, onSaved }: { account: WaAccount; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(account.name);
  const [description, setDescription] = useState(account.description);
  const [metaAppId, setMetaAppId] = useState(account.metaAppId);
  const [wabaId, setWabaId] = useState(account.wabaId);
  const [accessToken, setAccessToken] = useState("");
  const [isDefault, setIsDefault] = useState(account.isDefault);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Win small title={`Edit · ${account.name}`} onClose={onClose}><div className="win-b">
    <div className="fgrid">
      {FIELD("Account name", name, setName)}
      {FIELD("WABA ID", wabaId, setWabaId)}
      {FIELD("Meta App ID", metaAppId, setMetaAppId)}
      {FIELD("Description", description, setDescription)}
      {FIELD("Replace access token", accessToken, setAccessToken, { type: "password", hint: `Leave blank to keep the stored token (••••${account.tokenLast4 || "••••"})` })}
      <div className="fld"><label>Default account</label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>
          <input type="checkbox" className="cb" checked={isDefault} onChange={() => setIsDefault((x) => !x)} /> Select this account by default
        </label></div>
      <div className="fld"><label>Phone Number ID</label><input value={account.phoneNumberId} readOnly /><span style={{ display: "block", marginTop: 3, fontSize: 10.5, color: "var(--faint)" }}>Fixed — it is how incoming webhooks are matched to this account.</span></div>
    </div>
    {error && <div style={{ padding: "0 14px" }}><div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div></div>}
    <div style={{ padding: 14, display: "flex", gap: 8, justifyContent: "flex-end" }}>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy} onClick={async () => {
        setBusy(true);
        const r = await waUpdateAccount(account.id, { name, description, metaAppId, wabaId, isDefault, ...(accessToken.trim() ? { accessToken: accessToken.trim() } : {}) });
        setBusy(false);
        if (!r.ok) { setError(r.message); return; }
        toast(r.message); onSaved();
      }}><Icon n="check" s="s" /> {busy ? "Saving…" : "Save"}</button>
    </div>
  </div></Win>;
}
