// Proof library and "what to send next": the review photos and testimonial videos, who was sent what, what each
// lead should get next (by their last call, niche and source), and what is working (learning stats).
// Tables: marketing.proof_assets / quick_messages / proof_sends / reco_stats (20261226_marketing_proof_library.sql).
import { getMarketingSession } from "@mm/lib/crm-user";
import { HttpError, int, route, str } from "@mm/lib/api/v1";
import { SITUATION_LABEL, loadLibrary, planFor, situationFor, type LeadFacts, type Situation } from "@/app/lib/proof/next-send";

const BUSINESS = /^(company|company_name|business_category|nature_of_business|designation|altuscorp_company|altuscorp_interest|industry|business)/i;

export function registerProof() {
  route("GET", "proof/assets", "Proof library: Google reviews, LinkedIn reviews and testimonial videos (?kind=google_review|linkedin_review|video&q=)", async ({ db, query }) => {
    const kind = str(query.get("kind"), 30) || null, q = str(query.get("q"), 80) || null;
    return db.query(`select a.id, a.kind, a.person, a.headline, a.body, a.rating, a.image_path, a.thumb_path, a.video_link, a.industries, a.active,
        coalesce((select count(*) from proof_sends s where a.id = any(s.asset_ids)), 0)::int sent,
        coalesce((select sum(wins) / nullif(sum(trials), 0) from reco_stats r where r.arm_type = 'asset' and r.arm_id = a.id and position('|' in r.context) = 0), null) win_rate
      from proof_assets a where ($1::text is null or a.kind = $1) and ($2::text is null or a.person ilike '%'||$2||'%' or a.body ilike '%'||$2||'%' or a.headline ilike '%'||$2||'%' or array_to_string(a.industries, ' ') ilike '%'||$2||'%')
      order by a.kind, a.position, a.id`, [kind, q]);
  });

  route("POST", "proof/assets/:id", "Show or hide one proof item {active} or change its industries {industries: string[]} (CRM admins and marketing managers)", async ({ db, params, body, caller }) => {
    const s = caller.via === "admin" ? await getMarketingSession() : null;
    if (!s?.user || !["admin", "marketing_manager"].includes(s.user.role)) throw new HttpError(403, "Only an admin or marketing manager can change the proof library.");
    const id = int(params.id, 0); if (!id) throw new HttpError(404, "Not found");
    const inds = Array.isArray(body.industries) ? (body.industries as unknown[]).map((x) => str(x, 80)).filter(Boolean).slice(0, 12) : null;
    const [row] = await db.query(`update proof_assets set active = coalesce($2, active), industries = coalesce($3, industries) where id = $1 returning id, active, industries`,
      [id, typeof body.active === "boolean" ? body.active : null, inds]);
    if (!row) throw new HttpError(404, "Not found");
    return row;
  });

  route("GET", "proof/sends", "Who was sent what: every message and proof sent from the CRM's lead buttons (?days=30)", async ({ db, query }) => {
    const d = Math.min(365, Math.max(1, int(query.get("days"), 30)));
    return db.query(`select s.id, s.created_at, s.channel, s.situation, s.subject, s.user_name, s.via, s.auto, s.opened_at, s.viewed_at, s.clicked_at, s.progressed_at, s.reward,
        trim(coalesce(l.first_name,'')||' '||coalesce(l.last_name,'')) lead_name, l.id::text lead_id, m.name message_name,
        (select json_agg(json_build_object('id', a.id, 'kind', a.kind, 'person', a.person)) from proof_assets a where a.id = any(s.asset_ids)) proof
      from proof_sends s left join public.leads l on l.id = s.lead_id left join quick_messages m on m.id = s.message_id
      where s.created_at > now() - make_interval(days => $1) order by s.created_at desc limit 500`, [d]);
  });

  route("GET", "proof/next", "What to send next: open leads with where they are, the best message and proof, last call and last send (?filter=all|quiet90|never|due&q=&page=)", async ({ db, query }) => {
    const filter = str(query.get("filter"), 20) || "all", q = str(query.get("q"), 80) || null;
    const page = Math.max(0, int(query.get("page"), 0));
    const rows = await db.query<Record<string, unknown>>(`
      with base as (
        select a.id assignment_id, l.id lead_id, coalesce(l.first_name,'') first, trim(coalesce(l.first_name,'')||' '||coalesce(l.last_name,'')) name,
          coalesce(l.email,'') email, coalesce(l.phone,'') phone, l.custom_data, coalesce(p.code,'') product, coalesce(st.name,'') stage, coalesce(r.name,'') resolution,
          a.created_at, coalesce(l.external_source, l.lead_database, '') source, a.scheduled_event_date event_date, a.assigned_to,
          (select max(c.called_at) from public.lead_call_log c where c.lead_id = l.id) last_call,
          (select max(c.called_at) filter (where c.is_connected) from public.lead_call_log c where c.lead_id = l.id) last_conn,
          (select count(*) from public.lead_call_log c where c.lead_id = l.id)::int calls,
          (select max(s.created_at) from proof_sends s where s.lead_id = l.id) last_sent
        from public.lead_product_assignments a join public.leads l on l.id = a.lead_id
        left join public.lead_products p on p.id = a.product_id left join public.lead_stages st on st.id = a.stage_id
        left join public.lead_resolutions r on r.id = a.latest_resolution_id
        where a.is_active and not a.is_closed and coalesce(a.removed_from_crm, false) = false and l.merged_into_lead_id is null
          and ($1::text is null or l.first_name ilike '%'||$1||'%' or l.last_name ilike '%'||$1||'%' or l.email ilike '%'||$1||'%' or l.phone ilike '%'||$1||'%')
      )
      select b.*, (select trim(coalesce(pr.full_name, pr.first_name)) from public.profiles pr where pr.id = b.assigned_to) owner,
        count(*) over () total from base b
      where case $2 when 'quiet90' then coalesce(b.last_call, b.created_at) < now() - interval '90 days'
                    when 'never' then b.calls = 0 and b.last_sent is null
                    when 'due' then b.last_sent is null or b.last_sent < coalesce(b.last_call, b.created_at)
                    else true end
      order by coalesce(b.last_call, b.created_at) desc limit 50 offset $3`, [q, filter, page * 50]);
    const lib = await loadLibrary();
    const total = Number(rows[0]?.total ?? 0);
    return {
      total, page,
      rows: rows.map((r) => {
        const custom = (r.custom_data ?? {}) as Record<string, unknown>;
        const f: LeadFacts = {
          leadId: String(r.lead_id), assignmentId: String(r.assignment_id), first: String(r.first), name: String(r.name), email: String(r.email), phone: String(r.phone),
          company: String(custom.company_name ?? custom.company ?? ""), product: String(r.product), stage: String(r.stage), resolution: String(r.resolution),
          createdAt: String(r.created_at), source: String(r.source), lastCallAt: (r.last_call as string | null) ?? null, calls: Number(r.calls),
          lastConnectedAt: (r.last_conn as string | null) ?? null, eventDate: (r.event_date as string | null) ?? null, callSummary: null,
          text: Object.entries(custom).filter(([k, v]) => BUSINESS.test(k) && typeof v === "string").map(([, v]) => String(v)).join(" "),
        };
        const plan = planFor(f, lib, []);
        return {
          leadId: f.leadId, assignmentId: f.assignmentId, name: f.name, product: f.product, resolution: f.resolution, owner: r.owner ?? null,
          situation: plan.situation, situationLabel: SITUATION_LABEL[plan.situation], why: plan.why, industry: plan.industry,
          bestEmail: plan.email[0]?.name ?? null, bestWhatsapp: plan.whatsapp[0]?.name ?? null,
          proof: plan.proof.map((a) => ({ id: a.id, kind: a.kind, person: a.person })),
          lastCall: f.lastCallAt, lastSent: r.last_sent ?? null, daysQuiet: Math.round((Date.now() - new Date(f.lastCallAt ?? f.createdAt).getTime()) / 86_400_000),
        };
      }),
    };
  });

  route("GET", "proof/stats", "What is working: for each moment, how often each ready message and proof item led to an open, a view, a click or a lead moving forward", async ({ db }) => {
    const [msgs, assets, totals] = await Promise.all([
      db.query(`select m.id, m.track, m.situation, m.channel, m.variant, m.name, coalesce(r.trials,0) trials, coalesce(r.wins,0) wins
        from quick_messages m left join reco_stats r on r.arm_type = 'message' and r.arm_id = m.id
          and r.context = case when m.track = 'session' then m.situation else m.track || '/' || m.situation end
        order by m.track desc, m.situation, m.channel, m.variant`),
      db.query(`select a.id, a.kind, a.person, sum(r.trials) trials, sum(r.wins) wins from reco_stats r join proof_assets a on a.id = r.arm_id
        where r.arm_type = 'asset' and position('|' in r.context) = 0 group by a.id order by sum(r.wins) / nullif(sum(r.trials),0) desc nulls last limit 30`),
      db.query(`select count(*)::int sent, count(opened_at)::int opened, count(viewed_at)::int viewed, count(clicked_at)::int clicked, count(progressed_at)::int moved,
        count(*) filter (where created_at > now() - interval '7 days')::int week from proof_sends`),
    ]);
    return { messages: msgs, assets, totals: totals[0], situations: SITUATION_LABEL };
  });
}

export type { Situation };
export const situationOf = situationFor;
