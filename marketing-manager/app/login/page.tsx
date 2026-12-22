import { Suspense } from "react";
import { LoginScreen } from "../../components/login.tsx";
export const metadata = { title: "Sign in · Marketing Manager" };
export default function Page() { return <Suspense><LoginScreen /></Suspense>; }
