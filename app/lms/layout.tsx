import type { ReactNode } from "react";
import { ToastProvider } from "@lms/components/ui/Toast";
import "./globals.css";

// Not a root layout: the CRM's app/layout.tsx already owns <html>/<body>, so this only
// wraps the /lms route tree. ./globals.css (copied from the LMS, unmodified) is a separate
// Tailwind entry point Next.js loads only for pages under /lms, so its `@theme` reset
// (LMS intentionally redefines the whole color palette) never reaches CRM pages.
export default function LmsLayout({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
