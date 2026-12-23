import "server-only";
// The prospect's watch page (phase 5 · C1, flow F7). Opened from a tracked link with no login: the token
// in the link is the only key, so every function here starts by finding the link by its token and
// touches nothing outside that one send. Opens, watch %, feedback, "Stop messages" and "Ask for a new
// link" are saved on the send and written to the lead's timeline for its owner.
import { profileNames } from "./content";
import { isMissingTable, lmsDb } from "./db";
import { gradeAnswers, publicForm, TEMP_LABEL, type FbAnswers } from "./feedback-types";
import { toForm } from "./feedback";
import { prioritizeCall } from "./followup-open";
import { fieldKeyByLabel, fitValue, leadFields } from "./lead-fields";
import { loadLmsSettings } from "./settings";
import type { FeedbackReply, WatchData } from "./watch-types";

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const HOUR = 3600_000;
const istTime = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

type Link = { sv: Raw; share: Raw; expired: boolean };
async function findLink(token: string): Promise<Link | null> {
  if (!TOKEN.test(String(token ?? ""))) return null;
  const db = lmsDb();
  const { data: sv, error } = await db.from("lms_demo_share_videos").select("*").eq("token", token).maybeSingle();
  if (error || !sv) return null;
  const { data: share } = await db.from("lms_demo_shares").select("id, sender_id, sender_role, lead_id, prospect_name, phone_key, email, stop_status").eq("id", s(sv.share_id)).maybeSingle();
  if (!share) return null;
  return { sv: sv as Raw, share: share as Raw, expired: new Date(s(sv.expires_at)).getTime() < Date.now() };
}

/** The CRM work item a note belongs to: the lead's product work for this video's product, else any. */
async function assignmentFor(leadId: string, demoVideoId: string) {
  const db = lmsDb();
  const [{ data: v }, { data: as }] = await Promise.all([
    db.from("lms_demo_videos").select("product_id").eq("id", demoVideoId).maybeSingle(),
    db.from("lead_product_assignments").select("id, product_id").eq("lead_id", leadId).eq("is_active", true),
  ]);
  const list = (as ?? []) as Raw[];
  return s((list.find((a) => v && s(a.product_id) === s((v as Raw).product_id)) ?? list[0])?.id) || null;
}
async function leadNote(link: Link, note: string, metadata: Raw, followUpAt: string | null = null) {
  const leadId = s(link.share.lead_id);
  if (!leadId) return;
  await lmsDb().from("lead_activities").insert({
    lead_id: leadId, lead_product_assignment_id: await assignmentFor(leadId, s(link.sv.demo_video_id)), activity_type: "note", note,
    metadata: { source: "lms_demo_page", share_id: s(link.share.id), video: s(link.sv.video_code), ...metadata }, follow_up_at: followUpAt,
    created_by: null, created_by_name: "Prospect (demo page)",
  });
}
async function isOptedOut(share: Raw) {
  const db = lmsDb();
  const checks = [
    share.phone_key ? db.from("lms_demo_optouts").select("id").eq("phone_key", s(share.phone_key)).limit(1) : null,
    share.lead_id ? db.from("lms_demo_optouts").select("id").eq("lead_id", s(share.lead_id)).limit(1) : null,
  ].filter(Boolean);
  const res = await Promise.all(checks);
  return res.some((r) => (r?.data ?? []).length > 0);
}

