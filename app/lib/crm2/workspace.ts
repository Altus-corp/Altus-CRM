import "server-only";
// Altus CRM v2 — one server loader that turns the existing Supabase tables into the Workspace payload.
// READ-ONLY. All writes go through the existing server actions in app/dashboard/leads/actions.ts.
import { createAdminClient } from "@/app/lib/supabase/admin";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { addressFromAmbassadorSummary, LEAD_ADDRESS_FIELD_DEFINITIONS, leadAddressFieldKeyForColumn } from "@/app/lib/lead-address-fields";
import { attendanceForEmail, getWmsAttendance, toWmsProfileImageUrl } from "@/app/lib/wms-attendance";
import { getAmbassadorOwner } from "@/app/lib/ambassador-owner";
import { lmsPages, lmsRoleOf, sanitizeLmsSettings } from "@/app/lib/lms/config";
import { loadLmsSettings } from "@/app/lib/lms/settings";
import type { AppRole } from "@/app/lib/roles";
import { DEFAULT_RESOLUTION_BUCKETS, type BucketKey } from "./config";
import type { CallEv, HygieneRule, LeadRow, MeetEv, Person, ProductDef, ResolutionDef, SimpleEv, TargetSet, Workspace } from "./types";

const MAX_ROWS = Number(process.env.CRM2_MAX_ROWS || 20000);
const PAGE = 1000;
const DAY = 86_400_000;
const SALES_ROLES: AppRole[] = ["sales_executive", "sales_manager", "consultant", "admin"];

type User = { userId: string; roles: AppRole[]; displayName: string };
type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));

/** Every row of a query, a page at a time. After the first page, four pages are asked for at once (same pages, same
 * order), so a large load takes a quarter of the round trips. */
async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, cap = MAX_ROWS): Promise<{ data: T[]; error: string | null }> {
  const out: T[] = [];
  const first = await build(0, PAGE - 1);
  if (first.error) return { data: out, error: first.error.message };
  out.push(...(first.data ?? []));
  if (!first.data || first.data.length < PAGE) return { data: out, error: null };
  for (let from = PAGE; from < cap; from += PAGE * 4) {
    const starts = [0, 1, 2, 3].map((i) => from + i * PAGE).filter((f) => f < cap);
    const pages = await Promise.all(starts.map((f) => build(f, f + PAGE - 1)));
    for (const { data, error } of pages) {
      if (error) return { data: out, error: error.message };
      out.push(...(data ?? []));
      if (!data || data.length < PAGE) return { data: out, error: null };
    }
  }
  return { data: out, error: null };
}

/** Profile photos come from WMS (another app, over the internet) and the auth user list. Both change rarely, so
 * they are kept in this server instance for 15 minutes instead of being fetched on every page open, and a slow
 * WMS can't hold a page up: after 2.5 s the page goes on with the last photos it had (or initials). */
type PhotoSource = { emailById: Map<string, string>; wms: Awaited<ReturnType<typeof getWmsAttendance>> };
let photoCache: { at: number; value: PhotoSource } | null = null;
let photoInflight: Promise<PhotoSource> | null = null;
const PHOTO_TTL = 15 * 60_000;
async function photoSource(db: ReturnType<typeof createAdminClient>): Promise<PhotoSource | null> {
  if (photoCache && Date.now() - photoCache.at < PHOTO_TTL) return photoCache.value;
  photoInflight ??= Promise.all([db.auth.admin.listUsers({ page: 1, perPage: 1000 }), getWmsAttendance()])
    .then(([{ data: authUsers }, wms]) => {
      const value = { emailById: new Map((authUsers?.users ?? []).map((u) => [u.id, u.email ?? ""])), wms };
      photoCache = { at: Date.now(), value }; return value;
    })
    .finally(() => { photoInflight = null; });
  const wait = new Promise<null>((res) => setTimeout(() => res(null), 2500));
  const got = await Promise.race([photoInflight.catch(() => null), wait]);
  return got ?? photoCache?.value ?? null;
}

/** Rows of a small table for many ids: when there are many ids, read the whole table once (a few pages) and keep
 * the wanted rows, instead of dozens of one-after-another requests of 300 ids each. Same rows either way. */
async function rowsForIds(ids: string[], key: string, build: (batch: string[] | null, from: number, to: number) => PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>): Promise<Raw[]> {
  if (!ids.length) return [];
  if (ids.length > 900) {
    const want = new Set(ids);
    const all = await pageAll<Raw>((from, to) => build(null, from, to), 200000);
    return all.data.filter((r) => want.has(s(r[key])));
  }
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += 300) batches.push(ids.slice(i, i + 300));
  const res = await Promise.all(batches.map((b) => build(b, 0, 9999)));
  return res.flatMap((r) => r.data ?? []);
}

/** `unassignedPage`: load just one page of Unassigned Leads (newest first, in a stable order) instead of the whole
 * workspace — used by v2UnassignedLeadsPage, so the Unassigned Leads page loads page by page. Every other
 * caller loads the workspace exactly as before. */
/** `assignmentIds`: load just these lead rows (one page of a server-side list, plan step 3), in this order. */
/** `lite`: everything but the lead rows, for the first paint of a page (see Workspace.full). An Ambassador's
 * own few rows still come. */
