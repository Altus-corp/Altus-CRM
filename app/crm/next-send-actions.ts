"use server";
// "What to send next" for the CRM: the plan for one lead (where they are, the proof that fits their niche, the
// 3 ready messages per channel, best first), sending on one click, the card after a call, and "not now".
import { requireUser } from "@/app/lib/auth";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { logLeadQuickWhatsApp, sendLeadComposedEmail } from "@/app/dashboard/leads/actions";
import { database } from "@mm/lib/db";
import {
  SITUATION_LABEL, emailHtml, emailPlain, fillText, fillValues, loadLibrary, newSendToken, planFor, whatsappText,
  type Asset, type LeadFacts, type Plan,
} from "@/app/lib/proof/next-send";

const UUID = /^[0-9a-f-]{36}$/i;
// Only these fields describe the lead's business; nothing else from custom data is read (it can hold ID and bank details).
const BUSINESS_KEYS = /^(company|company_name|business_category|nature_of_business|designation|altuscorp_company|altuscorp_interest|industry|business)/i;

/** Same reach as the CRM's own lead rules: admins and the marketing team see every lead; anyone else sees what
 * is assigned to them or their team, or a lead they are the Channel Partner on. */
async function canSee(assignmentId: string) {
  const user = await requireUser();
  const db = database();
  const [a] = await db.query<{ id: string; lead_id: string; assigned_to: string | null }>(
    `select id::text, lead_id::text, assigned_to::text from public.lead_product_assignments where id = $1`, [assignmentId]);
  if (!a) return null;
  if (user.roles.some((r) => r === "admin" || r === "marketing_manager" || r === "marketing_executive")) return a;
  if (a.assigned_to === user.userId) return a;
  if (user.roles.includes("sales_manager") && a.assigned_to && (await getSalesManagerTeamMemberIds(user.userId).catch(() => [] as string[])).includes(a.assigned_to)) return a;
  const [cp] = await db.query(`select 1 from public.lead_channel_partners where lead_id = $1 and ambassador_id = $2 limit 1`, [a.lead_id, user.userId]).catch(() => []);
  return cp ? a : null;
}

/** The lead's other products, so someone can choose which one to write about; newest activity first. */
async function productsOf(leadId: string) {
  return database().query<{ assignmentId: string; product: string; stage: string; resolution: string; lastActivityAt: string }>(
    `select a.id::text "assignmentId", coalesce(p.code,'') product, coalesce(s.name,'') stage, coalesce(r.name,'') resolution,
        greatest(a.updated_at, coalesce((select max(x.created_at) from public.lead_activities x where x.lead_product_assignment_id = a.id), a.created_at))::text "lastActivityAt"
       from public.lead_product_assignments a left join public.lead_products p on p.id = a.product_id
       left join public.lead_stages s on s.id = a.stage_id left join public.lead_resolutions r on r.id = a.latest_resolution_id
      where a.lead_id = $1 and a.is_active and coalesce(a.removed_from_crm, false) = false and coalesce(p.code,'') <> 'UNCATEGORIZED'
      order by 5 desc`, [leadId]);
}