/* ---------- page data ---------- */
export async function loadWatch(token: string): Promise<WatchData | null> {
  const link = await findLink(token);
  if (!link) return null;
  const db = lmsDb();
  const { sv, share } = link;
  const [{ data: video }, { data: sibs }, names, settings, done, opted, relink] = await Promise.all([
    db.from("lms_demo_videos").select("title, description, video_url, thumbnail_url, duration_sec, feedback_form_id").eq("id", s(sv.demo_video_id)).maybeSingle(),
    db.from("lms_demo_share_videos").select("token, video_code, video_title").eq("share_id", s(share.id)).order("video_code"),
    profileNames([s(share.sender_id)]),
    loadLmsSettings(),
    db.from("lms_feedback_responses").select("id").eq("share_video_id", s(sv.id)).maybeSingle(),
    isOptedOut(share),
    db.from("lms_demo_share_events").select("id").eq("share_id", s(share.id)).eq("kind", "relink_requested").gte("created_at", new Date(Date.now() - 24 * HOUR).toISOString()).limit(1),
  ]);
  const v = (video ?? {}) as Raw;
  let form = null;
  if (v.feedback_form_id) {
    const { data: f } = await db.from("lms_feedback_forms").select("*").eq("id", s(v.feedback_form_id)).maybeSingle();
    if (f) form = publicForm(toForm(f as Raw));
  }
  const dur = v.duration_sec == null ? null : Number(v.duration_sec);
  const furthest = Number(sv.furthest_sec ?? 0);
  return {
    token, expired: link.expired, prospectName: s(share.prospect_name), senderName: share.sender_id ? names.get(s(share.sender_id)) ?? "Altus" : "Altus",
    senderIsAmbassador: share.sender_role === "ambassador",
    code: s(sv.video_code), title: s(v.title) || s(sv.video_title), description: s(v.description),
    videoUrl: link.expired ? null : (v.video_url ? s(v.video_url) : null), thumbnailUrl: v.thumbnail_url ? s(v.thumbnail_url) : null, durationSec: dur,
    // Resume where he stopped, unless he had reached the end.
    resumeSec: dur && furthest < dur - 5 ? Math.max(0, furthest - 2) : 0,
    siblings: ((sibs ?? []) as Raw[]).map((x) => ({ token: s(x.token), code: s(x.video_code), title: s(x.video_title), current: s(x.token) === token })),
    form, feedbackDone: !!done.data, optedOut: opted, callHours: settings.settings.rules.callRequestedHours,
    relinkRequested: ((relink.data ?? []) as Raw[]).length > 0,
  };
}

/* ---------- opens and watch % (C1 rule 1) ---------- */
export function deviceOf(ua: string) {
  const u = ua.toLowerCase();
  const kind = /ipad|tablet/.test(u) ? "Tablet" : /mobi|iphone|android/.test(u) ? "Mobile" : "Desktop";
  const os = /iphone|ipad|ipod/.test(u) ? "iOS" : /android/.test(u) ? "Android" : /windows/.test(u) ? "Windows" : /mac os/.test(u) ? "Mac" : /linux/.test(u) ? "Linux" : "";
  const br = /edg\//.test(u) ? "Edge" : /opr\/|opera/.test(u) ? "Opera" : /samsungbrowser/.test(u) ? "Samsung Internet" : /chrome|crios/.test(u) ? "Chrome" : /firefox|fxios/.test(u) ? "Firefox" : /safari/.test(u) ? "Safari" : "";
  return [kind, os, br].filter(Boolean).join(" · ").slice(0, 80);
}
const isBot = (ua: string) => /bot|crawl|spider|preview|facebookexternalhit|whatsapp\/|slurp|headless/i.test(ua);

export async function recordOpen(token: string, ua: string) {
  if (isBot(ua)) return;
  const link = await findLink(token);
  if (!link || link.expired) return;
  const db = lmsDb();
  const now = new Date().toISOString();
  const device = deviceOf(ua);
  const first = !link.sv.opened_at;
  await db.from("lms_demo_share_videos").update({ open_count: Number(link.sv.open_count ?? 0) + 1, last_opened_at: now, ...(first ? { opened_at: now } : {}) }).eq("id", s(link.sv.id));
  await db.from("lms_demo_opens").insert({ share_video_id: s(link.sv.id), device });
  if (first) await leadNote(link, `Opened demo video ${s(link.sv.video_code)} · ${s(link.sv.video_title)}${device ? ` on ${device}` : ""}.`, { event: "opened", device });
}

