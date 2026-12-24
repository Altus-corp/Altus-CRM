import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { SettingsPage } from "@mm/components/settings";

export const instant = false;

export default async function Page() {
  await connection();
  const user = await requireUser();
  return <SettingsPage isAdmin={user.roles.includes("admin")} />;
}
