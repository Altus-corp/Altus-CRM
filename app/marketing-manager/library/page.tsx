import { redirect } from "next/navigation";
// The Template library is a tab of Email templates now.
export default function Page() { redirect("/marketing-manager/templates?tab=library"); }
