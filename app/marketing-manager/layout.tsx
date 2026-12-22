import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Inter } from "next/font/google";
import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { Shell } from "@mm/components/shell";
import "@mm/styles/tokens.css";
import "@mm/styles/compat.css";
import "@mm/styles/globals.css";
import "@mm/styles/app.css";
import "@mm/styles/redesign.css";
import "@mm/styles/dark.css";
import "@mm/styles/auth.css";
import "@mm/styles/drill.css";
import "@mm/styles/mobile.css";

// Not a root layout: the CRM's app/layout.tsx owns <html>/<body>. Marketing Manager's own stylesheets
// (mm-src/styles, moved over unchanged) load only for pages under /marketing-manager, so they never reach
// CRM pages. compat.css restores the Tailwind 3 defaults Marketing Manager was designed with.
const inter = Inter({ subsets: ["latin"], display: "swap" });

export const instant = false;

export const metadata: Metadata = {
  title: "Marketing Manager · Altus Corp",
  description: "Private campaign, email and social workspace.",
  robots: { index: false, follow: false },
};

const themeScript = "try{if(localStorage.getItem('mm.theme')==='dark')document.documentElement.dataset.theme='dark'}catch(e){}";

export default async function MarketingManagerLayout({ children }: { children: ReactNode }) {
  await connection();
  await requireUser();
  return <>
    <style>{`:root{--mm-inter:${inter.style.fontFamily}}`}</style>
    <script dangerouslySetInnerHTML={{ __html: themeScript }} />
    <Shell>{children}</Shell>
  </>;
}
