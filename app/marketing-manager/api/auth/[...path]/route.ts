import { guarded } from "@mm/lib/guard";
import { getMarketingSession } from "@mm/lib/crm-user";
import { createClient } from "@/app/lib/supabase/server";
// Who is signed in, for Marketing Manager's screens. Inside the CRM there is no separate Marketing Manager login:
// signing in, passwords, 2FA and users are all handled by Altus CRM, and CRM roles decide access (crm-user.ts).

type Ctx = { params: Promise<{ path: string[] }> };

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

async function handle(request: Request, ctx: Ctx): Promise<Response> {
  const route = request.method.toUpperCase() + " " + (await ctx.params).path.join("/");
  if (route === "POST logout") {
    const supabase = await createClient();
    await supabase.auth.signOut();
    return json({ ok: true });
  }
  if (route === "GET me") {
    const { user } = await getMarketingSession();
    if (!user) return json({ error: "Please sign in again." }, 401);
    return json({ id: user.id, username: user.email.split("@")[0] || user.email, full_name: user.name, email: user.email, role: user.role, totp_enabled: false });
  }
  return json({ error: "Sign-in, passwords and users are managed in Altus CRM." }, 404);
}

export const GET = guarded(handle), POST = guarded(handle);
