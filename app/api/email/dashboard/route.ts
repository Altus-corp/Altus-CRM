// Dashboard numbers for a date range (?days=7|30|90|365). Everyone in the module can see them.
import { loadDashboard } from "@/app/lib/email/dashboard";
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";

export async function GET(request: Request) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const days = Number(new URL(request.url).searchParams.get("days") ?? 30);
    return { dashboard: await loadDashboard(user, days) };
  });
}
