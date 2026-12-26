// Template library (emails + WhatsApp drafts written for Productivity Shastra and Business Scale-Up Shastra),
// the auto switches admins turn on from the admin panel, and the replies inbox across the five mailboxes.
// Tables: marketing.template_library / template_copy / template_niche_proof (20261226_marketing_template_*.sql),
// emails in marketing.email_templates, WhatsApp drafts in public.whatsapp_templates (Mayur's tables).
import { checkInboxes, inboxStatus } from "@mm/lib/inbox-check";
import { getMarketingSession } from "@mm/lib/crm-user";
import type { Caller } from "@mm/lib/api/auth";
import { HttpError, int, route, str, uuid } from "@mm/lib/api/v1";
import { overview as autoOverview, run as autoRun, SETTING_FIELDS, type Program } from "@mm/lib/session-auto";

type LibRow = {
  id: string; channel: "email" | "whatsapp"; program: string; stage: string; stage_label: string; variant: number;
  design: string | null; design_note: string | null; name: string; subject: string | null; preheader: string | null;
  merge_tags: string[]; email_template_id: string | null; whatsapp_template_id: string | null;
  auto_enabled: boolean; auto_updated_at: string | null; wa_status: string | null; wa_name: string | null; wa_body: string | null; wa_category: string | null;
};

async function sessionRole() {
  const s = await getMarketingSession();
  return s.user ? s.user : null;
}

