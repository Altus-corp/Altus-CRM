import { Suspense } from "react";
import { SocialPage } from "@mm/components/social";
export default function Page() { return <Suspense fallback={null}><SocialPage /></Suspense>; }
