import { Suspense } from "react";
import { TemplatesPage } from "@mm/components/templates";
export default function Page() { return <Suspense fallback={null}><TemplatesPage /></Suspense>; }
