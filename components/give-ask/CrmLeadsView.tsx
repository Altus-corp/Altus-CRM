"use client";
// Leads created by "Transfer to lead". Export CSV is the hand-off to the main CRM until a real API exists.
import { downloadCsv, toCsv } from "@/app/lib/give-ask/csv";
import type { GiveAskStore } from "@/app/lib/give-ask/store";
import { fullName } from "@/app/lib/give-ask/utils";

export function CrmLeadsView({ store }: { store: GiveAskStore }) {
  const rows = [...store.db.leads].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <main className="page col">
      <div className="card" style={{ width: "100%" }}>
        <div className="row">
          <h2>Leads transferred to Sales CRM</h2>
          <button
            type="button"
            className="btn sm"
            onClick={() => downloadCsv("sales-crm-leads.csv", toCsv([
              ["First name", "Last name", "Company", "Introducer", "Introducer cell", "Status", "Transferred on"],
              ...rows.map((l) => [l.fn, l.ln, l.co, l.introducerName, l.introducerCell, l.status, l.createdAt.slice(0, 10)]),
            ]))}
          >↓ Export CSV</button>
        </div>
        <div className="small">Created when &quot;Transfer to lead&quot; is switched on for a give. The introducer is attached to every lead.</div>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Lead</th><th>Company</th><th>Introducer</th><th>Introducer cell</th><th>Status</th><th>Transferred</th></tr></thead>
            <tbody>
              {rows.length ? rows.map((l) => (
                <tr key={l.id}>
                  <td>{fullName(l) || "—"}</td>
                  <td>{l.co || "—"}</td>
                  <td>{l.introducerName}</td>
                  <td>{l.introducerCell}</td>
                  <td><span className="pill gold">{l.status}</span></td>
                  <td>{new Date(l.createdAt).toLocaleDateString("en-IN")}</td>
                </tr>
              )) : <tr><td colSpan={6} className="empty">No leads yet. Switch on &quot;Transfer to lead&quot; on a give.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
