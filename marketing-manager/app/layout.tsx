import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./tokens.css";
import "./globals.css";
import "./app.css";
import "./redesign.css";
import "./dark.css";
import "./auth.css";
import "./drill.css";
import "./mobile.css";
import { Shell } from "../components/shell.tsx";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Marketing Manager · Altus Corp",
  description: "Private campaign, email and social workspace.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('mm.theme')==='dark')document.documentElement.dataset.theme='dark'}catch(e){}" }} /></head><body><Shell>{children}</Shell></body></html>;
}
