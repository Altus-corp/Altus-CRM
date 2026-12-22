"use client";

// Marketing Manager module (top bar; address /crm/marketing-kpi): shows Marketing Manager (its own UI, unchanged)
// inside the CRM shell. Marketing Manager is part of this app, under /marketing-manager (app/marketing-manager, mm-src);
// the frame keeps its own styles apart from the CRM's.
import { useState } from "react";
import { Icon } from "./ui";

const MM_URL = "/marketing-manager";

export function MarketingManagerFrame() {
  const [loaded, setLoaded] = useState(false);
  return <div style={{ flex: 1, minHeight: "calc(100vh - 150px)", display: "flex", flexDirection: "column", gap: 6 }}>
    <div style={{ display: "flex", justifyContent: "flex-end" }}>
      <a className="btn sm" href={MM_URL} target="_blank" rel="noopener"><Icon n="ext" s="s" /> Open Marketing Manager in a new tab</a>
    </div>
    {!loaded && <div className="soonbox"><div className="tile" style={{ padding: 20, textAlign: "center" }}><span className="ts">Loading Marketing Manager…</span></div></div>}
    <iframe title="Marketing Manager" src={MM_URL} onLoad={() => setLoaded(true)}
      style={{ flex: 1, width: "100%", border: 0, borderRadius: 10, background: "#fff", minHeight: 600 }} />
  </div>;
}
