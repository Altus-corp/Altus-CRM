import { Suspense } from "react";
import { SocialPage } from "../../components/social.tsx";
export default function Page() { return <Suspense fallback={null}><SocialPage /></Suspense>; }