export async function leadFacts(assignmentId: string): Promise<LeadFacts | null> {
  const db = database();
  const [row] = await db.query<Record<string, unknown>>(
    `select a.id::text assignment_id, l.id::text lead_id, coalesce(l.first_name,'') first, trim(coalesce(l.first_name,'')||' '||coalesce(l.last_name,'')) name,
            coalesce(l.email,'') email, coalesce(l.phone,'') phone, l.custom_data, coalesce(p.code,'') product, coalesce(s.name,'') stage,
            coalesce(r.name,'') resolution, a.created_at::text created_at, coalesce(l.external_source, l.lead_database, '') source,
            a.scheduled_event_date::text event_date
       from public.lead_product_assignments a join public.leads l on l.id = a.lead_id
       left join public.lead_products p on p.id = a.product_id left join public.lead_stages s on s.id = a.stage_id
       left join public.lead_resolutions r on r.id = a.latest_resolution_id
      where a.id = $1`, [assignmentId]);
  if (!row) return null;
  const leadId = String(row.lead_id);
  const [calls, transcript] = await Promise.all([
    db.query<{ n: number; last: string | null; last_conn: string | null }>(
      `select count(*)::int n, max(called_at)::text last, max(called_at) filter (where is_connected)::text last_conn from public.lead_call_log where lead_id = $1`, [leadId]),
    db.query<{ summary: string | null; disposition: string | null }>(
      `select summary, disposition from public.lead_call_transcripts where lead_id = $1 order by created_at desc limit 1`, [leadId]).catch(() => []),
  ]);
  const custom = (row.custom_data ?? {}) as Record<string, unknown>;
  const biz = Object.entries(custom).filter(([k, v]) => BUSINESS_KEYS.test(k) && typeof v === "string").map(([, v]) => String(v));
  const company = String(custom.company_name ?? custom.company ?? custom.altuscorp_company ?? "");
  return {
    leadId, assignmentId, first: String(row.first), name: String(row.name), email: String(row.email), phone: String(row.phone), company,
    product: String(row.product), stage: String(row.stage), resolution: String(row.resolution), createdAt: String(row.created_at), source: String(row.source),
    lastCallAt: calls[0]?.last ?? null, calls: calls[0]?.n ?? 0, lastConnectedAt: calls[0]?.last_conn ?? null, eventDate: (row.event_date as string | null) ?? null,
    callSummary: [transcript[0]?.summary, transcript[0]?.disposition].filter(Boolean).join(" ") || null,
    text: [company, ...biz].join(" "),
  };
}

async function me(userId: string) {
  const [p] = await database().query<{ name: string; phone: string }>(
    `select coalesce(nullif(trim(coalesce(full_name, first_name||' '||coalesce(last_name,''))),''),'') name, coalesce(phone,'') phone from public.profiles where id = $1`, [userId]);
  return { name: p?.name ?? "", phone: p?.phone ?? "" };
}

export type ProofCard = Pick<Asset, "id" | "kind" | "person" | "headline" | "body" | "image_path" | "thumb_path" | "video_link"> & { thumb: string | null };
export type NextSendView = {
  ok: true; token: string; situation: Plan["situation"]; situationLabel: string; why: string; program: string; industry: string | null;
  email: { id: number; name: string; subject: string; text: string; html: string; best: boolean }[];
  whatsapp: { id: number; name: string; text: string; best: boolean }[];
  proof: ProofCard[]; lead: { name: string; email: string; phone: string }; assignmentId: string; product: string;
  products: { assignmentId: string; product: string; stage: string; resolution: string; lastActivityAt: string }[]; lastSent: { at: string; channel: string; subject: string | null; by: string | null } | null;
} | { ok: false; message: string };

const yt = (l?: string | null) => (l ?? "").match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/)?.[1] ?? "";
const card = (a: Asset): ProofCard => ({ id: a.id, kind: a.kind, person: a.person, headline: a.headline, body: a.body, image_path: a.image_path, thumb_path: a.thumb_path, video_link: a.video_link,
  thumb: a.kind === "video" ? (yt(a.video_link) ? `/api/email-thumb/${yt(a.video_link)}` : null) : a.thumb_path ?? a.image_path });