export async function recordProgress(token: string, furthestRaw: number, durationRaw: number) {
  const link = await findLink(token);
  if (!link || link.expired) return;
  const db = lmsDb();
  const { data: v } = await db.from("lms_demo_videos").select("duration_sec").eq("id", s(link.sv.demo_video_id)).maybeSingle();
  const dur = Number((v as Raw | null)?.duration_sec) || (Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0);
  if (!dur || !Number.isFinite(furthestRaw) || furthestRaw <= 0) return;
  const furthest = Math.min(dur, Math.max(Number(link.sv.furthest_sec ?? 0), furthestRaw));
  const pct = Math.min(100, Math.round((furthest / dur) * 10000) / 100);
  const watched = (await loadLmsSettings()).settings.rules.watchPct;
  const logged = Number(link.sv.logged_pct ?? 0);
  const milestone = pct >= watched && logged < watched ? watched : pct >= 50 && logged < 50 ? 50 : 0;
  await db.from("lms_demo_share_videos").update({ furthest_sec: furthest, watch_pct: Math.max(Number(link.sv.watch_pct ?? 0), pct), ...(milestone ? { logged_pct: milestone } : {}) }).eq("id", s(link.sv.id));
  if (milestone) await leadNote(link, milestone === 50 ? `Watched half of demo video ${s(link.sv.video_code)} · ${s(link.sv.video_title)}.` : `Watched demo video ${s(link.sv.video_code)} · ${s(link.sv.video_title)} (${Math.round(pct)}%).`, { event: "watched", pct: Math.round(pct) });
}

/* ---------- feedback (C1 rules 2–5, Z4) ---------- */
export async function submitFeedback(token: string, answers: FbAnswers, callRequested: boolean): Promise<FeedbackReply> {
  const link = await findLink(token);
  if (!link) return { ok: false, message: "This link is not valid." };
  if (link.expired) return { ok: false, message: "This link has expired." };
  const db = lmsDb();
  const { sv, share } = link;
  const { data: existing } = await db.from("lms_feedback_responses").select("id").eq("share_video_id", s(sv.id)).maybeSingle();
  if (existing) return { ok: false, message: "We already have your feedback on this video. Thank you!" };
  const { data: video } = await db.from("lms_demo_videos").select("feedback_form_id").eq("id", s(sv.demo_video_id)).maybeSingle();
  const formId = video && (video as Raw).feedback_form_id ? s((video as Raw).feedback_form_id) : null;
  const formRow = formId ? (await db.from("lms_feedback_forms").select("*").eq("id", formId).maybeSingle()).data as Raw | null : null;
  const form = formRow ? toForm(formRow) : null;
  const call = callRequested === true && (!form || form.questions.some((q) => q.kind === "call"));
  const g = gradeAnswers(form?.questions ?? [], answers && typeof answers === "object" ? answers : {}, call, form?.ratingWarmAt ?? 4);
  if (g.errors.length) return { ok: false, message: `Please answer: ${g.errors.join(", ")}.` };
  if (!g.saved.length && !call) return { ok: false, message: "Please answer at least one question." };

  const { error } = await db.from("lms_feedback_responses").insert({
    share_video_id: s(sv.id), share_id: s(share.id), demo_video_id: s(sv.demo_video_id), lead_id: share.lead_id ?? null,
    form_id: form ? formId : null, form_version: form?.version ?? null, answers: g.saved, rating: g.rating, temperature: g.temperature,
    call_requested: call, call_time: g.callTime,
  });
  if (error?.code === "23505") return { ok: false, message: "We already have your feedback on this video. Thank you!" };
  if (isMissingTable(error) || error) return { ok: false, message: "Your feedback could not be saved. Please try again." };

  const leadId = share.lead_id ? s(share.lead_id) : null;
  let ownerFirst: string | null = null; let callBy: string | null = null;
  if (leadId) {
    const { data: lead } = await db.from("leads").select("assigned_to").eq("id", leadId).maybeSingle();
    if (lead && (lead as Raw).assigned_to) ownerFirst = ((await profileNames([s((lead as Raw).assigned_to)])).get(s((lead as Raw).assigned_to)) ?? "").split(" ")[0] || null;

    // Answers into the lead's own fields — only fields the CRM admin configured, only values they allow.
    const fields = await leadFields();
    const patch: Record<string, string> = {};
    for (const a of g.saved) if (a.saves === "lead_field" && a.fieldKey) { const val = fitValue(fields.find((f) => f.key === a.fieldKey), a.answer); if (val) patch[a.fieldKey] = val; }
    const tempKey = g.temperature ? fieldKeyByLabel(fields, "Lead Temperature", "Temperature") : null;
    if (tempKey && g.temperature) { const val = fitValue(fields.find((f) => f.key === tempKey), TEMP_LABEL[g.temperature]); if (val) patch[tempKey] = val; }
    if (Object.keys(patch).length) await db.rpc("lms_merge_lead_custom", { p_lead: leadId, p_patch: patch });

    const lines = g.saved.map((a) => `${a.label}: ${a.answer}`);
    await leadNote(link, [`Feedback on demo video ${s(sv.video_code)} · ${s(sv.video_title)}${g.temperature ? ` · ${TEMP_LABEL[g.temperature]}` : ""}`, ...lines, ...(call ? ["Asked for a call."] : [])].join("\n"),
      { event: "feedback", temperature: g.temperature, rating: g.rating, call_requested: call, answers: g.saved });

    // "Request a call": the owner's next follow-up moves up to within the "Call requested" hours rule.
    if (call) {
      const hours = (await loadLmsSettings()).settings.rules.callRequestedHours;
      const due = new Date(Date.now() + hours * HOUR).toISOString();
      callBy = due;
      await db.from("lead_product_assignments").update({ next_follow_up_at: due }).eq("lead_id", leadId).eq("is_active", true).or(`next_follow_up_at.is.null,next_follow_up_at.gt."${due}"`);
      await db.from("leads").update({ next_follow_up_at: due }).eq("id", leadId).or(`next_follow_up_at.is.null,next_follow_up_at.gt."${due}"`);
      await prioritizeCall({ leadId, shareId: s(share.id), dueAt: due, prospect: s(share.prospect_name) });
      await leadNote(link, `Priority: the prospect asked for a call from the demo page${g.callTime ? ` (best time: ${g.callTime})` : ""}. Call by ${istTime(due)}.`, { event: "call_requested", call_time: g.callTime }, due);
    }
  }
  const offerStop = g.saved.some((a) => form?.questions.find((q) => q.id === a.id)?.options.some((o) => o.temp === "cold" && o.text === a.answer));
  return { ok: true, ownerFirst, callBy, offerStop };
}

