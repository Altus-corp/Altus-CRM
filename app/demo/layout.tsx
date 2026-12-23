import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

// The prospect's demo watch page (LMS phase 5 · C1). Public: opened from a tracked link with no login.
// Never indexed by search engines, and the link (which is the key) is never sent on as a referrer.
export const metadata: Metadata = { title: "Altus · Demo video", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const viewport: Viewport = { themeColor: "#C8102E", width: "device-width", initialScale: 1 };

export const instant = false;

export default function DemoLayout({ children }: { children: ReactNode }) {
  return children;
}
