"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import { DrillView, specFromQuery } from "../../components/drill.tsx";

/** Shareable, URL-filtered People list: /people?metric=reply&from=...&to=... (same whitelisted spec as the drawer). */
function People() {
  const sp = useSearchParams();
  const key = sp.toString();
  const spec = useMemo(() => { const p = new URLSearchParams(key); const title = p.get("title"); const expected = p.get("expected"); p.delete("title"); p.delete("expected"); return { spec: specFromQuery(p), title, expected }; }, [key]);
  if (!spec.spec) return <div className="card"><div className="empty">Pick a number anywhere in the app to see the people behind it. <Link href="/">Back to the overview</Link></div></div>;
  return <div className="dd-page"><DrillView spec={spec.spec} opts={{ title: spec.title ?? undefined, expected: spec.expected ? Number(spec.expected) : undefined }} /></div>;
}
export default function Page() { return <Suspense fallback={<div className="loading"><span />Loading…</div>}><People /></Suspense>; }
