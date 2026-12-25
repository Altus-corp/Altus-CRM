// Email templates for the CRM's "New email" window: the template library (marketing.template_library →
// marketing.email_templates) plus the industry proof lines that fill {{Industry_Proof_Line}}.
// Any signed-in CRM user who can email leads may read them; nothing here changes data.
import { requireUser } from "@/app/lib/auth";
import { database } from "@mm/lib/db";

export async function GET(request: Request) {
  const user = await requireUser();
  if (!user.roles.some((r) => ["admin", "sales_executive", "sales_manager", "ambassador", "marketing_manager", "marketing_executive"].includes(r))) {
    return Response.json({ ok: false, error: "No access" }, { status: 403 });
  }
  const id = new URL(request.url).searchParams.get("id");
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const db = database();
    if (id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ ok: false, error: "Not found" }, { status: 404, headers });
      const [row] = await db.query<{ id: string; subject: string; html: string | null }>(
        `select l.id::text id, coalesce(e.subject, l.subject) subject, e.html from template_library l
         left join email_templates e on e.id = l.email_template_id where l.id = $1 and l.channel = 'email'`, [id]);
      if (!row) return Response.json({ ok: false, error: "Not found" }, { status: 404, headers });
      return Response.json({ ok: true, template: row }, { headers });
    }
    const [templates, niches] = await Promise.all([
      db.query(`select l.id::text id, l.program, l.stage, l.stage_label, l.variant, l.design, l.design_note, coalesce(e.subject, l.subject) subject, l.preheader
        from template_library l left join email_templates e on e.id = l.email_template_id
        where l.channel = 'email' and l.email_template_id is not null
        order by l.program, array_position(array['invite','registered','three_days','one_day','no_show','attended'], l.stage), l.variant`),
      db.query(`select value, match_words, pso_line, bss_line, video_name, video_link from template_niche_proof order by position, id`),
    ]);
    return Response.json({ ok: true, templates, niches }, { headers });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "Templates could not be loaded." }, { status: 500, headers });
  }
}
