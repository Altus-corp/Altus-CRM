import { NextRequest } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { ROLE_LABELS, type AppRole } from "@/app/lib/roles";

type Recipient = { name: string; email: string; tag: string };

/** Recipient directory for the proposal email composer's To/Cc/Bcc pickers — deliberately CRM-wide (every CRM
 * user, including admins and Ambassadors, plus every lead/contact in the system), not scoped to the viewer's
 * own leads like the rest of the workspace: picking an address to send to isn't the same as being able to
 * edit that record, and a sales person legitimately needs to Cc a manager or admin on a proposal. */
export async function GET(request: NextRequest) {
  await requireUser();
  const raw = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (raw.length < 2) return Response.json({ ok: true, people: [], leads: [] });
  // Strip anything that could break a PostgREST .or() filter (commas, parens, etc.) while keeping what a
  // name or email address actually needs.
  const q = raw.replace(/[^a-zA-Z0-9@.\s-]/g, " ").trim();
  if (!q) return Response.json({ ok: true, people: [], leads: [] });
  const ql = q.toLowerCase();
  const like = `%${q}%`;
  const admin = createAdminClient();

  const [{ data: authUsers }, { data: profiles }, { data: roleRows }, { data: leadMatches }, { data: contactMatches }] = await Promise.all([
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    admin.from("profiles").select("id, first_name, last_name, full_name, is_suspended"),
    admin.from("user_roles").select("user_id, role"),
    admin.from("leads").select("first_name, last_name, email").or(`first_name.ilike.${like},last_name.ilike.${like},email.ilike.${like}`).limit(12),
    admin.from("lead_contacts").select("first_name, last_name, email").or(`first_name.ilike.${like},last_name.ilike.${like},email.ilike.${like}`).limit(12),
  ]);

  const emailById = new Map((authUsers?.users ?? []).map((u) => [u.id, u.email ?? ""]));
  const rolesByUser = new Map<string, AppRole[]>();
  (roleRows ?? []).forEach((r) => rolesByUser.set(r.user_id, [...(rolesByUser.get(r.user_id) ?? []), r.role as AppRole]));
  const nameOf = (p: { first_name: string | null; last_name: string | null; full_name: string | null }) => [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "CRM user";

  const people: Recipient[] = (profiles ?? [])
    .filter((p) => !p.is_suspended)
    .map((p) => ({ name: nameOf(p), email: emailById.get(p.id) ?? "", roles: rolesByUser.get(p.id) ?? [] }))
    .filter((p) => p.email && (p.name.toLowerCase().includes(ql) || p.email.toLowerCase().includes(ql)))
    .slice(0, 15)
    .map((p) => ({ name: p.name, email: p.email, tag: p.roles.map((r) => ROLE_LABELS[r]).join(" · ") || "CRM user" }));

  const seen = new Set<string>();
  const leads: Recipient[] = [
    ...(leadMatches ?? []).map((l) => ({ name: [l.first_name, l.last_name].filter(Boolean).join(" ") || "Lead", email: l.email ?? "" })),
    ...(contactMatches ?? []).map((c) => ({ name: [c.first_name, c.last_name].filter(Boolean).join(" ") || "Contact", email: c.email ?? "" })),
  ]
    .filter((l) => l.email)
    .filter((l) => { const k = l.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 15)
    .map((l) => ({ name: l.name, email: l.email, tag: "Lead" }));

  return Response.json({ ok: true, people, leads });
}
