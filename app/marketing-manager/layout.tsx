import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Inter } from "next/font/google";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { marketingRole } from "@mm/lib/crm-user";
import { Shell } from "@mm/components/shell";
import { CrmTopBar } from "@mm/components/crm-top-bar";
import { PwaSetup } from "@/components/pwa/PwaSetup";
import { modulesFor } from "@/app/lib/crm2/config";
import { lmsPages, lmsRoleOf, sanitizeLmsSettings } from "@/app/lib/lms/config";
import { loadLmsSettings } from "@/app/lib/lms/settings";
// The CRM's own top bar (behind its arrow) is shown here too; its styles are the CRM's, scoped to .crm2.
import "@/app/crm/crm.css";
import "@mm/styles/tokens.css";
import "@mm/styles/compat.css";
import "@mm/styles/globals.css";
import "@mm/styles/app.css";
import "@mm/styles/redesign.css";
import "@mm/styles/dark.css";
import "@mm/styles/drill.css";
import "@mm/styles/mobile.css";
import "@mm/styles/crm-bar.css";
import "@mm/styles/side-menu.css";
import "@mm/styles/align.css";
import "@/app/crm/crm-unified.css";
import "@mm/styles/crm-leads-embed.css";
import "@mm/styles/library.css";
import "@mm/styles/phone.css";

// Not a root layout: the CRM's app/layout.tsx owns <html>/<body>. Marketing Manager's own stylesheets
// (mm-src/styles, moved over unchanged) load only for pages under /marketing-manager, so they never reach
// CRM pages. compat.css restores the Tailwind 3 defaults Marketing Manager was designed with.
const inter = Inter({ subsets: ["latin"], display: "swap" });

export const instant = false;

export const metadata: Metadata = {
  title: "Marketing Manager · Altus Corp",
  description: "Private campaign, email and social workspace.",
  robots: { index: false, follow: false },
  // One installable app for the CRM and Marketing Manager (public/crm.webmanifest, scope "/").
  manifest: "/crm.webmanifest",
  appleWebApp: { capable: true, title: "Altus CRM", statusBarStyle: "default" },
  icons: { apple: "/pwa/apple-touch-icon.png" },
};
export const viewport: Viewport = { themeColor: "#1F6B45", width: "device-width", initialScale: 1, viewportFit: "cover" };

const themeScript = "try{if(localStorage.getItem('mm.theme')==='dark')document.documentElement.dataset.theme='dark'}catch(e){}";

export default async function MarketingManagerLayout({ children }: { children: ReactNode }) {
  await connection();
  // The CRM sign-in is Marketing Manager's sign-in; CRM roles decide who can open it (mm-src/lib/crm-user.ts).
  const user = await requireUser();
  if (!marketingRole(user.roles)) redirect("/crm");
  // Same modules, for the same roles, as the CRM's own top bar (LMS shows only where the CRM shows it).
  const lmsRole = lmsRoleOf(user.roles);
  const lmsState = await loadLmsSettings().catch(() => ({ ready: false, settings: sanitizeLmsSettings({}) }));
  const lmsNav = lmsPages(lmsRole, lmsState.settings.access);
  const mods = modulesFor(user.roles, { visible: lmsState.ready ? lmsNav.length > 0 : lmsRole === "admin" });
  return <>
    <style>{`:root{--mm-inter:${inter.style.fontFamily}}`}</style>
    <script dangerouslySetInnerHTML={{ __html: themeScript }} />
    <CrmTopBar mods={mods} />
    <Shell>{children}</Shell>
    <PwaSetup />
  </>;
}
