import { redirect } from "next/navigation";

// Contacts became Leads (the CRM's own leads): the old address opens the Leads page, keeping any search.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams).q;
  redirect("/marketing-manager/leads" + (typeof q === "string" && q ? "?q=" + encodeURIComponent(q) : ""));
}
