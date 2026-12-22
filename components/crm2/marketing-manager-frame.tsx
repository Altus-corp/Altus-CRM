"use client";

// Marketing Manager module (top bar; address /crm/marketing-kpi): Marketing Manager is part of this app
// under /marketing-manager (app/marketing-manager, mm-src) and uses the whole page, so the tab sends the
// browser there. A full page load keeps Marketing Manager's own styles apart from the CRM screen it came from.
import { useEffect } from "react";

const MM_URL = "/marketing-manager";

export function MarketingManagerFrame() {
  useEffect(() => { window.location.replace(MM_URL); }, []);
  return <div className="soonbox"><div className="tile" style={{ padding: 20, textAlign: "center" }}><span className="ts">Opening Marketing Manager…</span></div></div>;
}
