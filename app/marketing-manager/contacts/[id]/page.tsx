import { redirect } from "next/navigation";

// A contact is a CRM lead (marketing.contacts shows the CRM's leads with the same id), so its old page opens the lead.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect("/marketing-manager/leads/" + encodeURIComponent(id));
}
