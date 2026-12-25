import type { Metadata, Viewport } from "next";
import { Suspense, type ReactNode } from "react";
import { Inter } from "next/font/google";
import "./crm.css";
import "@mm/styles/tokens.css";
import "./crm-unified.css";
import "@mm/styles/lead-screen.css";
import "./lead-screen-crm.css";
import { FloatingAgentBot } from "@mm/components/floating-agent-bot";
import { PwaSetup } from "@/components/pwa/PwaSetup";

// Altus CRM v2 lives under /crm. The classic CRM under /dashboard is untouched, so both run side by side.
export const metadata: Metadata = { title: "Altus CRM", manifest: "/crm.webmanifest", appleWebApp: { capable: true, title: "Altus CRM", statusBarStyle: "default" }, icons: { apple: "/pwa/apple-touch-icon.png" } };
export const viewport: Viewport = { themeColor: "#1F6B45", viewportFit: "cover", width: "device-width", initialScale: 1, maximumScale: 1 };

export const instant = false;

// Marketing Manager's typeface, so the CRM and Marketing Manager read as one system (crm-unified.css).
const inter = Inter({ subsets: ["latin"], display: "swap" });

export default function CrmLayout({ children }: { children: ReactNode }) {
  // The Altus agent (Marketing Manager's bot), the one assistant across the CRM and Marketing Manager.
  return <><style>{`:root{--mm-inter:${inter.style.fontFamily}}`}</style>{children}<Suspense fallback={null}><FloatingAgentBot /></Suspense><PwaSetup /></>;
}