/** The plan for one lead, with every message filled in and ready to send. */
export async function v2NextSendPlan(assignmentId: string, assetIds?: number[]): Promise<NextSendView> {
  try {
    const user = await requireUser();
    if (!UUID.test(assignmentId) || !(await canSee(assignmentId))) return { ok: false, message: "This lead isn't available." };
    const [facts, lib, my] = await Promise.all([leadFacts(assignmentId), loadLibrary(), me(user.userId)]);
    if (!facts) return { ok: false, message: "This lead isn't available." };
    const db = database();
    const products = await productsOf(facts.leadId).catch(() => []);
    const sent = await db.query<{ asset_ids: number[]; created_at: string; channel: string; subject: string | null; user_name: string | null }>(
      `select asset_ids, created_at::text, channel, subject, user_name from proof_sends where lead_id = $1 order by created_at desc limit 20`, [facts.leadId]);
    const plan = planFor(facts, lib, sent);
    if (assetIds) plan.proof = assetIds.map((id) => lib.assets.find((a) => a.id === id)).filter(Boolean) as Asset[];
    const token = newSendToken();
    const v = fillValues(facts, plan, lib, my, token);
    return {
      ok: true, token, situation: plan.situation, situationLabel: SITUATION_LABEL[plan.situation], why: plan.why, program: plan.program.name, industry: plan.industry,
      email: plan.email.map((m, i) => ({ id: m.id, name: m.name, subject: fillText(m.subject ?? "", v), text: emailPlain(m.body, v), html: emailHtml(m.body, v, plan.proof, token, fillText(m.subject ?? "", v)), best: i === 0 })),
      whatsapp: plan.whatsapp.map((m, i) => ({ id: m.id, name: m.name, text: whatsappText(m.body, v), best: i === 0 })),
      proof: plan.proof.map(card), lead: { name: facts.name, email: facts.email, phone: facts.phone }, assignmentId, product: facts.product, products,
      lastSent: sent[0] ? { at: sent[0].created_at, channel: sent[0].channel, subject: sent[0].subject, by: sent[0].user_name } : null,
    };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message.slice(0, 200) : "Suggestions could not be loaded." }; }
}