export async function loadWorkspace(user: User, opts: { unassignedPage?: { from: number; size: number }; assignmentIds?: string[]; lite?: boolean } = {}): Promise<Workspace> {
  const page = opts.unassignedPage ?? (opts.assignmentIds ? { from: 0, size: opts.assignmentIds.length } : undefined);
  const db = createAdminClient();
  const warnings: string[] = [];
  const isAdmin = user.roles.includes("admin");
  const isAmbassadorOnly = user.roles.includes("ambassador") && !isAdmin && !user.roles.some((r) => SALES_ROLES.includes(r));
  const lite = !!opts.lite && !isAmbassadorOnly && !page;
  const isMarketingOnly = !isAdmin && !user.roles.some((r) => SALES_ROLES.includes(r)) && !isAmbassadorOnly;
  const since60 = new Date(Date.now() - 60 * DAY).toISOString();
  // Same "who manages this Ambassador" lookup classic CRM uses for its header "Sales Person: X" badge.
  const ambassadorOwnerResult = isAmbassadorOnly ? await getAmbassadorOwner().catch(() => undefined) : undefined;
  const ambassadorOwner = ambassadorOwnerResult ? { label: ambassadorOwnerResult.label, phone: ambassadorOwnerResult.phone ?? null } : null;
  // This Ambassador's own signed agreement, if a sales person has uploaded one — drives the profile menu's
  // "My Agreement" item (hidden entirely until this is set).
  let myAgreementLink: string | null = null;
  if (isAmbassadorOnly) {
    const { data: myAsg } = await db.from("lead_product_assignments").select("ambassador_signed_agreement_link").eq("ambassador_user_id", user.userId).eq("is_active", true).not("ambassador_signed_agreement_link", "is", null).limit(1).maybeSingle();
    myAgreementLink = myAsg?.ambassador_signed_agreement_link ? s(myAsg.ambassador_signed_agreement_link) : null;
  }

  /* config (started now, read below: it doesn't depend on people) */
  const configP = Promise.all([
    db.from("lead_products").select("id, code, name, is_active").eq("is_active", true),
    db.from("lead_stages").select("id, product_id, name, position, is_active").eq("is_active", true).order("position"),
    db.from("lead_resolutions").select("id, name, is_active").eq("is_active", true),
    db.from("lead_table_columns").select("field_key, label, source, position, field_type, options, computed_from").order("position"),
    db.from("crm_resolution_buckets").select("resolution_id, bucket"),
    db.from("crm_hygiene_rules").select("field_key, label, from_bucket, weight, is_active").eq("is_active", true),
    db.from("crm_targets").select("user_id, demos, references_per_week, ambassadors, calls_per_day, leads, meetings, focused_calls, activity_targets"),
    db.from("lead_product_resolutions").select("product_id, resolution_id").eq("is_active", true),
  ]);
  // Photos and the LMS rules don't depend on anything either; they are read at the end.
  const photoP = page ? Promise.resolve(null) : photoSource(db).catch(() => null);
  const lmsP = loadLmsSettings().catch(() => ({ ready: false, settings: sanitizeLmsSettings({}) }));

  /* people + roles */
  const [{ data: profiles }, { data: roleRows }, { data: teamRows }] = await Promise.all([
    db.from("profiles").select("id, first_name, last_name, full_name, is_suspended"),
    db.from("user_roles").select("user_id, role"),
    db.from("sales_manager_team_members").select("user_id, manager_id"),
  ]);
  const rolesBy = new Map<string, AppRole[]>();
  (roleRows ?? []).forEach((r: Raw) => { const id = s(r.user_id); rolesBy.set(id, [...(rolesBy.get(id) ?? []), r.role as AppRole]); });
  const mgrBy = new Map((teamRows ?? []).map((t: Raw) => [s(t.user_id), s(t.manager_id)]));
  const people: Person[] = (profiles ?? []).filter((p: Raw) => !p.is_suspended).map((p: Raw) => ({ id: s(p.id), name: [p.first_name, p.last_name].filter(Boolean).join(" ") || s(p.full_name) || "User", roles: rolesBy.get(s(p.id)) ?? [], managerId: mgrBy.get(s(p.id)) ?? null }));
  const salesIds = people.filter((p) => p.roles.some((r) => r === "sales_executive" || r === "sales_manager" || r === "consultant")).map((p) => p.id);

  /* real profile photos, same source as the classic CRM's WmsProfileAvatar — matched by email, never fatal if WMS is unreachable */
  const photos: Record<string, string> = {};
  // A page of Unassigned Leads only needs lead rows, not people's profile photos (photoP is null then).
  const fillPhotos = (src: PhotoSource | null) => { if (src) try {
    people.forEach((p) => {
      const email = src.emailById.get(p.id);
      const record = email ? attendanceForEmail(src.wms, email) : null;
      const url = record ? toWmsProfileImageUrl(record.profileImage) : null;
      if (url) photos[p.id] = url;
    });
  } catch { /* WMS/profile photos are a nice-to-have — initials remain the fallback. */ } };

  /* scope: who this viewer may see */
  let scope: string[];
  if (isAdmin || isMarketingOnly) scope = salesIds;
  else if (user.roles.includes("sales_manager")) scope = [user.userId, ...(await getSalesManagerTeamMemberIds(user.userId).catch(() => []))];
  else scope = [user.userId];

  /* config */
  const [{ data: prodRows }, { data: stageRows }, { data: resRows }, { data: colRows }, bucketRes, hygRes, tgtRes, { data: prodResRows }] = await configP;
  if (bucketRes.error || hygRes.error || tgtRes.error) warnings.push("Run supabase/migrations/20261117_crm_v2_ui.sql and 20261123_add_target_product_meeting_calls.sql to enable editable buckets, hygiene rules and targets (defaults in use).");
  const bucketOverride = new Map((bucketRes.data ?? []).map((b: Raw) => [s(b.resolution_id), b.bucket as BucketKey]));
  const resolutions: ResolutionDef[] = (resRows ?? []).map((r: Raw) => ({ id: s(r.id), name: s(r.name), bucket: bucketOverride.get(s(r.id)) ?? DEFAULT_RESOLUTION_BUCKETS[s(r.name).trim().toLowerCase()] ?? "approach" }));
  const resById = new Map(resolutions.map((r) => [r.id, r]));
  const resolutionIdsByProduct = new Map<string, string[]>();
  (prodResRows ?? []).forEach((r: Raw) => { const pid = s(r.product_id); const list = resolutionIdsByProduct.get(pid) ?? []; list.push(s(r.resolution_id)); resolutionIdsByProduct.set(pid, list); });
  const products: ProductDef[] = (prodRows ?? []).map((p: Raw) => ({ id: s(p.id), code: s(p.code), name: s(p.name), stages: (stageRows ?? []).filter((st: Raw) => s(st.product_id) === s(p.id)).map((st: Raw) => ({ id: s(st.id), name: s(st.name) })), resolutionIds: resolutionIdsByProduct.get(s(p.id)) ?? [] }));
  const prodById = new Map(products.map((p) => [p.id, p]));
  const stageById = new Map(products.flatMap((p) => p.stages.map((st) => [st.id, st.name] as const)));
  const columns = (colRows ?? []).map((c: Raw) => ({ key: s(c.field_key), label: s(c.label), source: s(c.source), fieldType: s(c.field_type) || "text", options: Array.isArray(c.options) ? c.options.map(String) : [], computedFrom: Array.isArray(c.computed_from) ? c.computed_from.map(String) : [] }));
  const addressColumns = new Map(columns.map((c) => [leadAddressFieldKeyForColumn({ field_key: c.key, label: c.label }), c]).filter((entry): entry is [NonNullable<ReturnType<typeof leadAddressFieldKeyForColumn>>, typeof columns[number]] => entry[0] !== null));
  for (const field of LEAD_ADDRESS_FIELD_DEFINITIONS) if (!addressColumns.has(field.field_key)) {
    const column = { key: field.field_key, label: field.label, source: "custom", fieldType: field.field_type, options: [] as string[], computedFrom: [] as string[] };
    columns.push(column); addressColumns.set(field.field_key, column);
  }
  const summaryKey = columns.find((c) => c.source === "custom" && c.label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") === "ambassadorimportsummary")?.key ?? "ambassador_import_summary";
  const hygiene: HygieneRule[] = hygRes.data?.length
    ? hygRes.data.map((h: Raw) => ({ key: s(h.field_key), label: s(h.label), fromBucket: (h.from_bucket as BucketKey) || "followup", weight: Number(h.weight) || 1 }))
    : [{ key: "email", label: "Email", fromBucket: "followup", weight: 2 }, ...columns.filter((c) => c.source === "custom").slice(0, 12).map((c) => ({ key: c.key, label: c.label, fromBucket: "followup" as BucketKey, weight: 1 }))];
  const targets: Record<string, TargetSet> = {};
  (tgtRes.data ?? []).forEach((t: Raw) => { targets[s(t.user_id)] = { demos: Number(t.demos) || undefined, references: Number(t.references_per_week) || undefined, ambassadors: Number(t.ambassadors) || undefined, callsPerDay: Number(t.calls_per_day) || undefined, leads: Number(t.leads) || undefined, meetings: Number(t.meetings) || undefined, focusedCalls: Number(t.focused_calls) || undefined, activity: t.activity_targets && typeof t.activity_targets === "object" ? t.activity_targets as Record<string, number> : undefined }; });

  /* assignments (lead × product) */
  const sel = "id, lead_id, product_id, stage_id, latest_resolution_id, assigned_to, assigned_at, next_follow_up_at, focused_on, is_new_inbound, is_active, updated_at, ambassador_user_id, ambassador_signed_agreement_link, conversion_amount, lead:leads!inner(id, lead_number, first_name, last_name, email, phone, phone_key, created_at, custom_data, lead_database, ambassador_imported_by, created_by)";
  /** For a pure Ambassador viewer, classic CRM's Lead Master/Focus shows both leads they personally imported
   * (leads.ambassador_imported_by) AND leads a salesperson tagged them on via the Channel Partner picker
   * (lead_channel_partners) — including that table's own `focused_on`, which can differ from the assignment's.
   * Mirror both here so crm2 doesn't silently drop channel-partner-tagged leads from this viewer's rows. */
  let partnerFocusByLead = new Map<string, string | null>();
  let ambassadorLeadIds: string[] = [];
  if (isAmbassadorOnly) {
    const [{ data: partnerRows }, { data: importedRows }] = await Promise.all([
      db.from("lead_channel_partners").select("lead_id, focused_on").eq("ambassador_id", user.userId),
      db.from("leads").select("id").eq("ambassador_imported_by", user.userId),
    ]);
    partnerFocusByLead = new Map((partnerRows ?? []).map((r: Raw) => [s(r.lead_id), r.focused_on ? s(r.focused_on) : null]));
    ambassadorLeadIds = [...new Set([...(importedRows ?? []).map((r: Raw) => s(r.id)), ...partnerFocusByLead.keys()])];
  }
  const callsQ = () => pageAll<Raw>((from, to) => {
    let q = db.from("lead_call_log").select("user_id, called_at, is_connected, direction, duration_seconds, lead_product_assignment_id").gte("called_at", since60);
    if (page) q = q.in("lead_product_assignment_id", asgIdsForCalls.length ? asgIdsForCalls : ["00000000-0000-0000-0000-000000000000"]);
    else if (!isAdmin && !isMarketingOnly) q = q.in("user_id", isAmbassadorOnly ? [user.userId] : scope);
    return q.order("called_at", { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>;
  }, 60000);
  let asgIdsForCalls: string[] = [];
  // Outside a page load the calls don't depend on the lead rows, so both are asked for at once.
  const callsEarly = page ? null : callsQ();
  const asg = page ? await (async () => {
    // One page of Unassigned Leads: id breaks ties, so leads that share a created_at (a bulk import) can't
    // swap places between pages and get skipped or shown twice.
    if (opts.assignmentIds) {
      // The caller (v2LeadList) already chose these ids with the person's own scope.
      const out: Raw[] = [];
      for (let i = 0; i < opts.assignmentIds.length; i += 300) {
        const { data, error } = await db.from("lead_product_assignments").select(sel).in("id", opts.assignmentIds.slice(i, i + 300));
        if (error) return { data: out, error: error.message as string | null };
        out.push(...((data ?? []) as unknown as Raw[]));
      }
      const order = new Map(opts.assignmentIds.map((id, i) => [id, i]));
      return { data: out.sort((x, y) => (order.get(s(x.id)) ?? 0) - (order.get(s(y.id)) ?? 0)), error: null as string | null };
    }
    if (isAmbassadorOnly) return { data: [] as Raw[], error: null as string | null };
    const { data, error } = await db.from("lead_product_assignments").select(sel).eq("is_active", true).is("assigned_to", null)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).range(page.from, page.from + page.size - 1);
    return { data: (data ?? []) as unknown as Raw[], error: error?.message ?? null };
  })() : lite ? { data: [] as Raw[], error: null as string | null } : await pageAll<Raw>((from, to) => {
    let q = db.from("lead_product_assignments").select(sel).eq("is_active", true);
    // PostgREST's or() can't reference an embedded/joined table's column (only top-level filters can), so
    // resolve the Ambassador's own-imported + channel-partner-tagged lead ids above, then filter on the
    // plain lead_id column here instead of trying `.or("lead.ambassador_imported_by.eq...,lead_id.in...")`.
    if (isAmbassadorOnly) q = ambassadorLeadIds.length ? q.in("lead_id", ambassadorLeadIds) : q.is("id", null);
    else if (!isAdmin && !isMarketingOnly) q = q.in("assigned_to", scope);
    return q.order("created_at", { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>;
  });
  if (asg.error) warnings.push("Lead load: " + asg.error);
  if (asg.data.length >= MAX_ROWS) warnings.push(`Showing the latest ${MAX_ROWS} assignments (raise CRM2_MAX_ROWS to load more).`);
  const asgIds = asg.data.map((a) => s(a.id));

  /* calls (60 d) + call activities (last-called date) */
  asgIdsForCalls = asgIds;
  const calls = callsEarly ? await callsEarly : await callsQ();
  const callEv: CallEv[] = calls.data.map((c) => ({ u: s(c.user_id), t: s(c.called_at), c: !!c.is_connected, out: c.direction !== "incoming", d: Number(c.duration_seconds) || 0, a: c.lead_product_assignment_id ? s(c.lead_product_assignment_id) : null }));
  const lastCall = new Map<string, string>(); const callCount = new Map<string, [number, number]>();
  // Days-since-last-touch for Lead Ageing needs ANY activity (notes, attachments, proposals, resolution
  // changes...), not just calls — so this query is no longer filtered to activity_type "call"; it now also
  // feeds `lastActivity` below, alongside lastCall.
  const lastActivity = new Map<string, string>();
  const bump = (map: Map<string, string>, id: string, t: string) => { if (!map.has(id) || map.get(id)! < t) map.set(id, t); };
  callEv.forEach((c) => { if (!c.a) return; bump(lastCall, c.a, c.t); bump(lastActivity, c.a, c.t); const k = callCount.get(c.a) ?? [0, 0]; k[0]++; if (c.c) k[1]++; callCount.set(c.a, k); });
  const useActivity = (a: Raw) => { const id = s(a.lead_product_assignment_id); const t = s(a.created_at); if (a.activity_type === "call") bump(lastCall, id, t); bump(lastActivity, id, t); };
  if (asgIds.length > 3000) {
    // Many rows: read the activity log once (a few pages) instead of one request per 300 rows.
    const want = new Set(asgIds);
    const all = await pageAll<Raw>((from, to) => db.from("lead_activities").select("lead_product_assignment_id, activity_type, created_at").not("lead_product_assignment_id", "is", null).order("id").range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>, 200000);
    all.data.forEach((a) => { if (want.has(s(a.lead_product_assignment_id))) useActivity(a); });
  } else for (let i = 0; i < asgIds.length; i += 300) {
    const { data } = await db.from("lead_activities").select("lead_product_assignment_id, activity_type, created_at").in("lead_product_assignment_id", asgIds.slice(i, i + 300)).order("created_at", { ascending: false }).limit(3000);
    (data ?? []).forEach(useActivity);
  }

  const ambIds = new Set(people.filter((p) => p.roles.includes("ambassador")).map((p) => p.id));
  const hidePii = isMarketingOnly;
  /** Which Ambassador is tied to a lead. The real, actively-used source is `lead_channel_partners`
   * (tagged by a sales person via the Channel Partner picker); `leads.ambassador_imported_by` only gets
   * set when an Ambassador submits a lead through their own login — check both. */
  const leadIdsForCp = [...new Set(asg.data.map((a) => s((a.lead as Raw)?.id)))];
  const cpByLead = new Map<string, string>();
  type ContactRec = { firstName: string; lastName: string; phone: string; email: string };
  const contactsByLead = new Map<string, ContactRec[]>();
  /** A contact's uploaded photo, keyed by phone (lead_photos) — shared across every lead/assignment with
   * that same number, not just the one it was uploaded from. */
  const photoByPhone = new Map<string, string>();
  const phoneKeysForPhotos = [...new Set(asg.data.map((a) => s((a.lead as Raw)?.phone_key)).filter(Boolean))];
  // These three tables are small; for a full load they are read whole (see rowsForIds), all at once.
  const ordered = <T extends { order: (c: string) => T }>(q: T) => q.order("id");
  const [cpRows0, contactRows0, photoRows0] = await Promise.all([
    rowsForIds(leadIdsForCp, "lead_id", (b, from, to) => { const q = db.from("lead_channel_partners").select("lead_id, ambassador_id"); return (b ? q.in("lead_id", b) : q.order("lead_id").order("ambassador_id")).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>; }),
    rowsForIds(leadIdsForCp, "lead_id", (b, from, to) => { const q = db.from("lead_contacts").select("id, lead_id, first_name, last_name, phone, email"); return (b ? q.in("lead_id", b) : ordered(q)).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>; }),
    rowsForIds(phoneKeysForPhotos, "phone_key", (b, from, to) => { const q = db.from("lead_photos").select("phone_key, photo_url"); return (b ? q.in("phone_key", b) : q.order("phone_key")).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>; }),
  ]);
  cpRows0.forEach((r: Raw) => { if (!cpByLead.has(s(r.lead_id))) cpByLead.set(s(r.lead_id), s(r.ambassador_id)); });
  contactRows0.forEach((r: Raw) => { const id = s(r.lead_id); const list = contactsByLead.get(id) ?? []; list.push({ firstName: s(r.first_name), lastName: s(r.last_name), phone: s(r.phone), email: s(r.email) }); contactsByLead.set(id, list); });
  photoRows0.forEach((r: Raw) => photoByPhone.set(s(r.phone_key), s(r.photo_url)));
  const buildRow = (a: Raw): LeadRow => {
    const L = (a.lead ?? {}) as Raw; const cd = (L.custom_data ?? {}) as Record<string, unknown>;
    const custom: Record<string, string> = {}; Object.entries(cd).forEach(([k, v]) => { if (v != null && typeof v !== "object") custom[k] = String(v); });
    const importedAddress = addressFromAmbassadorSummary(s(cd[summaryKey]));
    for (const [field, value] of Object.entries(importedAddress)) {
      const column = addressColumns.get(field as keyof typeof importedAddress);
      if (column && !Object.prototype.hasOwnProperty.call(cd, column.key) && value) custom[column.key] = value;
    }
    const res = a.latest_resolution_id ? resById.get(s(a.latest_resolution_id)) : undefined;
    const p = prodById.get(s(a.product_id)); const last = lastCall.get(s(a.id)) ?? null; const cc = callCount.get(s(a.id)) ?? [0, 0];
    const name = [L.first_name, L.last_name].filter(Boolean).join(" ");
    const importer = cpByLead.get(s(L.id)) || s(L.ambassador_imported_by);
    const base = {
      id: s(a.id), leadId: s(L.id), no: s(L.lead_number), name: hidePii ? `Lead ${s(L.lead_number)}` : name, first: hidePii ? "" : s(L.first_name), last: hidePii ? "" : s(L.last_name),
      company: s(cd.company_name), phone: hidePii ? "" : s(L.phone), email: hidePii ? "" : s(L.email),
      product: p?.code ?? "UNCATEGORIZED", productId: p?.id ?? null, stage: stageById.get(s(a.stage_id)) ?? "—", stageId: a.stage_id ? s(a.stage_id) : null,
      resolution: res?.name ?? null, resolutionId: res?.id ?? null, bucket: res ? res.bucket : last ? "approach" : "new",
      owner: a.assigned_to ? s(a.assigned_to) : null, assignedAt: a.assigned_at ? s(a.assigned_at) : null, nextFollowUp: a.next_follow_up_at ? s(a.next_follow_up_at) : null,
      lastCalledAt: last, lastActivityAt: lastActivity.get(s(a.id)) ?? null, calls: cc[0], connected: cc[1], createdAt: s(L.created_at), source: s(L.lead_database).replace(/_/g, " "),
      ambassador: importer && ambIds.has(importer) ? importer : null, isNew: !!a.is_new_inbound,
      focusedOn: isAmbassadorOnly ? (partnerFocusByLead.get(s(L.id)) ?? (a.focused_on ? s(a.focused_on) : null)) : (a.focused_on ? s(a.focused_on) : null),
      ambassadorHasAccount: !!a.ambassador_user_id, custom, photo: photoByPhone.get(s(L.phone_key)) ?? null,
      agreementLink: a.ambassador_signed_agreement_link ? s(a.ambassador_signed_agreement_link) : null,
      conversionAmount: a.conversion_amount != null && a.conversion_amount !== "" ? Number(a.conversion_amount) : null,
    };
    // Secondary contacts: same lead/assignment (same product, stage, resolution, owner, etc.) — only their own
    // name, phone and email differ from the Primary (lead) row. Rendered as a child row under the lead in the table.
    const contacts = hidePii ? [] : contactsByLead.get(s(L.id)) ?? [];
    // id stays the same as the parent (it's the same real lead/assignment) so Call/Email/edit actions on a child
    // row still act on the real record — React's own list key (not this field) is what the table uses for identity.
    const extraRows: LeadRow[] = contacts.map((c) => ({ ...base, name: [c.firstName, c.lastName].filter(Boolean).join(" "), first: c.firstName, last: c.lastName, phone: c.phone, email: c.email, extraContacts: 0, extraRows: [], extraProducts: [] }));
    return { ...base, extraContacts: extraRows.length, extraRows, extraProducts: [] };
  };
  const rows: LeadRow[] = asg.data.map(buildRow);
  if (page) fillPhotos(null);
  if (page) return { generatedAt: new Date().toISOString(), me: user.userId, roles: user.roles, displayName: user.displayName, scope, people, photos, products, resolutions, rows, ambassadorManagedRows: [], unassignedRows: [], unassignedCount: 0, sidebarCounts: { total: 0, focused: 0, uncategorized: 0, followUps: 0, dnd: 0, byProduct: {} }, ambassadorOwner, myAgreementLink, calls: callEv, meetings: [], references: [], ambAppointed: [], ambLeads: [], targets, hygiene, columns, warnings, lms: { visible: false, url: "" } };

  /* Ambassador Leads (v2-only addition): every lead from an Ambassador this viewer is the relationship manager for
   * (ambassador_relationship_managers), even if that specific lead/product is currently assigned to someone else.
   * Scoped to Ambassador Leads only — never merged into `rows`, so it can't inflate other tabs/dashboards/KPIs. */
  let ambassadorManagedRows: LeadRow[] = [];
  if (!isAdmin && !isMarketingOnly && !isAmbassadorOnly && !lite) {
    const managerScope = user.roles.includes("sales_manager") ? scope : [user.userId];
    const { data: relRows, error: relError } = await db.from("ambassador_relationship_managers").select("ambassador_id, crm_user_id").in("crm_user_id", managerScope);
    if (relError && !["42P01", "PGRST205"].includes((relError as { code?: string }).code ?? "")) warnings.push("Ambassador relationship managers: " + relError.message);
    const managedAmbassadorIds = [...new Set((relRows ?? []).map((r: Raw) => s(r.ambassador_id)))];
    if (managedAmbassadorIds.length) {
      const [{ data: cpRows, error: cpError }, extraByImporter] = await Promise.all([
        db.from("lead_channel_partners").select("lead_id, ambassador_id").in("ambassador_id", managedAmbassadorIds).limit(10000),
        pageAll<Raw>((from, to) => db.from("lead_product_assignments").select(sel).eq("is_active", true).in("lead.ambassador_imported_by", managedAmbassadorIds).order("created_at", { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>, 5000),
      ]);
      if (cpError && !["42P01", "PGRST205"].includes((cpError as { code?: string }).code ?? "")) warnings.push("Ambassador channel partners: " + cpError.message);
      (cpRows ?? []).forEach((r: Raw) => { if (!cpByLead.has(s(r.lead_id))) cpByLead.set(s(r.lead_id), s(r.ambassador_id)); });
      const managedLeadIds = [...new Set((cpRows ?? []).map((r: Raw) => s(r.lead_id)))];
      const extraByPartner = managedLeadIds.length
        ? await pageAll<Raw>((from, to) => db.from("lead_product_assignments").select(sel).eq("is_active", true).in("lead_id", managedLeadIds).order("created_at", { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>, 5000)
        : { data: [] as Raw[], error: null };
      const seen = new Set(asgIds); const seenExtra = new Set<string>();
      ambassadorManagedRows = [...extraByPartner.data, ...extraByImporter.data]
        .filter((a) => { const id = s(a.id); if (seen.has(id) || seenExtra.has(id)) return false; seenExtra.add(id); return true; })
        .map(buildRow);
    }
  }

  /* Unassigned Leads (v2-only addition): every active product assignment with no owner yet, visible to
   * every sales/admin role (unlike `rows`, which a sales exec only sees their own slice of) so anyone on the
   * sales side can see what's waiting to be claimed. Never merged into `rows`, so it can't inflate other
   * tabs/dashboards/KPIs — only admins/managers can actually assign one, via the same Sales person column
   * permission used everywhere else (assignableOpts/canAssignOwner); everyone else sees it read-only. An
   * Ambassador has nothing to claim here, so it's never fetched for that viewer. */
  // Not loaded with the workspace any more: the Unassigned Leads page loads them page by page through
  // v2UnassignedLeadsPage, since they can run to many thousands (a cap of the newest 5,000 used to hide older ones).
  // Only the count is loaded here, for the sidebar.
  /* meetings, references, ambassador appointments, ambassador lead inflow */
  const meetP = Promise.all([
    db.from("lead_zoom_meetings").select("host_user_id, start_time, created_at, lead_id").gte("start_time", since60).limit(5000),
    db.from("lead_google_meetings").select("host_user_id, start_time, created_at, lead_id").gte("start_time", since60).limit(5000),
    db.from("leads").select("created_by, created_at, id, first_name, last_name").eq("lead_database", "reference_leads").gte("created_at", since60).limit(10000),
    db.from("leads").select("ambassador_imported_by, created_at, id, first_name, last_name").not("ambassador_imported_by", "is", null).gte("created_at", since60).limit(10000),
    // A lead a sales person tags to an Ambassador (Channel Partner picker / bulk-upload Ambassador dropdown)
    // is just as much "their reference" as one the Ambassador submits themselves, but it never touches
    // ambassador_imported_by — it only writes lead_channel_partners. Merge both sources below so an
    // Ambassador's "Leads added" target actually counts leads assigned to them, not just self-submitted ones.
    db.from("lead_channel_partners").select("ambassador_id, assigned_at, lead_id, lead:leads(first_name, last_name)").gte("assigned_at", since60).limit(10000),
  ]);
  const unassignedRows: LeadRow[] = [];
  // The counts below are asked for together with the meetings above, not one after another.
  const unassignedP = isAmbassadorOnly ? Promise.resolve({ count: 0 }) : db.from("lead_product_assignments").select("id", { count: "exact", head: true }).eq("is_active", true).is("assigned_to", null);
  let bell: { fresh: number; overdue: number } | undefined;
  const bellP = !lite ? Promise.resolve(undefined) : (async () => {
    const lost = resolutions.filter((r) => r.bucket === "lost").map((r) => r.id);
    const scoped = (q: ReturnType<typeof countQ>) => (isAdmin || isMarketingOnly ? q : q.in("assigned_to", scope));
    const countQ = () => db.from("lead_product_assignments").select("id", { count: "exact", head: true }).eq("is_active", true);
    const [freshRes, overdueRes] = await Promise.all([
      scoped(countQ()).eq("is_new_inbound", true),
      scoped(countQ()).lt("next_follow_up_at", new Date(Date.now() - DAY).toISOString()).or(lost.length ? `latest_resolution_id.is.null,latest_resolution_id.not.in.(${lost.join(",")})` : "id.not.is.null"),
    ]);
    return { fresh: freshRes.count ?? 0, overdue: overdueRes.count ?? 0 };
  })();

  /* Sidebar badge counts (Leads Master, Focused Leads, Uncategorized, Follow-ups, Do Not Call, per product).
   * A few cheap, indexed `count: exact, head: true` queries — never the actual rows — so every badge stays
   * correct even on a "lite" load (rows is empty there), the same way unassignedCount already does. Matches
   * LeadRow.bucket !== "lost" (metrics.ts isLive) and LeadRow.product === "UNCATEGORIZED" (buildRow above)
   * exactly, so a badge always agrees with what that list actually shows. */
  const lostResolutionIds = resolutions.filter((r) => r.bucket === "lost").map((r) => r.id);
  // "UNCATEGORIZED" is itself a real, active row in lead_products (most assignments point to it) — it must stay
  // OUT of this list, or "not in active products" below wrongly excludes exactly the rows it should be counting.
  const activeProductIds = products.filter((p) => p.code !== "UNCATEGORIZED").map((p) => p.id);
  const todayInIndia = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const sidebarScoped = () => { let q = db.from("lead_product_assignments").select("id", { count: "exact", head: true }).eq("is_active", true); if (!isAdmin && !isMarketingOnly) q = q.in("assigned_to", scope); return q; };
  const sidebarNotLost = (q: ReturnType<typeof sidebarScoped>) => lostResolutionIds.length ? q.or(`latest_resolution_id.is.null,latest_resolution_id.not.in.(${lostResolutionIds.join(",")})`) : q;
  const sidebarP = isAmbassadorOnly
    ? Promise.resolve({ total: 0, focused: 0, uncategorized: 0, followUps: 0, dnd: 0, byProduct: {} as Record<string, number> })
    : (async () => {
      const [totalRes, focusedRes, uncatRes, followRes, dndRes, ...productRes] = await Promise.all([
        sidebarNotLost(sidebarScoped()),
        sidebarNotLost(sidebarScoped()).eq("focused_on", todayInIndia),
        activeProductIds.length ? sidebarScoped().or(`product_id.is.null,product_id.not.in.(${activeProductIds.join(",")})`) : sidebarScoped(),
        sidebarNotLost(sidebarScoped()).not("next_follow_up_at", "is", null).lte("next_follow_up_at", new Date().toISOString()),
        lostResolutionIds.length ? sidebarScoped().in("latest_resolution_id", lostResolutionIds) : Promise.resolve({ count: 0 }),
        ...products.map((p) => sidebarNotLost(sidebarScoped()).eq("product_id", p.id)),
      ]);
      return {
        total: totalRes.count ?? 0, focused: focusedRes.count ?? 0, uncategorized: uncatRes.count ?? 0, followUps: followRes.count ?? 0, dnd: dndRes.count ?? 0,
        byProduct: Object.fromEntries(products.map((p, i) => [p.code, productRes[i]?.count ?? 0])),
      };
    })();
  const unassignedCount = (await unassignedP).count ?? 0;
  const sidebarCounts = await sidebarP;
  bell = await bellP;

  const [zoom, meet, refs, ambL, ambCp] = await meetP;
  const t0 = Date.now();
  const meetings: MeetEv[] = [...(zoom.data ?? []).map((m: Raw) => ({ ...m, kind: "Zoom" })), ...(meet.data ?? []).map((m: Raw) => ({ ...m, kind: "Google Meet" }))].map((m: Raw) => ({ u: s(m.host_user_id), t: s(m.start_time), sentAt: s(m.created_at) || s(m.start_time), kind: s(m.kind), leadId: s(m.lead_id), upcoming: new Date(s(m.start_time)).getTime() > t0 }));
  const leadName = (r: Raw) => [r.first_name, r.last_name].filter(Boolean).join(" ") || "Lead";
  const references: SimpleEv[] = (refs.data ?? []).map((r: Raw) => ({ u: s(r.created_by), t: s(r.created_at), leadId: s(r.id), name: leadName(r) }));
  const ambLeadKeys = new Set<string>();
  const ambLeads: SimpleEv[] = [
    ...(ambL.data ?? []).map((r: Raw) => { ambLeadKeys.add(`${s(r.ambassador_imported_by)}:${s(r.id)}`); return { u: s(r.ambassador_imported_by), t: s(r.created_at), leadId: s(r.id), name: leadName(r) }; }),
    ...(ambCp.data ?? []).filter((r: Raw) => !ambLeadKeys.has(`${s(r.ambassador_id)}:${s(r.lead_id)}`)).map((r: Raw) => ({ u: s(r.ambassador_id), t: s(r.assigned_at), leadId: s(r.lead_id), name: leadName((r.lead as Raw) ?? {}) })),
  ];
  let ambassadorTargetLeads: SimpleEv[] | undefined;
  if (isAmbassadorOnly) {
    const targetLeads = new Map<string, SimpleEv>();
    const collect = (rows: Raw[]) => rows.forEach((r) => targetLeads.set(s(r.id), { u: user.userId, t: s(r.created_at), leadId: s(r.id), name: leadName(r) }));
    const own = await pageAll<Raw>((from, to) => db.from("leads").select("id, created_at, first_name, last_name").or(`created_by.eq.${user.userId},ambassador_imported_by.eq.${user.userId}`).gte("created_at", since60).order("id").range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>);
    collect(own.data);
    if (own.error) warnings.push("Ambassador target leads could not be fully loaded.");
    for (let i = 0; i < ambassadorLeadIds.length; i += 300) {
      const shared = await pageAll<Raw>((from, to) => db.from("leads").select("id, created_at, first_name, last_name").in("id", ambassadorLeadIds.slice(i, i + 300)).gte("created_at", since60).order("id").range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>);
      collect(shared.data);
      if (shared.error) warnings.push("Ambassador target leads could not be fully loaded.");
    }
    ambassadorTargetLeads = [...targetLeads.values()];
  }
  const ambProduct = products.find((p) => p.code.toUpperCase() === "AMBASSADOR");
  const ambAppointed: SimpleEv[] = asg.data.filter((a) => ambProduct && s(a.product_id) === ambProduct.id && a.latest_resolution_id && resById.get(s(a.latest_resolution_id))?.bucket === "closing" && a.assigned_to).map((a) => ({ u: s(a.assigned_to), t: s(a.updated_at), leadId: s((a.lead as Raw)?.id), name: leadName((a.lead as Raw) ?? {}) }));

  // The LMS is a module inside this CRM. Who sees it, and which of its pages, comes from the LMS rules
  // (public.lms_settings, merged over the defaults in app/lib/lms/config.ts) and this viewer's LMS role.
  // Resolved here so the module bar and sidebar need no second round-trip. Until the foundation
  // migration has run, only an admin sees the module (with a notice explaining what to run).
  const lmsRole = lmsRoleOf(user.roles);
  const lmsState = await lmsP;
  fillPhotos(await photoP);
  const lmsNav = lmsPages(lmsRole, lmsState.settings.access);
  const lms = { visible: lmsState.ready ? lmsNav.length > 0 : lmsRole === "admin", url: "", ready: lmsState.ready, role: lmsRole, access: lmsState.settings.access };

  return { full: !lite, bell, generatedAt: new Date().toISOString(), me: user.userId, roles: user.roles, displayName: user.displayName, scope, people, photos, products, resolutions, rows, ambassadorManagedRows, unassignedRows, unassignedCount, sidebarCounts, ambassadorOwner, myAgreementLink, calls: callEv, meetings, references, ambAppointed, ambLeads, ambassadorTargetLeads, targets, hygiene, columns, warnings, lms };
}