export function registerLibrary() {
  route("GET", "library", "Template library: every prepared email and WhatsApp template, with its stage, program, design and auto switch (?channel=email|whatsapp&program=PSO|BSS)", async ({ db, query }) => {
    const channel = str(query.get("channel"), 20), program = str(query.get("program"), 10);
    const rows = await db.query<LibRow>(`
      select l.id::text id, l.channel, l.program, l.stage, l.stage_label, l.variant, l.design, l.design_note, l.name,
        coalesce(e.subject, l.subject) subject, l.preheader, l.merge_tags, l.email_template_id::text email_template_id,
        l.whatsapp_template_id::text whatsapp_template_id, l.auto_enabled, l.auto_updated_at,
        null::text wa_status, null::text wa_name, null::text wa_body, null::text wa_category
      from template_library l left join email_templates e on e.id = l.email_template_id
      where ($1::text is null or l.channel = $1) and ($2::text is null or l.program = $2)
      order by l.program, array_position(array['invite','registered','three_days','one_day','no_show','attended'], l.stage), l.channel, l.variant`, [channel || null, program || null]);
    // WhatsApp drafts live in Mayur's public.whatsapp_templates; their review state changes on Meta's side.
    const waIds = rows.map((r) => r.whatsapp_template_id).filter(Boolean);
    if (waIds.length) {
      try {
        const wa = await db.query<{ id: string; status: string; name: string; category: string; components: { type?: string; text?: string }[] }>(
          "select id::text id, status, name, category, components from public.whatsapp_templates where id = any($1::uuid[])", [waIds]);
        const byId = new Map(wa.map((w) => [w.id, w]));
        for (const r of rows) {
          const w = r.whatsapp_template_id ? byId.get(r.whatsapp_template_id) : undefined;
          if (w) { r.wa_status = w.status; r.wa_name = w.name; r.wa_category = w.category; r.wa_body = (w.components ?? []).find((c) => c.type === "BODY")?.text ?? null; }
        }
      } catch { /* the list still works without WhatsApp state */ }
    }
    return rows;
  });

  route("GET", "library/niches", "Industry proof lines used to fill {{Industry_Proof_Line}} and the proof video for a lead's industry", async ({ db }) =>
    db.query("select id, lookup_by, value, usual_category, match_words, pso_line, bss_line, video_name, video_link from template_niche_proof order by position, id"));

  route("GET", "library/:id", "One library template with its email HTML (for the compose window)", async ({ db, params }) => {
    const [row] = await db.query<LibRow & { html: string | null; mode: string | null }>(`
      select l.id::text id, l.channel, l.program, l.stage, l.stage_label, l.variant, l.design, l.name, coalesce(e.subject,l.subject) subject, l.preheader,
        l.merge_tags, l.email_template_id::text email_template_id, l.whatsapp_template_id::text whatsapp_template_id, l.auto_enabled, e.html, e.mode
      from template_library l left join email_templates e on e.id = l.email_template_id where l.id = $1`, [uuid(params.id)]);
    if (!row) throw new HttpError(404, "Not found");
    return row;
  });

  route("POST", "library/:id/auto", "Turn the auto system on or off for one template {enabled: true|false} (CRM admins only)", async ({ db, params, body, caller }) => {
    const me = caller.via === "admin" ? await sessionRole() : null;
    if (!me || me.role !== "admin") throw new HttpError(403, "Only a CRM admin can turn the auto system on or off.");
    const enabled = body.enabled === true;
    const [row] = await db.query<{ id: string; auto_enabled: boolean }>(
      "update template_library set auto_enabled=$2, auto_updated_at=now(), auto_updated_by=$3, updated_at=now() where id=$1 returning id::text id, auto_enabled",
      [uuid(params.id), enabled, me.id]);
    if (!row) throw new HttpError(404, "Not found");
    return row;
  });

  route("POST", "library/auto", "Turn the auto system on or off for a group {program?, stage?, channel?, enabled} (CRM admins only)", async ({ db, body, caller }) => {
    const me = caller.via === "admin" ? await sessionRole() : null;
    if (!me || me.role !== "admin") throw new HttpError(403, "Only a CRM admin can turn the auto system on or off.");
    const rows = await db.query<{ id: string }>(`update template_library set auto_enabled=$4, auto_updated_at=now(), auto_updated_by=$5, updated_at=now()
      where ($1::text is null or program=$1) and ($2::text is null or stage=$2) and ($3::text is null or channel=$3) returning id::text id`,
      [str(body.program, 10) || null, str(body.stage, 30) || null, str(body.channel, 20) || null, body.enabled === true, me.id]);
    return { updated: rows.length };
  });

  // ---- PSO / BSSO automated emails (mm-src/lib/session-auto.ts) ----
  const program = (v: string): Program => { const p = v.toUpperCase(); if (p !== "PSO" && p !== "BSSO") throw new HttpError(404, "Not found"); return p; };
  const admin = async (caller: Caller) => {
    const me = caller.via === "admin" ? await sessionRole() : null;
    if (!me || me.role !== "admin") throw new HttpError(403, "Only a CRM admin can change the PSO / BSSO automation.");
    return me;
  };
  route("GET", "automation", "PSO / BSSO automated emails: settings per program, which templates are on auto, and the latest planned / sent / held emails", async ({ db }) => autoOverview(db));
  route("PUT", "automation/:program", "Save a program's session details {session_time, meeting_id, passcode, zoom_link, register_link, next_date, executive_name, executive_phone} (CRM admins)", async ({ db, params, body, caller }) => {
    const me = await admin(caller); const p = program(params.program);
    const vals = SETTING_FIELDS.map((k) => { const v = str(body[k], 300); return v == null ? null : v.trim() || null; });
    for (const [i, k] of SETTING_FIELDS.entries()) if ((k === "zoom_link" || k === "register_link") && vals[i] && !/^https:\/\/[^\s]+$/.test(vals[i]!)) throw new HttpError(400, `${k === "zoom_link" ? "Zoom link" : "Registration link"} should start with https://`);
    await db.query(`update session_auto_settings set ${SETTING_FIELDS.map((k, i) => `${k}=$${i + 2}`).join(",")}, updated_at=now(), updated_by=$${SETTING_FIELDS.length + 2} where program=$1`, [p, ...vals, me.id]);
    return { ok: true };
  });
  route("POST", "automation/:program/switch", "Turn a program's automated emails on or off {enabled} (CRM admins). Mail still waits for the engine switch, the Send email approval and the mailbox password.", async ({ db, params, body, caller }) => {
    const me = await admin(caller); const p = program(params.program);
    await db.query("update session_auto_settings set enabled=$2, updated_at=now(), updated_by=$3 where program=$1", [p, body.enabled === true, me.id]);
    return { ok: true, enabled: body.enabled === true };
  });
  route("POST", "automation/run", "Plan today's PSO / BSSO emails and check them {send:false} (dry run, nothing sent) or send what is due {send:true} (CRM admins)", async ({ db, body, caller }) => {
    const me = caller.via === "admin" ? await sessionRole() : null;
    if (!me || (me.role !== "admin" && me.role !== "manager")) throw new HttpError(403, "Only an admin or Marketing Manager can run this.");
    if (body.send === true && me.role !== "admin") throw new HttpError(403, "Only a CRM admin can send.");
    return autoRun(db, { dryRun: body.send !== true });
  });
  route("GET", "inbox", "Replies inbox across the five mailboxes: newest replies, opt-outs, auto-replies and bounces found by the inbox checker (?kind=reply|opt_out|auto_reply|bounce&account=&q=&limit=)", async ({ db, query }) => {
    const kind = str(query.get("kind"), 30) || null, account = str(query.get("account"), 30) || null, q = str(query.get("q"), 100) || null;
    const limit = Math.min(200, Math.max(1, int(query.get("limit"), 80)));
    const [items, counts, status] = await Promise.all([
      db.query(`select d.id::text id, a.key account, a.email::text mailbox, d.kind, coalesce(d.from_email, d.target_email)::text email, c.full_name name, d.contact_id::text contact_id,
          coalesce(d.received_at, d.detected_at) at, d.subject, left(d.snippet, 600) snippet, d.intents, d.remarks, ca.name campaign
        from inbox_detections d left join sender_accounts a on a.id=d.sender_account_id left join contacts c on c.id=d.contact_id
        left join messages m on m.id=d.message_id left join campaigns ca on ca.legacy_key=m.batch_key
        where ($1::text is null or d.kind=$1) and ($2::text is null or a.key=$2)
          and ($3::text is null or d.subject ilike '%'||$3||'%' or d.snippet ilike '%'||$3||'%' or coalesce(d.from_email,d.target_email)::text ilike '%'||$3||'%' or c.full_name ilike '%'||$3||'%')
        order by coalesce(d.received_at, d.detected_at) desc limit $4`, [kind, account, q, limit]),
      db.query<{ kind: string; n: number }>("select kind, count(*)::int n from inbox_detections group by kind"),
      inboxStatus(db),
    ]);
    return { items, counts: Object.fromEntries(counts.map((c) => [c.kind, c.n])), accounts: status.accounts, note: status.note };
  });

  route("POST", "inbox/check", "Read the connected mailboxes now (read-only IMAP check; sends nothing). Admin or Marketing Manager.", async ({ db, caller }) => {
    const me = caller.via === "admin" ? await sessionRole() : null;
    if (!me || (me.role !== "admin" && me.role !== "manager")) throw new HttpError(403, "Only an admin or Marketing Manager can run the inbox check.");
    const ready = await db.query<{ key: string }>("select key from sender_accounts where secret_ciphertext is not null and key = any($1)", [["altus", "unleashed", "ps", "bss", "mananvasa"]]);
    if (!ready.length) return { ok: false, results: [], message: "None of the five mailboxes has an app password saved yet. Add them in Sending accounts." };
    return checkInboxes(db, { accounts: ready.map((r) => r.key), budgetMs: 40000, trigger: "manual" });
  });
}