/** Sends one of the ready messages (email from this person's mailbox; WhatsApp is opened with the text ready) and logs it. */
export async function v2NextSend(input: { assignmentId: string; channel: "email" | "whatsapp"; messageId: number; assetIds: number[]; token: string; text?: string; subject?: string; html?: string }): Promise<{ ok: boolean; message: string; waUrl?: string }> {
  try {
    const user = await requireUser();
    if (!UUID.test(input.assignmentId) || !/^[A-Za-z0-9_-]{8,40}$/.test(input.token)) return { ok: false, message: "Something went wrong. Please try again." };
    if (!(await canSee(input.assignmentId))) return { ok: false, message: "This lead isn't available." };
    const [facts, lib, my] = await Promise.all([leadFacts(input.assignmentId), loadLibrary(), me(user.userId)]);
    if (!facts) return { ok: false, message: "This lead isn't available." };
    const msg = lib.messages.find((m) => m.id === input.messageId && m.channel === input.channel);
    if (!msg) return { ok: false, message: "That message is no longer available." };
    const db = database();
    const sent = await db.query<{ asset_ids: number[] }>(`select asset_ids from proof_sends where lead_id = $1 order by created_at desc limit 20`, [facts.leadId]);
    const plan = planFor(facts, lib, sent);
    if (plan.situation === "blocked") return { ok: false, message: `Not sent: ${plan.why}.` };
    const proof = input.assetIds.slice(0, 8).map((id) => lib.assets.find((a) => a.id === id)).filter(Boolean) as Asset[];
    const v = fillValues(facts, plan, lib, my, input.token);
    const record = (via: string, subject: string | null) => db.query(
      `insert into proof_sends (token, lead_id, assignment_id, user_id, user_name, channel, situation, message_id, asset_ids, subject, via, industry)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (token) do nothing`,
      [input.token, facts.leadId, facts.assignmentId, user.userId, my.name || null, input.channel, plan.moment, msg.id, proof.map((a) => a.id), subject, via, plan.industry]);
    if (input.channel === "email") {
      if (!facts.email) return { ok: false, message: "This lead has no email address." };
      const subject = (input.subject?.trim() || fillText(msg.subject ?? "", v)).slice(0, 200);
      const body = input.text?.trim() ? input.text.trim() : msg.body;
      // An email edited in the preview keeps its edits; it must still carry this send's own link and tracking.
      const edited = input.html && input.html.length < 300000 && input.html.includes(`/p/${input.token}`) && !/\{\{/.test(input.html) ? input.html : "";
      const html = edited || (input.text?.trim() ? emailHtml(body.replace(/\{\{/g, "{ {"), v, proof, input.token, subject) : emailHtml(msg.body, v, proof, input.token, subject));
      const f = new FormData();
      f.set("leadId", facts.leadId); f.set("assignmentId", facts.assignmentId); f.append("to", facts.email);
      f.set("subject", subject); if (!edited) f.set("body", input.text?.trim() || emailPlain(msg.body, v)); f.set("html", html);
      f.set("templateKey", `next-send:${msg.situation}:${msg.variant}`); f.set("extraAttachments", "[]");
      const r = await sendLeadComposedEmail(f);
      if (!r.ok) return r;
      await record("crm_email", subject);
      return { ok: true, message: `Email sent to ${facts.name || facts.email}.` };
    }
    const digits = facts.phone.replace(/\D/g, "");
    if (digits.length < 10) return { ok: false, message: "This lead has no WhatsApp number." };
    const text = (input.text?.trim() || whatsappText(msg.body, v)).slice(0, 4000);
    const f = new FormData();
    f.set("leadId", facts.leadId); f.set("assignmentId", facts.assignmentId); f.set("text", text); f.set("label", `${SITUATION_LABEL[plan.situation]} · ${msg.name}`);
    const r = await logLeadQuickWhatsApp(f);
    if (!r.ok) return r;
    await record("whatsapp_app", null);
    const to = digits.length === 10 ? `91${digits}` : digits;
    return { ok: true, message: `WhatsApp opened for ${facts.name || "this lead"} with the message ready. Press send there.`, waUrl: `https://wa.me/${to}?text=${encodeURIComponent(text)}` };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message.slice(0, 200) : "Couldn't send." }; }
}

/** The card after a call: this person's call that ended in the last 20 minutes and has nothing sent since. */
export async function v2AfterCallSuggestion(): Promise<{ assignmentId: string; leadId: string; name: string; key: string; connected: boolean; at: string } | null> {
  try {
    const user = await requireUser();
    const db = database();
    const [c] = await db.query<{ id: string; lead_id: string; assignment_id: string | null; lead_name: string | null; is_connected: boolean; called_at: string }>(
      `select c.id::text, c.lead_id::text, c.lead_product_assignment_id::text assignment_id, c.lead_name, c.is_connected, c.called_at::text from public.lead_call_log c
        where c.user_id = $1 and c.lead_id is not null and c.called_at > now() - interval '20 minutes'
          and not exists (select 1 from proof_dismissals d where d.user_id = $1 and d.call_key = c.id::text)
          and not exists (select 1 from proof_sends s where s.lead_id = c.lead_id and s.created_at > c.called_at)
        order by c.called_at desc limit 1`, [user.userId]);
    if (!c) return null;
    let assignmentId = c.assignment_id;
    if (!assignmentId) { const [a] = await db.query<{ id: string }>(`select id::text from public.lead_product_assignments where lead_id = $1 and is_active order by updated_at desc limit 1`, [c.lead_id]); assignmentId = a?.id ?? null; }
    if (!assignmentId || !(await canSee(assignmentId))) return null;
    return { assignmentId, leadId: c.lead_id, name: c.lead_name ?? "", key: c.id, connected: c.is_connected, at: c.called_at };
  } catch { return null; }
}

export async function v2DismissAfterCall(key: string) {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$|^[A-Za-z0-9:_-]{1,80}$/i.test(key)) return;
  await database().query(`insert into proof_dismissals (user_id, call_key) values ($1,$2) on conflict do nothing`, [user.userId, key]);
}