/* ---------- "Stop messages from Altus" (C1 rule 6) ---------- */
export async function optOut(token: string): Promise<{ ok: boolean; message?: string }> {
  const link = await findLink(token);
  if (!link) return { ok: false, message: "This link is not valid." };
  const db = lmsDb();
  const { share } = link;
  if (!(await isOptedOut(share))) {
    const { error } = await db.from("lms_demo_optouts").insert({ phone_key: share.phone_key ?? null, email: share.email ?? null, lead_id: share.lead_id ?? null, share_id: s(share.id) });
    if (error) return { ok: false, message: "That did not work. Please try again." };
    await leadNote(link, "The prospect pressed \"Stop messages\" on the demo page: consent withdrawn. No more demo videos or follow-up messages from the LMS.", { event: "opted_out" });
  }
  // Every send to him stops, whoever sent it.
  const now = new Date().toISOString();
  const filters = [share.lead_id ? `lead_id.eq.${s(share.lead_id)}` : "", share.phone_key ? `phone_key.eq.${s(share.phone_key)}` : ""].filter(Boolean).join(",");
  if (filters) await db.from("lms_demo_shares").update({ stop_status: "stopped", stopped_at: now }).or(filters).neq("stop_status", "stopped");
  await db.from("lms_demo_share_events").insert({ share_id: s(share.id), kind: "opted_out", by_user: null });
  return { ok: true };
}

/* ---------- expired link → "Ask for a new link" (C1 rule 7) ---------- */
export async function requestRelink(token: string): Promise<{ ok: boolean; message?: string }> {
  const link = await findLink(token);
  if (!link) return { ok: false, message: "This link is not valid." };
  if (!link.expired) return { ok: true };
  const db = lmsDb();
  const { data: recent } = await db.from("lms_demo_share_events").select("id").eq("share_id", s(link.share.id)).eq("kind", "relink_requested").gte("created_at", new Date(Date.now() - 24 * HOUR).toISOString()).limit(1);
  if ((recent ?? []).length) return { ok: true };
  await db.from("lms_demo_share_events").insert({ share_id: s(link.share.id), kind: "relink_requested", by_user: null });
  await leadNote(link, `The prospect asked for a new link to demo video ${s(link.sv.video_code)} · ${s(link.sv.video_title)} (the old one expired).`, { event: "relink_requested" });
  return { ok: true };
}
