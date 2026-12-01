# Altus CRM v2 — UI/UX Implementation Pack (File 5 of 5)

> **How to use this file:** open Claude Code (or Claude with your repo connected) in the `Altus-corp/Altus-CRM` repository, attach this file, and say:
> **"Implement this pack exactly as written. Follow Part A step by step."**
>
> Built and checked against commit `6fd74dc` of `Altus-corp/Altus-CRM` (Next.js 16.4.2 · React 19 · Tailwind 4 · Supabase). Every file below was compiled with `tsc`, linted with the repo's ESLint config (0 errors), built with `next build`, and click-tested in a browser before it was written into this pack.

---

## PART A — Instructions for Claude (follow in order)

You are adding a **new front end** ("v2") to an existing, live CRM. Your #1 rule: **do not break anything that exists.**

### Ground rules
1. **Only create the new files listed in Part C.** Do not edit, rename, move or delete any existing file — the single optional exception is Step 7.
2. **Copy every file exactly as given.** Do not "improve", reformat or partially paste. If a path already exists, stop and tell the user.
3. v2 lives at **`/crm`**. The classic CRM at **`/dashboard`** stays exactly as it is. Both use the same login, Supabase project, tables, APIs and server actions.
4. **All writes in v2 call the existing server actions** in `app/dashboard/leads/actions.ts` (`updateLeadResolutionInline`, `updateLeadFollowUp`, `updateLeadStageInline`, `updateLeadDetails`, `manuallyAssignLeads`, `createLeadNote`, `createManualLead`). Do not rewrite them. All DB triggers, notifications, round robin and activity logs keep working unchanged.
5. This repo's `AGENTS.md` says the Next.js version has breaking changes. The code below already follows this repo's conventions (`cacheComponents: true`, `export const instant = false`, `await connection()`, `params` as a Promise, `proxy.ts`). Do not "modernise" it.

### Step-by-step (≈ 45–60 minutes)
| # | Step | Time |
|---|------|------|
| 1 | `git checkout -b crm-v2-ui` | 1 min |
| 2 | Create all **24 files** in **Part C** (22 code files + 1 SQL + 1 manifest) with the exact content. | 10 min |
| 3 | Run the SQL file in **Supabase → SQL Editor** (`supabase/migrations/20261117_crm_v2_ui.sql`). It is **additive only**: it creates 4 new tables and changes nothing else. It is safe to run twice. | 3 min |
| 4 | Add the env vars from **Part B** to `.env.local` and to Vercel (Production + Preview). `ANTHROPIC_API_KEY` is optional: without it, AI insights use the built-in rule engine. | 5 min |
| 5 | `npm run build`. It must pass. If it fails, read the error and fix **only inside the new files**. | 5 min |
| 6 | `npm run dev` and open `http://localhost:3000/crm`. Log in, then go through the **Part D checklist**. | 15 min |
| 7 | *(Optional — only when the user says "make v2 the default")* In `app/login/actions.ts`, change the post-login `redirect("/dashboard")` to `redirect(process.env.CRM_DEFAULT_UI === "v2" ? "/crm" : "/dashboard")`, then set `CRM_DEFAULT_UI=v2` in Vercel. To roll back, delete the env var. No redeploy of code is needed. | 3 min |
| 8 | Commit (`feat: Altus CRM v2 UI at /crm`), push, deploy the preview, then promote it. | 10 min |

### If anything goes wrong
- The classic CRM is untouched, so users can keep working at `/dashboard`.
- **To remove v2 completely:** delete the folders `app/crm`, `app/api/crm2`, `app/lib/crm2`, `components/crm2` and the file `public/crm.webmanifest`. Optionally run the rollback line at the bottom of the SQL file.

---

## PART B — Environment variables (add; do not remove any)
```bash
# Optional — enables Claude-written insights + "Ask AI". Without it, the rule engine is used.
ANTHROPIC_API_KEY=
# Optional overrides
CRM2_AI_MODEL=claude-sonnet-5-5
CRM2_MAX_ROWS=20000                 # most recent lead×product assignments loaded per visit
NEXT_PUBLIC_OS_BILLING_URL=https://os.altuscorp.in/billing
# Optional, Step 7: make /crm the page users land on after login
CRM_DEFAULT_UI=v2
```
Everything else (Supabase keys, SMTP, Altus Contacts, Zoom, Google) is reused as-is.

---

## PART C — Files to create

**What each file does**
| File | Purpose |
|---|---|
| `supabase/migrations/20261117_crm_v2_ui.sql` | 4 new tables: `crm_resolution_buckets`, `crm_hygiene_rules`, `crm_targets`, `crm_ai_insight_cache` (with RLS) |
| `app/lib/crm2/config.ts` | Pastel colour meanings, priority buckets (Closing → Negotiation → Follow-up → Approach), modules, dashboards per role, periods, default targets |
| `app/lib/crm2/types.ts` | Workspace types: one row per lead × product assignment |
| `app/lib/crm2/workspace.ts` | **Read-only** server loader: Supabase → Workspace (role-scoped; PII hidden for marketing-only roles) |
| `app/lib/crm2/metrics.ts` | All dashboard maths (calling, ageing, follow-ups, targets surplus/deficit, inflow, ranking, hygiene, funnel, sources, speed to lead, best time, AI rule engine) |
| `app/crm/actions.ts` | Server actions: wrappers around the existing actions, plus target/bucket/hygiene saves and email via the user's own SMTP |
| `app/api/crm2/ai/route.ts` | Claude API for insights + Ask AI, cached for 2 h; falls back to rules when there is no key |
| `app/crm/layout.tsx`, `app/crm/page.tsx`, `app/crm/[...slug]/page.tsx`, `app/crm/[...slug]/loading.tsx` | Routes `/crm/<module>/<page>` |
| `app/crm/crm.css` | All v2 styles, scoped under `.crm2`, so classic pages are not affected. Includes the phone layout. |
| `components/crm2/*.tsx` | UI: shell (module bar that auto-hides after 8 s, retained sidebar, title bar), filter bar, KPI chips, **DataTable** (group by, select all, change any field, sort ↑↓, local search, columns, freeze, pagination, Excel/PDF/Email/WhatsApp/Print, duplicates, transpose, min/max, Table/Kanban/Cards/Calendar), lead window, dashboards, charts |
| `public/crm.webmanifest` | Lets users install `/crm` on a phone from a link (Add to Home Screen) |


### C.1 `supabase/migrations/20261117_crm_v2_ui.sql`

````sql
-- Altus CRM v2 UI — ADDITIVE ONLY. Creates 4 new tables; changes nothing that exists.
-- Safe to run twice. Safe to roll back with the DROP block at the bottom.

-- 1) Which call resolution counts as Closing / Negotiation / Follow-up / Approach / Lost
create table if not exists public.crm_resolution_buckets (
  resolution_id uuid primary key references public.lead_resolutions(id) on delete cascade,
  bucket text not null check (bucket in ('closing','negotiation','followup','approach','new','lost')),
  updated_at timestamptz not null default now()
);

-- 2) Data-hygiene rules: which fields must be filled, from which stage bucket onward
create table if not exists public.crm_hygiene_rules (
  field_key text primary key,
  label text not null,
  from_bucket text not null default 'followup' check (from_bucket in ('approach','followup','negotiation','closing')),
  weight smallint not null default 1 check (weight between 1 and 3),
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.crm_hygiene_rules (field_key, label)
select 'email', 'Email' where not exists (select 1 from public.crm_hygiene_rules where field_key = 'email');
insert into public.crm_hygiene_rules (field_key, label)
select c.field_key, c.label from public.lead_table_columns c
where c.source = 'custom' and not exists (select 1 from public.crm_hygiene_rules h where h.field_key = c.field_key)
order by c.position limit 12;

-- 3) Weekly targets per person (sales: demos, references, ambassadors, calls/day · ambassador: demos, leads)
create table if not exists public.crm_targets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  demos smallint not null default 3,
  references_per_week smallint not null default 15,
  ambassadors smallint not null default 3,
  calls_per_day smallint not null default 60,
  leads smallint not null default 10,
  updated_at timestamptz not null default now()
);

-- 4) AI insight cache (one row per role + product + period; refreshed every 2 h)
create table if not exists public.crm_ai_insight_cache (
  cache_key text primary key,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.crm_resolution_buckets enable row level security;
alter table public.crm_hygiene_rules enable row level security;
alter table public.crm_targets enable row level security;
alter table public.crm_ai_insight_cache enable row level security;

drop policy if exists "crm2 read buckets" on public.crm_resolution_buckets;
create policy "crm2 read buckets" on public.crm_resolution_buckets for select to authenticated using (true);
drop policy if exists "crm2 admin buckets" on public.crm_resolution_buckets;
create policy "crm2 admin buckets" on public.crm_resolution_buckets for all to authenticated using (public.has_role('admin')) with check (public.has_role('admin'));

drop policy if exists "crm2 read hygiene" on public.crm_hygiene_rules;
create policy "crm2 read hygiene" on public.crm_hygiene_rules for select to authenticated using (true);
drop policy if exists "crm2 admin hygiene" on public.crm_hygiene_rules;
create policy "crm2 admin hygiene" on public.crm_hygiene_rules for all to authenticated using (public.has_role('admin')) with check (public.has_role('admin'));

drop policy if exists "crm2 read targets" on public.crm_targets;
create policy "crm2 read targets" on public.crm_targets for select to authenticated using (true);
drop policy if exists "crm2 admin targets" on public.crm_targets;
create policy "crm2 admin targets" on public.crm_targets for all to authenticated using (public.has_role('admin')) with check (public.has_role('admin'));
-- crm_ai_insight_cache: no policies on purpose → only the server (service role) reads/writes it.

-- ROLLBACK (only if you want to remove v2 completely):
-- drop table if exists public.crm_ai_insight_cache, public.crm_targets, public.crm_hygiene_rules, public.crm_resolution_buckets;
````

### C.2 `app/lib/crm2/config.ts`

````ts
// Altus CRM v2 — static configuration shared by server and client.
import type { AppRole } from "@/app/lib/roles";

export type Tone = "slate" | "lav" | "sky" | "peach" | "butter" | "mint" | "rose" | "sage" | "aqua";
export const TONES: Record<Tone, { name: string; bg: string; bd: string; ink: string; mk: string; means: string }> = {
  slate: { name: "Slate", bg: "#EEF1F5", bd: "#D5DBE4", ink: "#3E4A5C", mk: "#8592A6", means: "Totals · neutral counts" },
  lav: { name: "Lavender", bg: "#F1EDFB", bd: "#DCD3F4", ink: "#4B3A8F", mk: "#7E6BC9", means: "New · not yet called · not read" },
  sky: { name: "Sky", bg: "#E8F2FB", bd: "#CDE1F4", ink: "#1F4F7A", mk: "#4F93D2", means: "Approach · in progress · meetings & demos" },
  peach: { name: "Peach", bg: "#FDEEE4", bd: "#F7D6C0", ink: "#8A4317", mk: "#E08A4F", means: "Follow-up · pending · call back" },
  butter: { name: "Butter", bg: "#FCF5D9", bd: "#F1E3A6", ink: "#6E5604", mk: "#C9A227", means: "Negotiation · ageing · needs attention" },
  mint: { name: "Mint", bg: "#E4F4EC", bd: "#C4E6D4", ink: "#1D6146", mk: "#3FA77A", means: "Closing · won · connected · done" },
  rose: { name: "Rose", bg: "#FBE8EC", bd: "#F3CCD5", ink: "#8E2A40", mk: "#D9677E", means: "Lost · DND · overdue · deficit" },
  sage: { name: "Sage", bg: "#EDF3E5", bd: "#D6E4C3", ink: "#47602B", mk: "#7FA35A", means: "Targets · surplus · revenue · commission" },
  aqua: { name: "Aqua", bg: "#E2F4F4", bd: "#C2E5E6", ink: "#145E61", mk: "#2FA4A9", means: "AI insights · data hygiene" },
};

export type BucketKey = "closing" | "negotiation" | "followup" | "approach" | "new" | "lost";
export const BUCKETS: { key: BucketKey; label: string; tone: Tone; weight: number }[] = [
  { key: "closing", label: "Closing", tone: "mint", weight: 100 },
  { key: "negotiation", label: "Negotiation", tone: "butter", weight: 75 },
  { key: "followup", label: "Follow-up", tone: "peach", weight: 50 },
  { key: "approach", label: "Approach", tone: "sky", weight: 25 },
  { key: "new", label: "New / Not called", tone: "lav", weight: 10 },
  { key: "lost", label: "Lost / DND", tone: "rose", weight: 0 },
];
export const BUCKET = Object.fromEntries(BUCKETS.map((b) => [b.key, b])) as Record<BucketKey, (typeof BUCKETS)[number]>;

/** Default resolution → bucket map. Admin can override in Control Panel → Stage Buckets (table crm_resolution_buckets). */
export const DEFAULT_RESOLUTION_BUCKETS: Record<string, BucketKey> = {
  "verbal yes": "closing", "agreement sent": "closing", "agreement signed/ waived": "closing", "agreement signed / waived": "closing", "agreement signed": "closing", "proposal signed": "closing", delivered: "closing", "already done": "closing",
  negotiation: "negotiation", "negotiation/ queries": "negotiation", "negotiation / queries": "negotiation", "proposal sent": "negotiation", "proposal drafted": "negotiation",
  "follow up": "followup", "call back": "followup", "call for next": "followup", "i will get back": "followup", "demo given": "followup", "meeting scheduled": "followup", "invite again": "followup", tentative: "followup", registered: "followup",
  ringing: "approach", busy: "approach", "no busy": "approach", escalated: "approach", "did not attend": "approach",
  "not interested": "lost", lost: "lost", dnd: "lost", "wrong number": "lost", "junk lead": "lost", "meeting cancelled": "lost", abandoned: "lost", cancelled: "lost", "old, graduate": "lost",
};

export const PERIODS = [
  { key: "1", label: "Today", days: 1 }, { key: "3", label: "3 days", days: 3 }, { key: "7", label: "7 days", days: 7 },
  { key: "10", label: "10 days", days: 10 }, { key: "15", label: "15 days", days: 15 }, { key: "22", label: "22 days", days: 22 },
  { key: "30", label: "30 days", days: 30 }, { key: "range", label: "Date range", days: 45 },
] as const;

export type ModuleDef = { id: string; label: string; icon: string; soon?: boolean; ext?: string; roles?: AppRole[] };
export const MODULES: ModuleDef[] = [
  { id: "dashboards", label: "Dashboards", icon: "dash" },
  { id: "marketing", label: "Marketing", icon: "megaphone", soon: true },
  { id: "sales", label: "Sales", icon: "trend" },
  { id: "ambassadors", label: "Ambassadors", icon: "users" },
  { id: "lms", label: "LMS", icon: "cap", soon: true },
  { id: "billing", label: "Billing", icon: "receipt", ext: process.env.NEXT_PUBLIC_OS_BILLING_URL || "https://os.altuscorp.in/billing" },
  { id: "incentives", label: "Incentives", icon: "gift", soon: true },
  { id: "marketing-kpi", label: "Marketing KPI", icon: "target", soon: true },
  { id: "sales-kpi", label: "Sales KPI", icon: "gauge", soon: true },
  { id: "admin", label: "Admin Panel", icon: "shield", roles: ["admin"] },
  { id: "control", label: "Control Panel", icon: "sliders", roles: ["admin"] },
];

export type DashDef = { id: string; label: string; icon: string; tone: Tone; roles: AppRole[] };
const ALL: AppRole[] = ["admin", "sales_manager", "sales_executive", "consultant", "ambassador", "marketing_manager", "marketing_executive"];
const MGMT: AppRole[] = ["admin", "sales_manager"];
const SALES: AppRole[] = ["admin", "sales_manager", "sales_executive", "consultant"];
export const DASHES: DashDef[] = [
  { id: "my-day", label: "My Day", icon: "home", tone: "slate", roles: ["sales_executive", "sales_manager", "consultant"] },
  { id: "my-ambassador", label: "My Ambassador Desk", icon: "home", tone: "slate", roles: ["ambassador"] },
  { id: "hot", label: "Focus Now · Hot Pipeline", icon: "fire", tone: "mint", roles: [...SALES, "ambassador"] },
  { id: "ai", label: "AI Insights", icon: "spark", tone: "aqua", roles: ALL },
  { id: "calling", label: "Calling Report", icon: "phone", tone: "sky", roles: SALES },
  { id: "ageing", label: "Lead Ageing", icon: "clock", tone: "butter", roles: SALES },
  { id: "follow-ups", label: "Follow-ups", icon: "cal", tone: "peach", roles: SALES },
  { id: "ranking", label: "Sales Ranking", icon: "trophy", tone: "sage", roles: SALES },
  { id: "targets", label: "Targets · Surplus / Deficit", icon: "target", tone: "rose", roles: [...SALES, "ambassador"] },
  { id: "ambassador-inflow", label: "Ambassador Lead Inflow", icon: "users", tone: "lav", roles: [...MGMT, "marketing_manager"] },
  { id: "assignments", label: "Leads Assigned per Sales Person", icon: "layers", tone: "lav", roles: [...MGMT, "marketing_manager"] },
  { id: "hygiene", label: "Data Hygiene", icon: "db", tone: "aqua", roles: [...SALES, "marketing_manager"] },
  { id: "resolution", label: "Activity Resolution", icon: "list", tone: "slate", roles: SALES },
  { id: "funnel", label: "Conversion Funnel", icon: "funnel", tone: "sky", roles: [...MGMT, "marketing_manager"] },
  { id: "sources", label: "Lead Sources", icon: "megaphone", tone: "sage", roles: [...MGMT, "marketing_manager", "marketing_executive"] },
  { id: "speed", label: "Speed to Lead", icon: "clock", tone: "butter", roles: MGMT },
  { id: "best-time", label: "Best Time to Call", icon: "phone", tone: "sky", roles: SALES },
  { id: "meetings", label: "Meetings & Demos", icon: "video", tone: "sky", roles: [...SALES, "ambassador"] },
  { id: "ambassador-performance", label: "Ambassador Performance", icon: "trophy", tone: "sage", roles: MGMT },
  { id: "lost", label: "Lost & DND Reasons", icon: "ban", tone: "rose", roles: [...MGMT, "marketing_manager"] },
];
export const DEFAULT_DASH: Partial<Record<AppRole, string>> = { admin: "hot", sales_manager: "hot", sales_executive: "my-day", consultant: "my-day", ambassador: "my-ambassador", marketing_manager: "sources", marketing_executive: "sources" };
export const primaryRole = (roles: AppRole[]): AppRole => (["admin", "sales_manager", "sales_executive", "consultant", "marketing_manager", "marketing_executive", "ambassador"] as AppRole[]).find((r) => roles.includes(r)) ?? roles[0];
export const dashesFor = (roles: AppRole[]) => DASHES.filter((d) => d.roles.some((r) => roles.includes(r)));
export const modulesFor = (roles: AppRole[]) => MODULES.filter((m) => !m.roles || m.roles.some((r) => roles.includes(r))).filter((m) => !(roles.length === 1 && roles[0] === "ambassador" && !["dashboards", "sales", "ambassadors"].includes(m.id)));

export const DEFAULT_TARGETS = { sales: { demos: 3, references: 15, ambassadors: 3, callsPerDay: 60 }, ambassador: { demos: 3, leads: 10 } };
````

### C.3 `app/lib/crm2/types.ts`

````ts
import type { AppRole } from "@/app/lib/roles";
import type { BucketKey } from "./config";

export type Person = { id: string; name: string; roles: AppRole[]; managerId: string | null };
export type ProductDef = { id: string; code: string; name: string; stages: { id: string; name: string }[] };
export type ResolutionDef = { id: string; name: string; bucket: BucketKey };

/** One row per lead × product assignment — every view (table, kanban, cards, calendar, dashboards) reads these. */
export type LeadRow = {
  id: string; // lead_product_assignments.id
  leadId: string;
  no: string;
  name: string;
  first: string;
  last: string;
  company: string;
  phone: string;
  email: string;
  product: string; // product code
  productId: string | null;
  stage: string;
  stageId: string | null;
  resolution: string | null;
  resolutionId: string | null;
  bucket: BucketKey;
  owner: string | null; // assigned_to
  assignedAt: string | null;
  nextFollowUp: string | null;
  lastCalledAt: string | null;
  calls: number;
  connected: number;
  createdAt: string;
  source: string; // leads.lead_database
  ambassador: string | null; // leads.ambassador_imported_by
  isNew: boolean;
  custom: Record<string, string>;
};
export type CallEv = { u: string; t: string; c: boolean; out: boolean; d: number; a: string | null };
export type MeetEv = { u: string; t: string; kind: string; leadId: string; upcoming: boolean };
export type SimpleEv = { u: string; t: string };
export type TargetSet = { demos?: number; references?: number; ambassadors?: number; callsPerDay?: number; leads?: number };
export type HygieneRule = { key: string; label: string; fromBucket: BucketKey; weight: number };

export type Workspace = {
  generatedAt: string;
  me: string;
  roles: AppRole[];
  displayName: string;
  scope: string[]; // sales users this viewer can see
  people: Person[];
  products: ProductDef[];
  resolutions: ResolutionDef[];
  rows: LeadRow[];
  calls: CallEv[];
  meetings: MeetEv[];
  references: SimpleEv[];
  ambAppointed: SimpleEv[];
  ambLeads: SimpleEv[];
  targets: Record<string, TargetSet>;
  hygiene: HygieneRule[];
  columns: { key: string; label: string; source: string }[];
  warnings: string[];
};
````

### C.4 `app/lib/crm2/workspace.ts`

````ts
import "server-only";
// Altus CRM v2 — one server loader that turns the existing Supabase tables into the Workspace payload.
// READ-ONLY. All writes go through the existing server actions in app/dashboard/leads/actions.ts.
import { createAdminClient } from "@/app/lib/supabase/admin";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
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

async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, cap = MAX_ROWS): Promise<{ data: T[]; error: string | null }> {
  const out: T[] = [];
  for (let from = 0; from < cap; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) return { data: out, error: error.message };
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return { data: out, error: null };
}

export async function loadWorkspace(user: User): Promise<Workspace> {
  const db = createAdminClient();
  const warnings: string[] = [];
  const isAdmin = user.roles.includes("admin");
  const isAmbassadorOnly = user.roles.includes("ambassador") && !isAdmin && !user.roles.some((r) => SALES_ROLES.includes(r));
  const isMarketingOnly = !isAdmin && !user.roles.some((r) => SALES_ROLES.includes(r)) && !isAmbassadorOnly;
  const since60 = new Date(Date.now() - 60 * DAY).toISOString();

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

  /* scope: who this viewer may see */
  let scope: string[];
  if (isAdmin || isMarketingOnly) scope = salesIds;
  else if (user.roles.includes("sales_manager")) scope = [user.userId, ...(await getSalesManagerTeamMemberIds(user.userId).catch(() => []))];
  else scope = [user.userId];

  /* config */
  const [{ data: prodRows }, { data: stageRows }, { data: resRows }, { data: colRows }, bucketRes, hygRes, tgtRes] = await Promise.all([
    db.from("lead_products").select("id, code, name, is_active").eq("is_active", true),
    db.from("lead_stages").select("id, product_id, name, position, is_active").eq("is_active", true).order("position"),
    db.from("lead_resolutions").select("id, name, is_active").eq("is_active", true),
    db.from("lead_table_columns").select("field_key, label, source, position").order("position"),
    db.from("crm_resolution_buckets").select("resolution_id, bucket"),
    db.from("crm_hygiene_rules").select("field_key, label, from_bucket, weight, is_active").eq("is_active", true),
    db.from("crm_targets").select("user_id, demos, references_per_week, ambassadors, calls_per_day, leads"),
  ]);
  if (bucketRes.error || hygRes.error || tgtRes.error) warnings.push("Run supabase/migrations/20261117_crm_v2_ui.sql to enable editable buckets, hygiene rules and targets (defaults in use).");
  const bucketOverride = new Map((bucketRes.data ?? []).map((b: Raw) => [s(b.resolution_id), b.bucket as BucketKey]));
  const resolutions: ResolutionDef[] = (resRows ?? []).map((r: Raw) => ({ id: s(r.id), name: s(r.name), bucket: bucketOverride.get(s(r.id)) ?? DEFAULT_RESOLUTION_BUCKETS[s(r.name).trim().toLowerCase()] ?? "approach" }));
  const resById = new Map(resolutions.map((r) => [r.id, r]));
  const products: ProductDef[] = (prodRows ?? []).map((p: Raw) => ({ id: s(p.id), code: s(p.code), name: s(p.name), stages: (stageRows ?? []).filter((st: Raw) => s(st.product_id) === s(p.id)).map((st: Raw) => ({ id: s(st.id), name: s(st.name) })) }));
  const prodById = new Map(products.map((p) => [p.id, p]));
  const stageById = new Map(products.flatMap((p) => p.stages.map((st) => [st.id, st.name] as const)));
  const columns = (colRows ?? []).map((c: Raw) => ({ key: s(c.field_key), label: s(c.label), source: s(c.source) }));
  const hygiene: HygieneRule[] = hygRes.data?.length
    ? hygRes.data.map((h: Raw) => ({ key: s(h.field_key), label: s(h.label), fromBucket: (h.from_bucket as BucketKey) || "followup", weight: Number(h.weight) || 1 }))
    : [{ key: "email", label: "Email", fromBucket: "followup", weight: 2 }, ...columns.filter((c) => c.source === "custom").slice(0, 12).map((c) => ({ key: c.key, label: c.label, fromBucket: "followup" as BucketKey, weight: 1 }))];
  const targets: Record<string, TargetSet> = {};
  (tgtRes.data ?? []).forEach((t: Raw) => { targets[s(t.user_id)] = { demos: Number(t.demos) || undefined, references: Number(t.references_per_week) || undefined, ambassadors: Number(t.ambassadors) || undefined, callsPerDay: Number(t.calls_per_day) || undefined, leads: Number(t.leads) || undefined }; });

  /* assignments (lead × product) */
  const sel = "id, lead_id, product_id, stage_id, latest_resolution_id, assigned_to, assigned_at, next_follow_up_at, is_new_inbound, is_active, updated_at, lead:leads!inner(id, lead_number, first_name, last_name, email, phone, created_at, custom_data, lead_database, ambassador_imported_by, created_by)";
  const asg = await pageAll<Raw>((from, to) => {
    let q = db.from("lead_product_assignments").select(sel).eq("is_active", true);
    if (isAmbassadorOnly) q = q.eq("lead.ambassador_imported_by", user.userId);
    else if (!isAdmin && !isMarketingOnly) q = q.in("assigned_to", scope);
    return q.order("created_at", { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>;
  });
  if (asg.error) warnings.push("Lead load: " + asg.error);
  if (asg.data.length >= MAX_ROWS) warnings.push(`Showing the latest ${MAX_ROWS} assignments (raise CRM2_MAX_ROWS to load more).`);
  const asgIds = asg.data.map((a) => s(a.id));

  /* calls (60 d) + call activities (last-called date) */
  const calls = await pageAll<Raw>((from, to) => {
    let q = db.from("lead_call_log").select("user_id, called_at, is_connected, direction, duration_seconds, lead_product_assignment_id").gte("called_at", since60);
    if (!isAdmin && !isMarketingOnly) q = q.in("user_id", isAmbassadorOnly ? [user.userId] : scope);
    return q.order("called_at", { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>;
  }, 60000);
  const callEv: CallEv[] = calls.data.map((c) => ({ u: s(c.user_id), t: s(c.called_at), c: !!c.is_connected, out: c.direction !== "incoming", d: Number(c.duration_seconds) || 0, a: c.lead_product_assignment_id ? s(c.lead_product_assignment_id) : null }));
  const lastCall = new Map<string, string>(); const callCount = new Map<string, [number, number]>();
  callEv.forEach((c) => { if (!c.a) return; if (!lastCall.has(c.a) || lastCall.get(c.a)! < c.t) lastCall.set(c.a, c.t); const k = callCount.get(c.a) ?? [0, 0]; k[0]++; if (c.c) k[1]++; callCount.set(c.a, k); });
  for (let i = 0; i < asgIds.length; i += 300) {
    const { data } = await db.from("lead_activities").select("lead_product_assignment_id, created_at").eq("activity_type", "call").in("lead_product_assignment_id", asgIds.slice(i, i + 300)).order("created_at", { ascending: false }).limit(3000);
    (data ?? []).forEach((a: Raw) => { const id = s(a.lead_product_assignment_id); const t = s(a.created_at); if (!lastCall.has(id) || lastCall.get(id)! < t) lastCall.set(id, t); });
  }

  const ambIds = new Set(people.filter((p) => p.roles.includes("ambassador")).map((p) => p.id));
  const hidePii = isMarketingOnly;
  const rows: LeadRow[] = asg.data.map((a) => {
    const L = (a.lead ?? {}) as Raw; const cd = (L.custom_data ?? {}) as Record<string, unknown>;
    const custom: Record<string, string> = {}; Object.entries(cd).forEach(([k, v]) => { if (v != null && typeof v !== "object") custom[k] = String(v); });
    const res = a.latest_resolution_id ? resById.get(s(a.latest_resolution_id)) : undefined;
    const p = prodById.get(s(a.product_id)); const last = lastCall.get(s(a.id)) ?? null; const cc = callCount.get(s(a.id)) ?? [0, 0];
    const name = [L.first_name, L.last_name].filter(Boolean).join(" ");
    return {
      id: s(a.id), leadId: s(L.id), no: s(L.lead_number), name: hidePii ? `Lead ${s(L.lead_number)}` : name, first: hidePii ? "" : s(L.first_name), last: hidePii ? "" : s(L.last_name),
      company: s(cd.company_name), phone: hidePii ? "" : s(L.phone), email: hidePii ? "" : s(L.email),
      product: p?.code ?? "UNCATEGORIZED", productId: p?.id ?? null, stage: stageById.get(s(a.stage_id)) ?? "—", stageId: a.stage_id ? s(a.stage_id) : null,
      resolution: res?.name ?? null, resolutionId: res?.id ?? null, bucket: res ? res.bucket : last ? "approach" : "new",
      owner: a.assigned_to ? s(a.assigned_to) : null, assignedAt: a.assigned_at ? s(a.assigned_at) : null, nextFollowUp: a.next_follow_up_at ? s(a.next_follow_up_at) : null,
      lastCalledAt: last, calls: cc[0], connected: cc[1], createdAt: s(L.created_at), source: s(L.lead_database).replace(/_/g, " "),
      ambassador: L.ambassador_imported_by && ambIds.has(s(L.ambassador_imported_by)) ? s(L.ambassador_imported_by) : null, isNew: !!a.is_new_inbound, custom,
    };
  });

  /* meetings, references, ambassador appointments, ambassador lead inflow */
  const [zoom, meet, refs, ambL] = await Promise.all([
    db.from("lead_zoom_meetings").select("host_user_id, start_time, lead_id").gte("start_time", since60).limit(5000),
    db.from("lead_google_meetings").select("host_user_id, start_time, lead_id").gte("start_time", since60).limit(5000),
    db.from("leads").select("created_by, created_at").eq("lead_database", "reference_leads").gte("created_at", since60).limit(10000),
    db.from("leads").select("ambassador_imported_by, created_at").not("ambassador_imported_by", "is", null).gte("created_at", since60).limit(10000),
  ]);
  const t0 = Date.now();
  const meetings: MeetEv[] = [...(zoom.data ?? []).map((m: Raw) => ({ ...m, kind: "Zoom" })), ...(meet.data ?? []).map((m: Raw) => ({ ...m, kind: "Google Meet" }))].map((m: Raw) => ({ u: s(m.host_user_id), t: s(m.start_time), kind: s(m.kind), leadId: s(m.lead_id), upcoming: new Date(s(m.start_time)).getTime() > t0 }));
  const references: SimpleEv[] = (refs.data ?? []).map((r: Raw) => ({ u: s(r.created_by), t: s(r.created_at) }));
  const ambLeads: SimpleEv[] = (ambL.data ?? []).map((r: Raw) => ({ u: s(r.ambassador_imported_by), t: s(r.created_at) }));
  const ambProduct = products.find((p) => p.code.toUpperCase() === "AMBASSADOR");
  const ambAppointed: SimpleEv[] = asg.data.filter((a) => ambProduct && s(a.product_id) === ambProduct.id && a.latest_resolution_id && resById.get(s(a.latest_resolution_id))?.bucket === "closing" && a.assigned_to).map((a) => ({ u: s(a.assigned_to), t: s(a.updated_at) }));

  return { generatedAt: new Date().toISOString(), me: user.userId, roles: user.roles, displayName: user.displayName, scope, people, products, resolutions, rows, calls: callEv, meetings, references, ambAppointed, ambLeads, targets, hygiene, columns, warnings };
}
````

### C.5 `app/lib/crm2/metrics.ts`

````ts
// Altus CRM v2 — pure metric functions. Run on the client over the Workspace payload, so every
// dashboard, KPI chip and AI rule uses exactly the same numbers.
import { BUCKET, BUCKETS, DEFAULT_TARGETS, type BucketKey, type Tone } from "./config";
import type { LeadRow, Workspace } from "./types";

export const DAY = 86_400_000;
export const now = () => Date.now();
export const daysSince = (d: string | null | undefined, ref = now()) => (d ? Math.floor((ref - new Date(d).getTime()) / DAY) : null);
export const inDays = (d: string | null | undefined, days: number, ref = now()) => !!d && ref - new Date(d).getTime() < days * DAY && new Date(d).getTime() <= ref;
export const dayKey = (d: string | number | Date) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

export const personName = (ws: Workspace, id: string | null | undefined) => (id && ws.people.find((p) => p.id === id)?.name) || "Unassigned";
export const isLive = (r: LeadRow) => r.bucket !== "lost";

export function priorityScore(l: LeadRow) {
  const b = BUCKET[l.bucket].weight;
  const fu = l.nextFollowUp ? Math.max(0, 20 - Math.abs(daysSince(l.nextFollowUp) ?? 0)) : 0;
  const rec = l.lastCalledAt ? Math.max(0, 15 - (daysSince(l.lastCalledAt) ?? 99)) : 0;
  const pr = (l.custom.priority || "").toLowerCase();
  return Math.round(b + fu + rec + (pr === "high" ? 10 : pr === "medium" ? 5 : 0));
}
export function winProb(l: LeadRow) {
  const base: Record<BucketKey, number> = { closing: 72, negotiation: 48, followup: 26, approach: 11, new: 6, lost: 1 };
  const stale = l.lastCalledAt && (daysSince(l.lastCalledAt) ?? 0) > 7 ? 9 : 0;
  return Math.min(95, Math.max(1, Math.round(base[l.bucket] + (l.connected > 2 ? 5 : 0) - stale)));
}
export function nextAction(l: LeadRow) {
  const d = daysSince(l.lastCalledAt);
  if (l.bucket === "closing") return d != null && d > 2 ? "Call today — closing lead going cold" : "Send agreement / collect payment";
  if (l.bucket === "negotiation") return "Share revised proposal & fix a decision date";
  if (l.bucket === "followup") return l.nextFollowUp && (daysSince(l.nextFollowUp) ?? 0) > 0 ? "Overdue follow-up — call now" : "Book demo / meeting";
  if (l.bucket === "approach") return "Try in the best connect slot (see Best Time to Call)";
  if (l.bucket === "new") return l.owner ? "First call within 24 h of assignment" : "Assign to a sales person";
  return "Archive or move to DND";
}
export const missingFields = (ws: Workspace, l: LeadRow) => ws.hygiene.filter((h) => !fieldValue(l, h.key)).map((h) => h.label);
export function fieldValue(l: LeadRow, key: string): string {
  const std: Record<string, string | null> = { email: l.email, phone: l.phone, first_name: l.first, last_name: l.last, company_name: l.company };
  return (key in std ? std[key] : l.custom[key]) || "";
}
const bucketReached = (rowBucket: BucketKey, from: BucketKey) => {
  const order: BucketKey[] = ["new", "approach", "followup", "negotiation", "closing"];
  return rowBucket !== "lost" && order.indexOf(rowBucket) >= order.indexOf(from);
};

export function callingReport(ws: Workspace, users: string[], days: number) {
  return users.map((id) => {
    const cs = ws.calls.filter((c) => c.u === id && inDays(c.t, days));
    const conn = cs.filter((c) => c.c).length;
    const assigned = ws.rows.filter((r) => r.owner === id && inDays(r.assignedAt, days));
    const called = assigned.filter((r) => r.lastCalledAt).length;
    const tgt = (ws.targets[id]?.callsPerDay ?? DEFAULT_TARGETS.sales.callsPerDay) * Math.min(days, 6);
    return { id, person: personName(ws, id), calls: cs.length, outgoing: cs.filter((c) => c.out).length, incoming: cs.filter((c) => !c.out).length, connected: conn, connectRate: cs.length ? Math.round((conn / cs.length) * 100) : 0, unique: new Set(cs.map((c) => c.a).filter(Boolean)).size, assigned: assigned.length, calledPct: assigned.length ? Math.round((called / assigned.length) * 100) : 0, talkMins: Math.round(sum(cs, (c) => c.d) / 60), followUps: ws.rows.filter((r) => r.owner === id && r.nextFollowUp && inDays(r.lastCalledAt, days)).length, target: tgt };
  });
}
export function dailyCalls(ws: Workspace, users: string[], days: number) {
  const out: { day: string; total: number; connected: number }[] = [];
  for (let d = days - 1; d >= 0; d--) { const k = dayKey(now() - d * DAY); const cs = ws.calls.filter((c) => users.includes(c.u) && dayKey(c.t) === k); out.push({ day: k, total: cs.length, connected: cs.filter((c) => c.c).length }); }
  return out;
}
export function hourHeat(ws: Workspace, users: string[], days: number) {
  const g: Record<string, { n: number; c: number }> = {};
  ws.calls.filter((c) => users.includes(c.u) && inDays(c.t, days)).forEach((c) => { const t = new Date(c.t); const k = `${t.getDay()}-${t.getHours()}`; (g[k] ||= { n: 0, c: 0 }).n++; if (c.c) g[k].c++; });
  return g;
}
export const AGE_BANDS: [string, number, number, Tone][] = [["0–1 d", 0, 1, "mint"], ["2–3 d", 2, 3, "sage"], ["4–7 d", 4, 7, "butter"], ["8–14 d", 8, 14, "peach"], ["15–30 d", 15, 30, "rose"], ["30+ d", 31, 99999, "lav"]];
export function ageing(ws: Workspace, users: string[]) {
  return users.map((id) => {
    const mine = ws.rows.filter((l) => l.owner === id && isLive(l) && l.assignedAt);
    const nc = mine.filter((l) => !l.lastCalledAt);
    const row: Record<string, number | string> = { id, person: personName(ws, id), notCalled: nc.length };
    AGE_BANDS.forEach(([lab, a, b]) => { row[lab] = nc.filter((l) => { const d = daysSince(l.assignedAt) ?? 0; return d >= a && d <= b; }).length; });
    row.followupStale = mine.filter((l) => l.bucket === "followup" && l.lastCalledAt && (daysSince(l.lastCalledAt) ?? 0) > 7).length;
    row.oldest = nc.length ? Math.max(...nc.map((l) => daysSince(l.assignedAt) ?? 0)) : 0;
    return row;
  });
}
export function followups(ws: Workspace, users: string[]) {
  return users.map((id) => {
    const mine = ws.rows.filter((l) => l.owner === id && l.nextFollowUp && isLive(l));
    const d = (l: LeadRow) => -(daysSince(l.nextFollowUp) ?? 0);
    return { id, person: personName(ws, id), overdue: mine.filter((l) => d(l) < 0).length, today: mine.filter((l) => d(l) === 0).length, tomorrow: mine.filter((l) => d(l) === 1).length, week: mine.filter((l) => d(l) > 1 && d(l) <= 7).length, total: mine.length };
  });
}
export function targets(ws: Workspace, users: string[], days: number) {
  const wk = days / 7; const T = (x: number) => Math.max(1, Math.round(x * wk));
  return users.map((id) => {
    const t = { ...DEFAULT_TARGETS.sales, ...ws.targets[id] };
    const demos = ws.meetings.filter((e) => e.u === id && !e.upcoming && inDays(e.t, days)).length;
    const refs = ws.references.filter((e) => e.u === id && inDays(e.t, days)).length;
    const ambs = ws.ambAppointed.filter((e) => e.u === id && inDays(e.t, days)).length;
    return { id, person: personName(ws, id), demosT: T(t.demos), demos, demosGap: demos - T(t.demos), refsT: T(t.references), refs, refsGap: refs - T(t.references), ambT: T(t.ambassadors), ambs, ambGap: ambs - T(t.ambassadors) };
  });
}
export function ambassadorIds(ws: Workspace) { return ws.people.filter((p) => p.roles.includes("ambassador")).map((p) => p.id); }
export function ambTargets(ws: Workspace, days: number, only?: string) {
  const wk = days / 7; const T = (x: number) => Math.max(1, Math.round(x * wk));
  return ambassadorIds(ws).filter((id) => !only || id === only).map((id) => {
    const t = { ...DEFAULT_TARGETS.ambassador, ...ws.targets[id] };
    const demos = ws.meetings.filter((e) => e.u === id && !e.upcoming && inDays(e.t, days)).length;
    const leads = ws.ambLeads.filter((e) => e.u === id && inDays(e.t, days)).length;
    return { id, person: personName(ws, id), demosT: T(t.demos), demos, demosGap: demos - T(t.demos), leadsT: T(t.leads), leads, leadsGap: leads - T(t.leads) };
  });
}
export const INFLOW_DAYS = [1, 3, 7, 10, 15, 22, 30];
export function inflow(ws: Workspace, kind: "amb" | "sales", ids: string[], days: number) {
  return ids.map((id) => {
    const src = kind === "amb" ? ws.ambLeads.filter((e) => e.u === id).map((e) => e.t) : ws.rows.filter((r) => r.owner === id && r.assignedAt).map((r) => r.assignedAt as string);
    const row: Record<string, number | string | number[]> = { id, person: personName(ws, id) };
    INFLOW_DAYS.forEach((d) => { row["d" + d] = src.filter((t) => inDays(t, d)).length; });
    row.range = src.filter((t) => inDays(t, days)).length;
    row.spark = Array.from({ length: 14 }, (_, i) => src.filter((t) => dayKey(t) === dayKey(now() - (13 - i) * DAY)).length);
    return row;
  });
}
export function ranking(ws: Workspace, users: string[], days: number) {
  const cr = Object.fromEntries(callingReport(ws, users, days).map((r) => [r.id, r]));
  const tg = Object.fromEntries(targets(ws, users, days).map((r) => [r.id, r]));
  const rows = users.map((id) => {
    const f = followups(ws, [id])[0];
    return { id, person: personName(ws, id), closures: ws.rows.filter((l) => l.owner === id && l.bucket === "closing").length, calls: cr[id].calls, connected: cr[id].connected, demos: tg[id].demos, demosT: tg[id].demosT, refs: tg[id].refs, refsT: tg[id].refsT, ambs: tg[id].ambs, ambT: tg[id].ambT, discipline: Math.round((f.total ? 1 - f.overdue / f.total : 1) * 100), score: 0, rank: 0 };
  });
  const mx = (k: "closures" | "connected") => Math.max(1, ...rows.map((r) => r[k]));
  rows.forEach((r) => { r.score = Math.round(30 * r.closures / mx("closures") + 20 * Math.min(1, r.demos / r.demosT) + 15 * r.connected / mx("connected") + 15 * Math.min(1, r.refs / r.refsT) + 10 * Math.min(1, r.ambs / r.ambT) + 10 * r.discipline / 100); });
  rows.sort((a, b) => b.score - a.score).forEach((r, i) => { r.rank = i + 1; });
  return rows;
}
export function hygiene(ws: Workspace, leads: LeadRow[]) {
  return (["followup", "negotiation", "closing"] as BucketKey[]).map((b) => {
    const ls = leads.filter((l) => l.bucket === b);
    const rules = ws.hygiene.filter((h) => bucketReached(b, h.fromBucket));
    const row: Record<string, number | string> = { bucket: b, stage: BUCKET[b].label, leads: ls.length };
    let empty = 0;
    ws.hygiene.forEach((h) => { const n = rules.includes(h) ? ls.filter((l) => !fieldValue(l, h.key)).length : 0; row[h.key] = n; empty += n; });
    row.empty = empty; row.complete = ls.length && rules.length ? Math.round(100 - (empty / (ls.length * rules.length)) * 100) : 100;
    return row;
  });
}
export function resolutionReport(ws: Workspace, leads: LeadRow[], days: number) {
  return ws.resolutions.map((r) => { const ls = leads.filter((l) => l.resolutionId === r.id); const p = ls.filter((l) => inDays(l.lastCalledAt, days)).length; return { id: r.id, name: r.name, bucket: BUCKET[r.bucket].label, bucketKey: r.bucket, tone: BUCKET[r.bucket].tone, today: ls.filter((l) => inDays(l.lastCalledAt, 1)).length, period: p, avg: +(p / days).toFixed(1), total: ls.length }; });
}
export function funnel(ws: Workspace, code: string, leads: LeadRow[]) {
  const p = ws.products.find((x) => x.code === code); if (!p) return [];
  const ls = leads.filter((l) => l.product === code && isLive(l)); const idx = (s: string) => p.stages.findIndex((x) => x.name === s);
  return p.stages.map((s, i) => ({ stage: s.name, n: ls.filter((l) => idx(l.stage) >= i).length }));
}
export function sources(leads: LeadRow[]) {
  const srcs = [...new Set(leads.map((l) => l.source || "—"))];
  return srcs.map((s) => { const ls = leads.filter((l) => (l.source || "—") === s); const won = ls.filter((l) => l.bucket === "closing").length; const calls = sum(ls, (l) => l.calls), conn = sum(ls, (l) => l.connected); return { id: s, source: s, leads: ls.length, connectRate: calls ? Math.round((conn / calls) * 100) : 0, hot: ls.filter((l) => l.bucket === "closing" || l.bucket === "negotiation").length, won, conv: ls.length ? +((won / ls.length) * 100).toFixed(1) : 0, lost: ls.filter((l) => l.bucket === "lost").length }; });
}
export function speedToLead(ws: Workspace, users: string[]) {
  return users.map((id) => {
    const mine = ws.rows.filter((l) => l.owner === id && l.assignedAt);
    const firsts = mine.map((l) => { const c = ws.calls.filter((x) => x.a === l.id && new Date(x.t) >= new Date(l.assignedAt as string)).map((x) => new Date(x.t).getTime()); return c.length ? (Math.min(...c) - new Date(l.assignedAt as string).getTime()) / 3_600_000 : null; }).filter((h): h is number => h != null);
    const avg = firsts.length ? sum(firsts, (h) => h) / firsts.length : 0;
    return { id, person: personName(ws, id), assigned: mine.length, called: firsts.length, never: mine.filter((l) => !l.lastCalledAt).length, avgHrs: +avg.toFixed(1), within1h: firsts.length ? Math.round((firsts.filter((h) => h <= 1).length / firsts.length) * 100) : 0, within24h: firsts.length ? Math.round((firsts.filter((h) => h <= 24).length / firsts.length) * 100) : 0 };
  });
}
export function lostReasons(ws: Workspace, leads: LeadRow[]) {
  return ws.resolutions.filter((r) => r.bucket === "lost").map((r) => ({ reason: r.name, n: leads.filter((l) => l.resolutionId === r.id).length })).sort((a, b) => b.n - a.n);
}

/* ---------------- rule-engine insights (used directly, and as the facts sent to Claude) ---------------- */
export type Insight = { cat: string; tone: Tone; sev: "high" | "med" | "low"; title: string; body: string; metric: string | number; action: { label: string; dash?: string; filter?: "closing" | "negotiation" | "overdue" | "never-called" } };
export function insights(ws: Workspace, leads: LeadRow[], users: string[]): Insight[] {
  const out: Insight[] = [];
  const closing = leads.filter((l) => l.bucket === "closing").sort((a, b) => priorityScore(b) - priorityScore(a));
  out.push({ cat: "Money now", tone: "mint", sev: "high", title: `${closing.length} leads are one call from closing`, body: `${closing.filter((l) => (daysSince(l.lastCalledAt) ?? 0) > 3).length} of them not called in 3+ days. Top: ${closing.slice(0, 3).map((l) => l.name).join(", ") || "—"}.`, metric: closing.length, action: { label: "Open closing list", filter: "closing" } });
  const neg = leads.filter((l) => l.bucket === "negotiation");
  out.push({ cat: "Money now", tone: "butter", sev: "high", title: `${neg.length} deals in negotiation`, body: `${neg.filter((l) => !l.nextFollowUp || (daysSince(l.nextFollowUp) ?? 0) > 0).length} have no future follow-up date. Fix a decision date on each call.`, metric: neg.length, action: { label: "Open negotiation list", filter: "negotiation" } });
  const overdue = leads.filter((l) => isLive(l) && l.nextFollowUp && (daysSince(l.nextFollowUp) ?? 0) > 0);
  const by: Record<string, number> = {}; overdue.forEach((l) => { if (l.owner) by[l.owner] = (by[l.owner] || 0) + 1; });
  const worst = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
  out.push({ cat: "Risk", tone: "rose", sev: "high", title: `${overdue.length} follow-ups are overdue`, body: worst ? `${personName(ws, worst[0])} holds ${worst[1]} of them.` : "None — good discipline.", metric: overdue.length, action: { label: "Open overdue follow-ups", filter: "overdue" } });
  const nc = leads.filter((l) => l.owner && !l.lastCalledAt && isLive(l)); const old = nc.filter((l) => (daysSince(l.assignedAt) ?? 0) > 3);
  out.push({ cat: "Risk", tone: "butter", sev: "med", title: `${old.length} assigned leads never called for 3+ days`, body: `Out of ${nc.length} uncalled leads. Re-assign or call before noon.`, metric: old.length, action: { label: "Open ageing list", filter: "never-called" } });
  const tg = targets(ws, users, 7); const behind = tg.filter((r) => r.demosGap < 0);
  out.push({ cat: "People", tone: "rose", sev: behind.length > 2 ? "high" : "med", title: `${behind.length} of ${tg.length} below demo target this week`, body: behind.map((r) => `${r.person} ${r.demos}/${r.demosT}`).join(" · ") || "Everyone on target.", metric: behind.length, action: { label: "Open targets", dash: "targets" } });
  out.push({ cat: "People", tone: "peach", sev: "med", title: `References this week: ${sum(tg, (r) => r.refs)} / ${sum(tg, (r) => r.refsT)}`, body: `${tg.filter((r) => r.refsGap < 0).length} people below 15/week.`, metric: sum(tg, (r) => r.refs), action: { label: "Open targets", dash: "targets" } });
  const heat = hourHeat(ws, users, 30); const hrs: Record<string, { n: number; c: number }> = {};
  Object.entries(heat).forEach(([k, v]) => { const h = k.split("-")[1]; (hrs[h] ||= { n: 0, c: 0 }).n += v.n; hrs[h].c += v.c; });
  const best = Object.entries(hrs).filter(([, v]) => v.n > 20).sort((a, b) => b[1].c / b[1].n - a[1].c / a[1].n).slice(0, 2);
  if (best.length) out.push({ cat: "Opportunity", tone: "sky", sev: "low", title: `Best connect windows: ${best.map(([h]) => `${+h > 12 ? +h - 12 : h}${+h >= 12 ? " PM" : " AM"}`).join(" & ")}`, body: `Connect rate ${best.map(([, v]) => Math.round((v.c / v.n) * 100) + "%").join(" / ")}. Put hot-list calls here.`, metric: Math.round((best[0][1].c / best[0][1].n) * 100) + "%", action: { label: "Open best time", dash: "best-time" } });
  const src = sources(leads).filter((s) => s.leads >= 10).sort((a, b) => b.conv - a.conv);
  if (src.length > 1) out.push({ cat: "Opportunity", tone: "sage", sev: "low", title: `${src[0].source} converts best (${src[0].conv}%)`, body: `${src[src.length - 1].source} converts lowest (${src[src.length - 1].conv}%).`, metric: src[0].conv + "%", action: { label: "Open sources", dash: "sources" } });
  const hy = hygiene(ws, leads); const tot = sum(hy, (r) => Number(r.empty));
  out.push({ cat: "Process", tone: "aqua", sev: "med", title: `${tot} empty fields on leads past follow-up`, body: hy.map((r) => `${r.stage}: ${r.complete}%`).join(" · "), metric: tot, action: { label: "Open hygiene", dash: "hygiene" } });
  const zero = ambTargets(ws, 7).filter((a) => a.leads === 0);
  if (zero.length) out.push({ cat: "People", tone: "lav", sev: "med", title: `${zero.length} ambassadors added zero leads in 7 days`, body: zero.slice(0, 5).map((a) => a.person).join(", "), metric: zero.length, action: { label: "Open ambassador inflow", dash: "ambassador-inflow" } });
  const fc = Math.round(closing.length * 0.72 + neg.length * 0.48 + leads.filter((l) => l.bucket === "followup").length * 0.1);
  out.push({ cat: "Forecast", tone: "mint", sev: "low", title: `Expected closures in 30 days: ~${fc}`, body: "Weighted by stage (Closing 72% · Negotiation 48% · Follow-up 10%).", metric: fc, action: { label: "Open hot pipeline", dash: "hot" } });
  return out;
}
export { BUCKETS };
````

### C.6 `app/crm/actions.ts`

````ts
"use server";
// Altus CRM v2 — thin wrappers. Lead writes call the EXISTING actions so every rule, trigger,
// notification and activity log of the current CRM keeps working unchanged.
import { requireAdmin, requireUser } from "@/app/lib/auth";
import { createClient } from "@/app/lib/supabase/server";
import { createSmtpTransport, getUserSmtpPassword, getUserSmtpSettings } from "@/app/lib/smtp-settings";
import {
  createLeadNote,
  createManualLead,
  manuallyAssignLeads,
  updateLeadDetails,
  updateLeadFollowUp,
  updateLeadResolutionInline,
  updateLeadStageInline,
} from "@/app/dashboard/leads/actions";
import { loadWorkspace } from "@/app/lib/crm2/workspace";

type Target = { leadId: string; assignmentId: string };
export type ActionResult = { ok: boolean; message: string; done?: number };
const fd = (o: Record<string, string>) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => f.set(k, v)); return f; };

export async function refreshWorkspace() {
  const user = await requireUser();
  return loadWorkspace(user);
}

/** Change one field on many rows. Fields map 1:1 to existing actions. */
export async function v2UpdateField(targets: Target[], field: string, value: string): Promise<ActionResult> {
  await requireUser();
  if (!targets.length) return { ok: false, message: "Nothing selected." };
  try {
    if (field === "owner") {
      for (let i = 0; i < targets.length; i += 100) { const f = new FormData(); f.set("assigneeId", value); targets.slice(i, i + 100).forEach((t) => f.append("assignmentId", t.assignmentId)); await manuallyAssignLeads(f); }
      return { ok: true, message: `Reassigned ${targets.length}`, done: targets.length };
    }
    let done = 0;
    for (const t of targets) {
      if (field === "resolutionId") await updateLeadResolutionInline(fd({ leadId: t.leadId, assignmentId: t.assignmentId, resolutionId: value, followUpAt: "", followUpNote: "" }));
      else if (field === "nextFollowUp") await updateLeadFollowUp(fd({ leadId: t.leadId, assignmentId: t.assignmentId, followUpAt: value }));
      else if (field === "stageId") await updateLeadStageInline(fd({ leadId: t.leadId, assignmentId: t.assignmentId, stageId: value }));
      else await updateLeadDetails(fd({ leadId: t.leadId, assignmentId: t.assignmentId, values: JSON.stringify([{ key: field, value }]) }));
      done++;
    }
    return { ok: true, message: `Updated ${done}`, done };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Update failed." };
  }
}

export async function v2LogCall(t: Target, resolutionId: string, followUpAt: string, note: string): Promise<ActionResult> {
  try {
    await updateLeadResolutionInline(fd({ leadId: t.leadId, assignmentId: t.assignmentId, resolutionId, followUpAt, followUpNote: note }));
    return { ok: true, message: "Call logged" };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not log the call." }; }
}

export async function v2AddNote(t: Target, note: string): Promise<ActionResult> {
  try { await createLeadNote(fd({ leadId: t.leadId, assignmentId: t.assignmentId, note })); return { ok: true, message: "Note saved" }; }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not save the note." }; }
}

/* ---------- Control Panel / Admin settings (new tables) ---------- */
export async function v2SaveBucket(resolutionId: string, bucket: string): Promise<ActionResult> {
  await requireAdmin(); const supabase = await createClient();
  const { error } = await supabase.from("crm_resolution_buckets").upsert({ resolution_id: resolutionId, bucket, updated_at: new Date().toISOString() });
  return error ? { ok: false, message: error.message } : { ok: true, message: "Bucket saved" };
}
export async function v2SaveHygieneRule(rule: { field_key: string; label: string; from_bucket: string; weight: number; is_active: boolean }): Promise<ActionResult> {
  await requireAdmin(); const supabase = await createClient();
  const { error } = await supabase.from("crm_hygiene_rules").upsert({ ...rule, updated_at: new Date().toISOString() });
  return error ? { ok: false, message: error.message } : { ok: true, message: "Hygiene rule saved" };
}
export async function v2SaveTarget(userId: string, patch: Partial<{ demos: number; references_per_week: number; ambassadors: number; calls_per_day: number; leads: number }>): Promise<ActionResult> {
  await requireAdmin(); const supabase = await createClient();
  const { error } = await supabase.from("crm_targets").upsert({ user_id: userId, ...patch, updated_at: new Date().toISOString() });
  return error ? { ok: false, message: error.message } : { ok: true, message: "Target saved" };
}

/* ---------- Share: email through the user's own SMTP with Excel / PDF attached ---------- */
export async function v2ShareEmail(input: { to: string; subject: string; text: string; attachments: { filename: string; base64: string; contentType: string }[] }): Promise<ActionResult> {
  const { userId } = await requireUser();
  const [settings, password] = await Promise.all([getUserSmtpSettings(userId), getUserSmtpPassword(userId)]);
  if (!settings || !password) return { ok: false, message: "Set up your email (SMTP) in Settings first." };
  const to = input.to.split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 20);
  if (!to.length) return { ok: false, message: "Enter at least one valid email address." };
  const size = input.attachments.reduce((s, a) => s + a.base64.length, 0); if (size > 14_000_000) return { ok: false, message: "Attachments are too large (max ~10 MB)." };
  try {
    await createSmtpTransport({ host: settings.host, port: settings.port, username: settings.username, password }).sendMail({
      from: settings.from_name ? { name: settings.from_name, address: settings.from_email } : settings.from_email,
      to, subject: input.subject.slice(0, 200), text: input.text.slice(0, 20000),
      attachments: input.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.base64, "base64"), contentType: a.contentType })),
    });
    return { ok: true, message: `Sent to ${to.join(", ")}` };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Email failed." }; }
}

/* ---------- Add lead (uses the existing createManualLead: duplicate checks, round robin, notifications) ---------- */
export async function v2CreateLead(input: { firstName: string; lastName: string; phone: string; email: string; productIds: string[] }): Promise<ActionResult> {
  const f = new FormData(); f.set("firstName", input.firstName); f.set("lastName", input.lastName); f.set("phone", input.phone); f.set("email", input.email); input.productIds.forEach((p) => f.append("productId", p));
  try { const r = await createManualLead(f); return r && typeof r === "object" && "ok" in r ? { ok: Boolean(r.ok), message: String((r as { message?: string }).message ?? "Saved") } : { ok: true, message: "Lead added" }; }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not add the lead." }; }
}
````

### C.7 `app/api/crm2/ai/route.ts`

````ts
// Altus CRM v2 — AI insights. Uses Claude when ANTHROPIC_API_KEY is set; otherwise returns
// { source: "rules" } and the UI shows the rule-engine insights (nothing breaks).
import { requireUser } from "@/app/lib/auth";
import { createAdminClient } from "@/app/lib/supabase/admin";

type Body = { role: string; product: string; period: string; facts: unknown; leads: unknown[]; question?: string };
const MODEL = process.env.CRM2_AI_MODEL || "claude-sonnet-5-5";
const TTL_MS = 2 * 3600_000;

export async function POST(request: Request) {
  const user = await requireUser();
  const body = (await request.json().catch(() => null)) as Body | null;
  if (!body) return Response.json({ error: "Bad request" }, { status: 400 });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return Response.json({ source: "rules" });

  const question = (body.question || "").slice(0, 600);
  const cacheKey = question ? null : `${user.userId}:${body.role}:${body.product}:${body.period}`;
  const db = createAdminClient();
  if (cacheKey) {
    const { data } = await db.from("crm_ai_insight_cache").select("payload, created_at").eq("cache_key", cacheKey).maybeSingle();
    if (data && Date.now() - new Date(data.created_at).getTime() < TTL_MS) return Response.json({ ...(data.payload as object), source: "claude", cached: true });
  }

  const system = `You are the sales analyst inside Altus Corp's CRM (Mumbai; products: PSO free masterclass → BSS paid coaching, Altus OS software, Ambassadors referral programme, PS, Keynote, Retainer).
Use ONLY the numbers and leads provided. Never invent figures or names. Be direct, practical, short. Indian business context.
Pipeline priority: Closing → Negotiation → Follow-up → Approach. Targets per week: sales 3 demos, 15 references, 3 ambassadors appointed, 60 calls/day; ambassadors 3 demos, 10 leads.`;
  const user_msg = question
    ? `Viewer role: ${body.role}. Product: ${body.product}. Period: ${body.period}.\nFACTS:\n${JSON.stringify(body.facts).slice(0, 12000)}\nTOP LEADS:\n${JSON.stringify(body.leads).slice(0, 12000)}\n\nQuestion: ${question}\nAnswer in under 180 words. Name specific leads/people from the data where useful.`
    : `Viewer role: ${body.role}. Product: ${body.product}. Period: ${body.period}.\nFACTS:\n${JSON.stringify(body.facts).slice(0, 12000)}\nTOP LEADS:\n${JSON.stringify(body.leads).slice(0, 12000)}\n\nReturn JSON only: {"brief": "<= 70 words, what to do today", "insights": [{"cat": "Money now|Risk|People|Opportunity|Process|Forecast", "sev": "high|med|low", "title": "<= 12 words", "body": "<= 35 words, specific"}] } with 6-10 insights, most urgent first.`;

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1400, system, messages: [{ role: "user", content: user_msg }] }),
    });
    if (!r.ok) return Response.json({ source: "rules", error: `AI ${r.status}` });
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    const text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
    if (question) return Response.json({ source: "claude", answer: text });
    const m = text.match(/\{[\s\S]*\}/);
    const payload = m ? JSON.parse(m[0]) : { brief: text, insights: [] };
    if (cacheKey) await db.from("crm_ai_insight_cache").upsert({ cache_key: cacheKey, payload, created_at: new Date().toISOString() });
    return Response.json({ ...payload, source: "claude" });
  } catch {
    return Response.json({ source: "rules", error: "AI unavailable" });
  }
}
````

### C.8 `app/crm/layout.tsx`

````tsx
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./crm.css";

// Altus CRM v2 lives under /crm. The classic CRM under /dashboard is untouched, so both run side by side.
export const metadata: Metadata = { title: "Altus CRM", manifest: "/crm.webmanifest", appleWebApp: { capable: true, title: "Altus CRM", statusBarStyle: "default" } };
export const viewport: Viewport = { themeColor: "#C8102E", width: "device-width", initialScale: 1, maximumScale: 1 };

export const instant = false;

export default function CrmLayout({ children }: { children: ReactNode }) {
  return children;
}
````

### C.9 `app/crm/page.tsx`

````tsx
import { redirect } from "next/navigation";

export default function CrmHome() {
  redirect("/crm/dashboards");
}
````

### C.10 `app/crm/[...slug]/page.tsx`

````tsx
import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { CrmApp } from "@/components/crm2/CrmApp";

export const instant = false;

// One server load per visit; after that every page/dashboard switch is instant on the client.
export default async function CrmPage({ params }: { params: Promise<{ slug: string[] }> }) {
  await connection();
  const user = await requireUser();
  const { slug } = await params;
  const workspace = await loadWorkspace(user);
  return <CrmApp initial={workspace} initialRoute={{ module: slug[0] ?? "dashboards", page: slug[1] ?? "" }} />;
}
````

### C.11 `app/crm/[...slug]/loading.tsx`

````tsx
export default function Loading() {
  return <div style={{ height: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "Arial, sans-serif", color: "#6B7280", background: "#F6F6F7" }}><span style={{ color: "#C8102E", fontWeight: 700, marginRight: 8 }}>ALTUS CRM</span> loading your workspace…</div>;
}
````

### C.12 `app/crm/crm.css`

````css
/* Altus CRM v2 — scoped styles (no effect outside .crm2) */
.crm2{--red:#C8102E; --red-d:#A00D25; --red-50:#FDECEF; --red-100:#F9D3DA;
  --ink:#141414; --ink-2:#3B3B3B; --muted:#6B7280; --faint:#9CA3AF;
  --line:#E7E7EA; --line-2:#F0F0F2; --bg:#F6F6F7; --card:#FFFFFF; --hover:#FAFAFB;
  --r:10px; --r-s:7px; --sh:0 1px 2px rgba(16,16,20,.05),0 1px 1px rgba(16,16,20,.03);
  --sh-l:0 18px 48px rgba(16,16,20,.18),0 2px 8px rgba(16,16,20,.08);
  --side:212px; --font: Arial, Helvetica, sans-serif;}
.crm2,.crm2 *{box-sizing:border-box}
.crm2{font-family:var(--font);font-size:13px;color:var(--ink);background:var(--bg);height:100dvh;overflow:hidden;-webkit-font-smoothing:antialiased}
.crm2 button{font:inherit;color:inherit;cursor:pointer;background:none;border:0;padding:0}
.crm2 input,.crm2 select,.crm2 textarea{font:inherit;color:inherit}
.crm2 .ic{width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex:none}
.crm2 .ic.s{width:13px;height:13px}
.crm2 .ic.l{width:18px;height:18px}
.crm2 .app{display:flex;flex-direction:column;height:100vh}
.crm2 .modbar-wrap{position:relative;z-index:40}
.crm2 .modbar{display:flex;align-items:center;gap:2px;padding:0 14px;height:0;overflow:hidden;background:#fff;border-bottom:1px solid transparent;transition:height .25s ease,border-color .25s}
.crm2 .modbar.open{height:44px;border-bottom-color:var(--line)}
.crm2 .modbar .logo{display:flex;align-items:center;gap:6px;font-weight:700;color:var(--red);margin-right:10px;font-size:14px;letter-spacing:.3px}
.crm2 .mod{display:flex;align-items:center;gap:6px;padding:7px 11px;border-radius:8px;color:var(--ink-2);white-space:nowrap;font-size:12.5px}
.crm2 .mod:hover{background:var(--line-2)}
.crm2 .mod.on{background:var(--red-50);color:var(--red);font-weight:700}
.crm2 .mod .soon{font-size:9px;background:var(--line-2);color:var(--muted);padding:1px 5px;border-radius:6px;font-weight:700;letter-spacing:.3px}
.crm2 .modtab{position:absolute;left:50%;transform:translateX(-50%);top:0;width:44px;height:14px;border:1px solid var(--line);border-top:0;border-radius:0 0 8px 8px;background:#fff;display:flex;align-items:center;justify-content:center;color:var(--muted);z-index:41}
.crm2 .modbar.open + .modtab{top:44px}
.crm2 .modtimer{position:absolute;left:0;bottom:-1px;height:2px;background:var(--red);transition:width linear}
.crm2 .body{flex:1;display:flex;min-height:0}
.crm2 .side{width:var(--side);flex:none;background:#fff;border-right:1px solid var(--line);display:flex;flex-direction:column;transition:width .2s}
.crm2 .side.mini{width:56px}
.crm2 .side-h{display:flex;align-items:center;gap:8px;padding:14px 14px 10px}
.crm2 .side-h .mark{width:30px;height:30px;border-radius:9px;background:var(--red);color:#fff;display:flex;align-items:center;justify-content:center;flex:none}
.crm2 .side-h b{color:var(--red);font-size:15px;letter-spacing:.5px;white-space:nowrap}
.crm2 .side.mini .side-h b,.crm2 .side.mini .nl,.crm2 .side.mini .cnt,.crm2 .side.mini .grp-h .chev,.crm2 .side.mini .sub{display:none}
.crm2 .nav{flex:1;overflow:auto;padding:4px 8px 10px}
.crm2 .nav::-webkit-scrollbar{width:4px}
.crm2 .nav::-webkit-scrollbar-thumb{background:#ddd;border-radius:4px}
.crm2 .ni{display:flex;align-items:center;gap:9px;width:100%;padding:7px 9px;border-radius:8px;color:var(--ink-2);text-align:left;margin:1px 0;font-size:12.8px}
.crm2 .ni:hover{background:var(--line-2)}
.crm2 .ni.on{background:var(--red-50);color:var(--red);font-weight:700}
.crm2 .ni .cnt{margin-left:auto;font-size:10.5px;background:var(--line-2);color:var(--muted);padding:1px 7px;border-radius:9px;font-weight:700}
.crm2 .ni.on .cnt{background:var(--red-100);color:var(--red)}
.crm2 .grp-h .chev{margin-left:auto;transition:transform .15s}
.crm2 .grp.closed .chev{transform:rotate(-90deg)}
.crm2 .sub{padding-left:14px;border-left:1px solid var(--line);margin-left:16px}
.crm2 .sub .ni{padding:5.5px 9px;font-size:12.3px}
.crm2 .grp.closed .sub{display:none}
.crm2 .side-f{border-top:1px solid var(--line);padding:8px}
.crm2 .main{flex:1;min-width:0;display:flex;flex-direction:column;padding:0 14px 10px;gap:8px}
.crm2 .tbar{display:flex;align-items:center;gap:10px;height:52px;flex:none}
.crm2 .crumb{display:flex;align-items:center;gap:6px;font-size:17px;font-weight:700;white-space:nowrap}
.crm2 .crumb .m{color:var(--red)}
.crm2 .crumb .sep{color:var(--red);font-size:12px}
.crm2 .tbar .sp{flex:1}
.crm2 .gsearch{position:relative;display:flex;align-items:center;gap:6px;height:34px;border:1px solid var(--line);background:#fff;border-radius:9px;padding:0 10px;width:280px;color:var(--muted)}
.crm2 .gsearch input{border:0;outline:0;flex:1;background:none;min-width:0}
.crm2 .gsearch kbd{font-size:10px;border:1px solid var(--line);border-radius:4px;padding:0 4px;color:var(--faint)}
.crm2 .ib{width:34px;height:34px;border-radius:9px;display:flex;align-items:center;justify-content:center;border:1px solid var(--line);background:#fff;color:var(--ink-2);position:relative;flex:none}
.crm2 .ib:hover{background:var(--line-2)}
.crm2 .ib.red{background:var(--red);border-color:var(--red);color:#fff}
.crm2 .ib .dot{position:absolute;top:-5px;right:-5px;background:var(--red);color:#fff;font-size:9.5px;font-weight:700;border-radius:9px;padding:1px 5px;border:2px solid #fff}
.crm2 .btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:#fff;font-weight:700;font-size:12.3px;white-space:nowrap}
.crm2 .btn:hover{background:var(--line-2)}
.crm2 .btn.red{background:var(--red);border-color:var(--red);color:#fff}
.crm2 .btn.red:hover{background:var(--red-d)}
.crm2 .btn.ghost{border-color:transparent;background:none}
.crm2 .btn.sm{height:27px;padding:0 9px;font-size:11.8px}
.crm2 .btn.dark{background:var(--ink);color:#fff;border-color:var(--ink)}
.crm2 .avatar{width:34px;height:34px;border-radius:50%;background:var(--ink);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;flex:none}
.crm2 .av{width:26px;height:26px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;flex:none;background:#E9E9EC;color:#3B3B3B}
.crm2 .rolesw{display:flex;align-items:center;border:1px solid var(--line);border-radius:9px;background:#fff;height:34px;padding:0 4px 0 10px;gap:6px;color:var(--muted);font-size:11.5px}
.crm2 .rolesw select{border:0;background:none;font-weight:700;color:var(--ink);outline:0}
.crm2 .bar{display:flex;align-items:center;gap:6px;flex:none;min-width:0}
.crm2 .bar.boxed{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:6px 8px}
.crm2 .carousel{flex:1;display:flex;gap:6px;overflow-x:auto;scroll-behavior:smooth;scrollbar-width:none;min-width:0}
.crm2 .carousel::-webkit-scrollbar{display:none}
.crm2 .carr{width:24px;height:24px;border-radius:6px;display:flex;align-items:center;justify-content:center;color:var(--muted);flex:none}
.crm2 .carr:hover{background:var(--line-2)}
.crm2 .fchip{display:inline-flex;align-items:center;gap:5px;height:29px;padding:0 10px;border-radius:8px;border:1px solid var(--line);background:#fff;white-space:nowrap;font-size:12px;font-weight:700;color:var(--ink-2);flex:none}
.crm2 .fchip:hover{border-color:#cfcfd4}
.crm2 .fchip.on{border-color:var(--red);color:var(--red);background:var(--red-50)}
.crm2 .fchip .x{margin-left:2px;opacity:.6}
.crm2 .lsearch{display:flex;align-items:center;gap:6px;height:29px;border:1px solid var(--line);border-radius:8px;padding:0 9px;background:#fff;color:var(--muted);width:200px;flex:none}
.crm2 .lsearch input{border:0;outline:0;flex:1;min-width:0;background:none;font-size:12px}
.crm2 .clearall{color:var(--red);font-weight:700;font-size:11.5px;white-space:nowrap;padding:0 4px;flex:none}
.crm2 .secbtns{display:flex;gap:2px;flex:none}
.crm2 .sb{width:24px;height:24px;border-radius:6px;display:flex;align-items:center;justify-content:center;color:var(--faint)}
.crm2 .sb:hover{background:var(--line-2);color:var(--ink)}
.crm2 .kchip{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 11px 0 9px;border-radius:999px;border:1px solid;white-space:nowrap;flex:none;font-size:12px}
.crm2 .kchip b{font-size:14px}
.crm2 .kchip .d{width:7px;height:7px;border-radius:50%}
.crm2 .kchip.on{box-shadow:0 0 0 2px #fff,0 0 0 3.5px currentColor}
.crm2 .strip{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;flex:1;min-width:0}
.crm2 .strip::-webkit-scrollbar{display:none}
.crm2 .stab{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:8px;white-space:nowrap;font-size:12.2px;color:var(--ink-2);flex:none;border:1px solid transparent}
.crm2 .stab:hover{background:var(--line-2)}
.crm2 .stab.on{background:#fff;border-color:var(--red);color:var(--red);font-weight:700;box-shadow:var(--sh)}
.crm2 .stab .sw{width:8px;height:8px;border-radius:3px}
.crm2 .ptab{height:30px;padding:0 12px;border-radius:8px;font-weight:700;font-size:12px;border:1px solid var(--line);background:#fff;white-space:nowrap;flex:none;color:var(--ink-2)}
.crm2 .ptab.on{background:var(--red);border-color:var(--red);color:#fff}
.crm2 .lbl{font-size:10px;font-weight:700;letter-spacing:.8px;color:var(--faint);text-transform:uppercase;white-space:nowrap;flex:none}
.crm2 .card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--sh);display:flex;flex-direction:column;min-height:0}
.crm2 .card.grow{flex:1}
.crm2 .card-h{display:flex;align-items:center;gap:8px;padding:9px 10px 9px 12px;border-bottom:1px solid var(--line-2);flex:none}
.crm2 .card-h h3{margin:0;font-size:14px;display:flex;align-items:center;gap:8px;white-space:nowrap}
.crm2 .card-h .hi{width:28px;height:28px;border-radius:8px;display:flex;align-items:center;justify-content:center}
.crm2 .card-h .sub{color:var(--muted);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.crm2 .card-b{flex:1;min-height:0;overflow:auto}
.crm2 .card.min .card-b,.crm2 .card.min .tbl-tools,.crm2 .card.min .tbl-foot,.crm2 .card.min .bulk{display:none}
.crm2 .card.min{flex:none!important}
.crm2 .maxed{position:fixed!important;inset:10px!important;z-index:60!important;height:auto!important;max-height:none!important}
.crm2 .maxed-bg{position:fixed;inset:0;background:rgba(20,20,24,.25);z-index:59}
.crm2 .tbl-tools{display:flex;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid var(--line-2);flex:none;flex-wrap:nowrap;min-width:0}
.crm2 .tbl-tools .sp{flex:1}
.crm2 .selall{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:var(--ink-2);white-space:nowrap}
.crm2 .cb{width:15px;height:15px;accent-color:var(--red);cursor:pointer}
.crm2 .pg{display:flex;align-items:center;gap:4px;font-size:11.8px;color:var(--muted);white-space:nowrap}
.crm2 .pg select,.crm2 .pg input{height:27px;border:1px solid var(--line);border-radius:6px;padding:0 4px;background:#fff;font-weight:700;color:var(--ink)}
.crm2 .pg input{width:38px;text-align:center}
.crm2 .vtog{display:flex;border:1px solid var(--line);border-radius:8px;overflow:hidden;flex:none}
.crm2 .vtog button{height:27px;padding:0 8px;display:flex;align-items:center;gap:4px;font-size:11.5px;color:var(--muted);border-right:1px solid var(--line)}
.crm2 .vtog button:last-child{border-right:0}
.crm2 .vtog button.on{background:var(--ink);color:#fff}
.crm2 .bulk{display:flex;align-items:center;gap:6px;padding:6px 10px;background:var(--red-50);border-bottom:1px solid var(--red-100);flex:none;overflow-x:auto}
.crm2 .bulk .n{background:var(--red);color:#fff;font-weight:700;border-radius:7px;padding:3px 8px;font-size:12px;white-space:nowrap}
.crm2 .tw{flex:1;overflow:auto;min-height:0;position:relative}
.crm2 table.t{border-collapse:separate;border-spacing:0;width:max-content;min-width:100%;font-size:12.4px}
.crm2 .t th{position:sticky;top:0;z-index:3;background:#FBFBFC;text-align:left;font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.3px;padding:0 10px;height:34px;border-bottom:1px solid var(--line);white-space:nowrap;user-select:none}
.crm2 .t th .h{display:flex;align-items:center;gap:4px;cursor:pointer}
.crm2 .t th .srt{opacity:.35}
.crm2 .t th.sorted{color:var(--red)}
.crm2 .t th.sorted .srt{opacity:1}
.crm2 .t th.drag-over{box-shadow:inset 2px 0 0 var(--red)}
.crm2 .t td{padding:0 10px;height:36px;border-bottom:1px solid var(--line-2);white-space:nowrap;max-width:280px;overflow:hidden;text-overflow:ellipsis;background:#fff}
.crm2 .t tr:hover td{background:var(--hover)}
.crm2 .t tr.sel td{background:#FFF6F7}
.crm2 .t .frz{position:sticky;z-index:2}
.crm2 .t th.frz{z-index:4}
.crm2 .t .frz.last{box-shadow:inset -1px 0 0 var(--line)}
.crm2 .t td.c0{width:34px;padding:0 0 0 12px}
.crm2 .t th.c0{width:34px;padding:0 0 0 12px}
.crm2 .t tr.lb td.c0{box-shadow:inset 3px 0 0 var(--lbc)}
.crm2 .t tr.grp td{background:#F7F7F9;font-weight:700;height:32px;color:var(--ink-2);cursor:pointer}
.crm2 .t tr.grp td .gc{color:var(--muted);font-weight:400;margin-left:6px}
.crm2 .t td.num,.crm2 .t th.num{text-align:right}
.crm2 .t th.num .h{justify-content:flex-end}
.crm2 .t td.edit{cursor:text}
.crm2 .lname{font-weight:700;color:var(--ink);cursor:pointer}
.crm2 .lname:hover{color:var(--red);text-decoration:underline}
.crm2 .newtag{font-size:9px;font-weight:700;color:var(--red);background:var(--red-50);border-radius:5px;padding:1px 5px;margin-left:5px}
.crm2 .cact{display:inline-flex;gap:6px;color:var(--faint)}
.crm2 .cact .ic{width:14px;height:14px}
.crm2 .cact span:hover{color:var(--red)}
.crm2 .pill{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;font-size:11.3px;font-weight:700;border:1px solid}
.crm2 .pill .d{width:6px;height:6px;border-radius:50%}
.crm2 .tbl-foot{display:flex;align-items:center;gap:8px;padding:7px 12px;border-top:1px solid var(--line-2);font-size:11.8px;color:var(--muted);flex:none}
.crm2 .pgn{display:flex;gap:3px;margin-left:auto}
.crm2 .pgn button{min-width:27px;height:27px;border-radius:6px;font-weight:700;color:var(--ink-2);font-size:11.5px;padding:0 6px}
.crm2 .pgn button:hover{background:var(--line-2)}
.crm2 .pgn button.on{background:var(--red);color:#fff}
.crm2 .empty{padding:50px;text-align:center;color:var(--muted)}
.crm2 .bar-in{height:6px;border-radius:4px;background:var(--line-2);overflow:hidden;min-width:60px}
.crm2 .bar-in i{display:block;height:100%;border-radius:4px}
.crm2 .gap-pos{color:#1D6146;font-weight:700}
.crm2 .gap-neg{color:#8E2A40;font-weight:700}
.crm2 .pop{position:fixed;z-index:80;background:#fff;border:1px solid var(--line);border-radius:10px;box-shadow:var(--sh-l);padding:6px;min-width:190px;max-height:70vh;overflow:auto}
.crm2 .pop .ph{font-size:10px;font-weight:700;color:var(--faint);letter-spacing:.8px;padding:6px 8px 4px;text-transform:uppercase}
.crm2 .pop .pi{display:flex;align-items:center;gap:8px;width:100%;padding:7px 9px;border-radius:7px;text-align:left;font-size:12.5px}
.crm2 .pop .pi:hover{background:var(--line-2)}
.crm2 .pop .pi.on{color:var(--red);font-weight:700}
.crm2 .pop .pi .r{margin-left:auto;color:var(--faint);font-size:11px}
.crm2 .pop hr{border:0;border-top:1px solid var(--line-2);margin:4px 0}
.crm2 .pop input[type=text],.crm2 .pop select,.crm2 .pop input[type=date]{width:100%;height:30px;border:1px solid var(--line);border-radius:7px;padding:0 8px;margin:3px 0}
.crm2 .ov{position:fixed;inset:0;background:rgba(20,20,24,.38);z-index:90;display:flex;align-items:center;justify-content:center}
.crm2 .win{background:#fff;border-radius:14px;box-shadow:var(--sh-l);width:min(1180px,94vw);height:min(820px,90vh);display:flex;flex-direction:column;overflow:hidden}
.crm2 .win.full{width:100vw;height:100vh;border-radius:0}
.crm2 .win.sm{width:min(560px,94vw);height:auto;max-height:90vh}
.crm2 .win-h{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--line);flex:none}
.crm2 .win-h h2{margin:0;font-size:17px}
.crm2 .win-b{flex:1;overflow:auto;min-height:0}
.crm2 .tabs{display:flex;gap:2px;padding:0 12px;border-bottom:1px solid var(--line);flex:none;overflow-x:auto}
.crm2 .tab{padding:10px 12px;font-weight:700;font-size:12.3px;color:var(--muted);border-bottom:2px solid transparent;white-space:nowrap}
.crm2 .tab.on{color:var(--red);border-bottom-color:var(--red)}
.crm2 .fgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;padding:14px}
.crm2 .fld{border:1px solid var(--line);border-radius:9px;padding:8px 10px}
.crm2 .fld label{display:block;font-size:10px;font-weight:700;color:var(--faint);letter-spacing:.6px;text-transform:uppercase;margin-bottom:3px}
.crm2 .fld input,.crm2 .fld select{width:100%;border:0;outline:0;font-weight:700;background:none;padding:0}
.crm2 .fld.miss{border-color:#F1E3A6;background:#FCF5D9}
.crm2 .fld.miss label{color:#6E5604}
.crm2 .tl{padding:14px 18px}
.crm2 .tli{display:flex;gap:10px;padding:8px 0;border-bottom:1px dashed var(--line)}
.crm2 .tli .tdot{width:9px;height:9px;border-radius:50%;margin-top:4px;flex:none}
.crm2 .toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:var(--ink);color:#fff;padding:10px 16px;border-radius:10px;z-index:120;font-weight:700;box-shadow:var(--sh-l);max-width:80vw}
.crm2 .drawer{position:fixed;top:0;right:0;bottom:0;width:380px;background:#fff;z-index:95;box-shadow:var(--sh-l);display:flex;flex-direction:column}
.crm2 .dgrid{display:grid;gap:10px;padding:10px;grid-template-columns:repeat(12,1fr);align-content:start}
.crm2 .tile{border:1px solid;border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:2px;cursor:pointer;min-width:0}
.crm2 .tile .tl1{font-size:10px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;display:flex;align-items:center;gap:5px}
.crm2 .tile .tv{font-size:24px;font-weight:700;line-height:1.15}
.crm2 .tile .ts{font-size:11px;opacity:.85}
.crm2 .panel{border:1px solid var(--line);border-radius:10px;background:#fff;display:flex;flex-direction:column;min-height:0;min-width:0}
.crm2 .panel-h{display:flex;align-items:center;gap:6px;padding:8px 10px;font-weight:700;font-size:12px;border-bottom:1px solid var(--line-2)}
.crm2 .panel-h .lbl{margin-right:auto}
.crm2 .ins{border:1px solid;border-radius:10px;padding:11px 12px;display:flex;flex-direction:column;gap:6px;background:#fff}
.crm2 .ins .cat{font-size:10px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;display:flex;align-items:center;gap:6px}
.crm2 .ins h4{margin:0;font-size:13.5px;line-height:1.3}
.crm2 .ins p{margin:0;color:var(--ink-2);font-size:12px;line-height:1.45}
.crm2 .ins .act{margin-top:auto;display:flex;gap:6px;align-items:center}
.crm2 .sev{font-size:9.5px;font-weight:700;padding:1px 6px;border-radius:5px;margin-left:auto}
.crm2 .chart-tip{position:fixed;z-index:130;background:var(--ink);color:#fff;font-size:11.5px;padding:6px 9px;border-radius:7px;pointer-events:none;white-space:nowrap}
.crm2 .legend{display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--ink-2);padding:6px 10px}
.crm2 .legend span{display:inline-flex;align-items:center;gap:5px}
.crm2 .legend i{width:9px;height:9px;border-radius:3px;display:inline-block}
.crm2 .heat td{width:30px;height:24px;text-align:center;font-size:10px;border-radius:4px}
.crm2 .kan{display:flex;gap:10px;padding:10px;height:100%;overflow-x:auto;align-items:flex-start}
.crm2 .kcol{width:270px;flex:none;background:#F7F7F9;border-radius:10px;display:flex;flex-direction:column;max-height:100%}
.crm2 .kcol-h{display:flex;align-items:center;gap:6px;padding:9px 10px;font-weight:700;border-top:3px solid;border-radius:10px 10px 0 0}
.crm2 .kcol-b{padding:6px;overflow:auto;display:flex;flex-direction:column;gap:6px;min-height:60px}
.crm2 .kcol-b.over{background:#FFF1F3}
.crm2 .kcard{background:#fff;border:1px solid var(--line);border-radius:9px;padding:9px 10px;cursor:grab;font-size:12px;display:flex;flex-direction:column;gap:5px}
.crm2 .kcard:hover{border-color:#cfcfd4}
.crm2 .cgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px;padding:10px}
.crm2 .cal{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;padding:10px}
.crm2 .cal .cd{border:1px solid var(--line);border-radius:8px;min-height:88px;padding:5px;font-size:11px;background:#fff;overflow:hidden}
.crm2 .cal .cd.today{border-color:var(--red)}
.crm2 .cal .cd .dn{font-weight:700;color:var(--muted)}
.crm2 .cal .ce{display:block;border-radius:5px;padding:1px 5px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;font-size:10.5px}
.crm2 .soonbox{max-width:760px;margin:40px auto;text-align:center}
.crm2 .formsec{padding:14px 16px;border-bottom:1px solid var(--line-2)}
.crm2 .formsec h4{margin:0 0 8px;font-size:13px}
.crm2 .sample{font-size:10px;font-weight:700;color:#6E5604;background:#FCF5D9;border:1px solid #F1E3A6;border-radius:6px;padding:3px 7px;white-space:nowrap}
.crm2 .hide{display:none!important}
.crm2.focus .bar.can-hide{display:none!important}
.crm2 .colrow{display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:6px}
.crm2 .colrow:hover{background:var(--line-2)}
.crm2 .matrix td,.crm2 .matrix th{text-align:center}
.crm2 .tile{padding:7px 11px}
.crm2 .tile .tv{font-size:20px}
.crm2 .tile .ts{font-size:10.5px}
.crm2 .bar.boxed{padding:4px 6px}
.crm2 .kchip{height:28px}
.crm2 .stab,.crm2 .ptab,.crm2 .fchip{height:28px}
.crm2 .tbl-tools{flex-wrap:wrap;row-gap:6px}
.crm2 .card-h{padding:6px 10px 6px 12px}
/* ---- v2 extras ---- */
@keyframes crm2shrink{from{width:100%}to{width:0%}}
.crm2 a{color:inherit;text-decoration:none}
.crm2 .cact a{color:var(--faint)}.crm2 .cact a:hover{color:var(--red)}
.crm2 .lw-grid{display:grid;grid-template-columns:1fr 300px;min-height:100%}
.crm2 .lw-rail{border-left:1px solid var(--line);padding:14px;display:flex;flex-direction:column;gap:10px;background:#FCFCFD}
.crm2 .m-top,.crm2 .mnav,.crm2 .fab{display:none}
.crm2 .modgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.crm2 .modgrid button{display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 4px;border-radius:12px;border:1px solid var(--line);font-size:11.5px;font-weight:700;color:var(--ink-2);position:relative}
.crm2 .modgrid button.on{border-color:var(--red);color:var(--red);background:var(--red-50)}
.crm2 .modgrid .soon{position:absolute;top:4px;right:4px;font-size:8px;background:var(--line-2);border-radius:5px;padding:1px 4px;color:var(--muted)}
.crm2 .seclist button{display:flex;align-items:center;gap:10px;width:100%;padding:11px 14px;border-bottom:1px solid var(--line-2);text-align:left;font-weight:700}
.crm2 .install{display:flex;gap:8px;align-items:center;background:var(--ink);color:#fff;border-radius:12px;padding:10px 12px;font-size:12px}
.crm2 .mtools{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:8px;border-bottom:1px solid var(--line-2);flex:none}
.crm2 .mtools .btn{height:30px;border-radius:999px;flex:none}
.crm2 .mrow{display:flex;gap:10px;padding:10px 12px;border-bottom:1px solid var(--line-2);background:#fff;box-shadow:inset 3px 0 0 var(--lbc,transparent)}
.crm2 .mrow.sel{background:#FFF6F7}
.crm2 .mrow-b{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px}
.crm2 .mt{font-weight:700;font-size:14px}
.crm2 .mm{display:grid;grid-template-columns:1fr 1fr;gap:6px 10px;font-size:11.5px}
.crm2 .mm>span{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}
.crm2 .mm>span>i{font-style:normal;font-size:9.5px;text-transform:uppercase;letter-spacing:.4px;color:var(--faint)}
.crm2 .mgrp{padding:8px 12px;background:#F4F4F6;font-weight:700;font-size:12px;display:flex;align-items:center;gap:8px;position:sticky;top:0;z-index:2}
.crm2 .more{margin:10px auto;display:block}
.crm2 .mbulk{position:fixed;left:8px;right:8px;bottom:70px;background:var(--ink);color:#fff;border-radius:14px;padding:8px;display:flex;gap:6px;overflow-x:auto;z-index:30}
.crm2 .mbulk .btn{background:#2a2a2a;border-color:#3a3a3a;color:#fff;flex:none}
.crm2 .mbulk .n{background:var(--red);border-radius:8px;padding:6px 9px;font-weight:700;white-space:nowrap}
@media print{.crm2 .modbar-wrap,.crm2 .side,.crm2 .bar,.crm2 .tbar,.crm2 .tbl-tools{display:none!important}.crm2{height:auto;overflow:visible}}
/* ---- phones: same app, installable from a link ---- */
@media (max-width:767px){
  .crm2{font-size:13.5px}
  .crm2 .side,.crm2 .modbar-wrap,.crm2 .tbar .gsearch,.crm2 .tbar .crumb{display:none}
  .crm2 .m-top{display:flex;align-items:center;gap:6px;padding:8px 10px;background:#fff;border-bottom:1px solid var(--line)}
  .crm2 .mmod{display:flex;align-items:center;gap:6px;font-weight:700;color:var(--red);font-size:15px}
  .crm2 .main{padding:0 8px 76px;overflow:auto}
  .crm2 .tbar{height:auto;padding:6px 0;flex-wrap:wrap}
  .crm2 .card.grow{flex:none;min-height:0!important}
  .crm2 .mnav{display:flex;position:fixed;left:0;right:0;bottom:0;height:62px;background:#fff;border-top:1px solid var(--line);z-index:40;padding-bottom:env(safe-area-inset-bottom)}
  .crm2 .mnav button{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:10.5px;color:var(--muted);font-weight:700}
  .crm2 .mnav button.on{color:var(--red)}
  .crm2 .fab{display:flex;position:fixed;right:16px;bottom:76px;width:52px;height:52px;border-radius:16px;background:var(--red);color:#fff;align-items:center;justify-content:center;box-shadow:0 8px 20px rgba(200,16,46,.35);z-index:41}
  .crm2 .dgrid{grid-template-columns:repeat(2,1fr)!important;gap:6px}.crm2 .dgrid>.tile{grid-column:auto!important}
  .crm2 .dsplit{display:flex!important;flex-direction:column}
  .crm2 .lw-grid{display:flex;flex-direction:column-reverse}
  .crm2 .win{width:100%!important;height:100%!important;border-radius:0}
  .crm2 .win.sm{height:auto!important;max-height:88%;border-radius:18px 18px 0 0}
  .crm2 .ov{align-items:flex-end}
  .crm2 .win-h{flex-wrap:wrap}
  .crm2 .fgrid{grid-template-columns:1fr 1fr}
  .crm2 .lsearch{width:140px}
}
.crm2 .fgrid{align-content:start}
````

### C.13 `public/crm.webmanifest`

````json
{
  "name": "Altus CRM",
  "short_name": "Altus CRM",
  "start_url": "/crm/dashboards",
  "scope": "/crm/",
  "display": "standalone",
  "background_color": "#FFFFFF",
  "theme_color": "#C8102E",
  "icons": [
    { "src": "/favicon/android-chrome-192x192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/favicon/android-chrome-512x512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
````

### C.14 `components/crm2/ui.tsx`

````tsx
"use client";
// Altus CRM v2 — primitives: icons, pills, tiles, popover, window, toast.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TONES, type Tone } from "@/app/lib/crm2/config";

const P: Record<string, string> = {
  dash: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15 8a5 5 0 0 1 0 8"/><path d="M18 5a9 9 0 0 1 0 14"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/>', users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', cap: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  receipt: '<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 8h6M9 12h6"/>', gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>', gauge: '<path d="M4 18a9 9 0 1 1 16 0"/><path d="M12 13l4-4"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>', sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', plus: '<path d="M12 5v14M5 12h14"/>', upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>', max: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>', min: '<path d="M5 12h14"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>', chevd: '<path d="M6 9l6 6 6-6"/>', chevr: '<path d="M9 6l6 6-6 6"/>', chevl: '<path d="M15 6l-6 6 6 6"/>', chevu: '<path d="M6 15l6-6 6 6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>', phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  wa: '<path d="M3 21l1.6-4.7A8.5 8.5 0 1 1 7.8 19.6z"/><path d="M9 9c0 3 2.5 6 6 6l1-1.5-2-1-1 1c-1-.4-2-1.4-2.5-2.5l1-1-1-2z"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>', file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  xls: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/><path d="M9 12l4 5M13 12l-4 5"/>', group: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  cols: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>', pin: '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v8"/>', table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
  kanban: '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="10" rx="1"/><rect x="17" y="4" width="4" height="13" rx="1"/>', cards: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', sort: '<path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>', archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/>', ban: '<circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>', fire: '<path d="M12 21c-4 0-7-3-7-7 0-4 4-6 4-10 3 2 4 4 4 6 1-1 2-2 2-4 3 2 4 5 4 8 0 4-3 7-7 7z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H4a3 3 0 0 0 4 4M16 6h4a3 3 0 0 1-4 4M12 13v4M8 21h8M9 17h6"/>', flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>', funnel: '<path d="M3 4h18l-7 9v6l-4 2v-8z"/>', copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4"/>',
  transpose: '<path d="M4 8h12l-3-3M20 16H8l3 3"/>', dup: '<rect x="4" y="4" width="11" height="11" rx="2"/><rect x="9" y="9" width="11" height="11" rx="2"/>', check: '<path d="M5 12l5 5 9-10"/>', menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>', note: '<path d="M5 3h10l4 4v14H5z"/><path d="M9 12h6M9 16h6"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 0 0 4-4c0-4.5-4-8-9-8z"/>', db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  dot3: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>', ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  focus: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', send: '<path d="M4 12l16-8-6 16-3-7z"/>', home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>', refresh: '<path d="M20 11a8 8 0 0 0-14-4.5L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4.5L20 15M20 20v-5h-5"/>',
};
export function Icon({ n, s, className = "" }: { n: string; s?: "s" | "l"; className?: string }) {
  return <svg className={`ic ${s ?? ""} ${className}`} viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: P[n] ?? P.dot3 }} />;
}
export const toneStyle = (t: Tone): CSSProperties => ({ background: TONES[t].bg, borderColor: TONES[t].bd, color: TONES[t].ink });
export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className="pill" style={toneStyle(tone)}><span className="d" style={{ background: TONES[tone].mk }} />{children}</span>;
}
const AVC = ["lav", "sky", "peach", "mint", "rose", "butter", "aqua", "sage"] as Tone[];
export function Avatar({ name }: { name: string }) {
  let h = 0; for (const ch of name) h = (h * 7 + ch.charCodeAt(0)) % 997; const t = TONES[AVC[h % AVC.length]];
  return <span className="av" style={{ background: t.bg, color: t.ink }}>{name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase()}</span>;
}
export type TileDef = { label: string; value: ReactNode; sub?: ReactNode; tone: Tone; icon?: string; onClick?: () => void };
export function Tiles({ items }: { items: TileDef[] }) {
  const span = Math.max(2, Math.floor(12 / Math.max(1, items.length)));
  return <div className="dgrid" style={{ padding: 0, flex: "none" }}>{items.map((t, i) => (
    <div key={i} className="tile" style={{ gridColumn: `span ${span}`, ...toneStyle(t.tone), cursor: t.onClick ? "pointer" : "default" }} onClick={t.onClick}>
      <span className="tl1">{t.icon && <Icon n={t.icon} s="s" />}{t.label}</span><span className="tv">{t.value}</span>{t.sub != null && <span className="ts">{t.sub}</span>}
    </div>))}</div>;
}

/* ---------- portal root inside .crm2 so scoped styles apply ---------- */
export const PortalCtx = createContext<HTMLElement | null>(null);
export function Portal({ children }: { children: ReactNode }) { const root = useContext(PortalCtx); return root ? createPortal(children, root) : null; }

/* ---------- popover anchored to an element ---------- */
export function Popover({ anchor, onClose, children, width, right }: { anchor: HTMLElement | null; onClose: () => void; children: ReactNode; width?: number; right?: boolean }) {
  const ref = useRef<HTMLDivElement>(null); const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return; const r = anchor.getBoundingClientRect(); const d = ref.current;
    let left = right ? r.right - d.offsetWidth : r.left; left = Math.max(8, Math.min(left, innerWidth - d.offsetWidth - 8));
    let top = r.bottom + 6; if (top + d.offsetHeight > innerHeight - 8) top = Math.max(8, r.top - d.offsetHeight - 6); setPos({ left, top });
  }, [anchor, right]);
  useEffect(() => { const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); }; const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); document.addEventListener("mousedown", h); document.addEventListener("keydown", k); return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); }; }, [anchor, onClose]);
  if (!anchor) return null;
  return <Portal><div ref={ref} className="pop" style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width }}>{children}</div></Portal>;
}
export function usePop() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null); const [key, setKey] = useState<string>("");
  const open = useCallback((el: HTMLElement, k = "") => { setAnchor((a) => (a === el && key === k ? null : el)); setKey(k); }, [key]);
  const close = useCallback(() => setAnchor(null), []);
  return { anchor, key, open, close };
}

/* ---------- window (detail views open as windows, not side panels) ---------- */
export function Win({ title, onClose, children, small, extra }: { title: ReactNode; onClose: () => void; children: ReactNode; small?: boolean; extra?: ReactNode }) {
  const [full, setFull] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [onClose]);
  return <Portal><div className="ov" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className={`win ${small ? "sm" : ""} ${full ? "full" : ""}`}>
    <div className="win-h"><h2>{title}</h2><span style={{ flex: 1 }} />{extra}<button className="ib" onClick={() => setFull((f) => !f)} title="Maximise"><Icon n="max" /></button><button className="ib" onClick={onClose} title="Close"><Icon n="x" /></button></div>
    {children}</div></div></Portal>;
}

/* ---------- toast ---------- */
const ToastCtx = createContext<(m: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null); const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((m: string) => { setMsg(m); if (t.current) clearTimeout(t.current); t.current = setTimeout(() => setMsg(null), 2800); }, []);
  return <ToastCtx.Provider value={show}>{children}{msg && <Portal><div className="toast">{msg}</div></Portal>}</ToastCtx.Provider>;
}

export const fmt = (n: number | null | undefined) => (n == null ? "—" : Number(n).toLocaleString("en-IN"));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fdate = (d: string | number | Date | null | undefined) => { if (!d) return "—"; const x = new Date(d); return `${String(x.getDate()).padStart(2, "0")}-${MON[x.getMonth()]}-${x.getFullYear()}`; };
export const fdt = (d: string | null | undefined) => { if (!d) return "—"; const x = new Date(d); return `${fdate(x)} ${String(x.getHours()).padStart(2, "0")}:${String(x.getMinutes()).padStart(2, "0")}`; };
export const ago = (d: string | null | undefined) => { if (!d) return "Never"; const n = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000); return n <= 0 ? "Today" : n === 1 ? "1 d ago" : `${n} d ago`; };
export const money = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
````

### C.15 `components/crm2/charts.tsx`

````tsx
"use client";
// Thin-mark SVG charts with hover tooltips (native <title>) and legends — no chart library needed.
import { TONES, type Tone } from "@/app/lib/crm2/config";
import { fmt } from "./ui";

export type Series = { n: string; tone: Tone };
const c = (t: Tone) => TONES[t].mk;
export function Legend({ series }: { series: Series[] }) {
  return <div className="legend">{series.map((s) => <span key={s.n}><i style={{ background: c(s.tone) }} />{s.n}</span>)}</div>;
}
export function Bars({ data, series, h = 190, stacked = true }: { data: { label: string; short?: string; v: number[] }[]; series: Series[]; h?: number; stacked?: boolean }) {
  const W = 560, pl = 30, pb = 22, pt = 8;
  const max = Math.max(1, ...data.map((d) => (stacked ? d.v.reduce((a, b) => a + b, 0) : Math.max(...d.v))));
  const bw = (W - pl) / Math.max(1, data.length); const sc = (v: number) => ((h - pb - pt) * v) / max;
  return <svg viewBox={`0 0 ${W} ${h}`} width="100%" style={{ maxHeight: h + 40 }}>
    {[0, 0.5, 1].map((f) => { const y = h - pb - (h - pb - pt) * f; return <g key={f}><line x1={pl} x2={W} y1={y} y2={y} stroke="#EEE" /><text x={pl - 5} y={y + 3} fontSize={9} textAnchor="end" fill="#9CA3AF">{Math.round(max * f)}</text></g>; })}
    {data.map((d, i) => { const x = pl + i * bw + bw * 0.18, w = Math.max(3, bw * 0.64); let y = h - pb;
      return <g key={i}>{stacked ? d.v.map((v, k) => { const hh = sc(v); if (hh <= 0) return null; y -= hh; return <rect key={k} x={x} y={y + (k ? 1 : 0)} width={w} height={Math.max(0, hh - (k ? 1 : 0))} rx={k === d.v.length - 1 ? 3 : 0} fill={c(series[k].tone)}><title>{`${d.label} · ${series[k].n}: ${fmt(v)}`}</title></rect>; })
        : d.v.map((v, k) => { const sw = w / d.v.length, hh = sc(v); return <rect key={k} x={x + k * sw} y={h - pb - hh} width={sw - 1.5} height={hh} rx={2} fill={c(series[k].tone)}><title>{`${d.label} · ${series[k].n}: ${fmt(v)}`}</title></rect>; })}
        {(data.length <= 16 || i % Math.ceil(data.length / 12) === 0) && <text x={x + w / 2} y={h - 7} fontSize={9} textAnchor="middle" fill="#6B7280">{d.short ?? d.label}</text>}</g>; })}
  </svg>;
}
export function HStack({ rows, series, lw = 120 }: { rows: { label: string; v: number[] }[]; series: Series[]; lw?: number }) {
  const max = Math.max(1, ...rows.map((r) => r.v.reduce((a, b) => a + b, 0)));
  return <div style={{ display: "flex", flexDirection: "column", gap: 7, padding: "4px 2px" }}>{rows.map((r) => { const tot = r.v.reduce((a, b) => a + b, 0); return (
    <div key={r.label} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5 }}><span style={{ width: lw, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontWeight: 700 }}>{r.label}</span>
      <div style={{ flex: 1, display: "flex", gap: 2, height: 14, background: "#F4F4F6", borderRadius: 4, overflow: "hidden" }}>{r.v.map((v, k) => v ? <i key={k} title={`${series[k].n}: ${v}`} style={{ display: "block", width: `${(100 * v) / max}%`, background: c(series[k].tone) }} /> : null)}</div>
      <b style={{ width: 34, textAlign: "right" }}>{fmt(tot)}</b></div>); })}</div>;
}
export function Donut({ parts, center, sub = "TOTAL" }: { parts: { n: string; v: number; tone: Tone }[]; center?: string; sub?: string }) {
  const R = 52, r = 34, tot = Math.max(1, parts.reduce((a, p) => a + p.v, 0));
  const pt = (rr: number, a: number) => `${60 + rr * Math.cos(a)} ${60 + rr * Math.sin(a)}`;
  const arcs = parts.reduce<{ a: number; out: { n: string; d: string; tone: Tone; v: number }[] }>((acc, p) => { if (!p.v) return acc; const a0 = acc.a, a1 = a0 + (2 * Math.PI * p.v) / tot - 0.02; const L = a1 - a0 > Math.PI ? 1 : 0; return { a: a1 + 0.02, out: [...acc.out, { n: p.n, tone: p.tone, v: p.v, d: `M${pt(R, a0)} A${R} ${R} 0 ${L} 1 ${pt(R, a1)} L${pt(r, a1)} A${r} ${r} 0 ${L} 0 ${pt(r, a0)}Z` }] }; }, { a: -Math.PI / 2, out: [] }).out;
  return <div style={{ display: "flex", alignItems: "center", gap: 12 }}><svg viewBox="0 0 120 120" width={120} height={120}>{arcs.map((a) => <path key={a.n} d={a.d} fill={c(a.tone)}><title>{`${a.n}: ${a.v} (${Math.round((a.v / tot) * 100)}%)`}</title></path>)}
    <text x={60} y={60} textAnchor="middle" fontSize={18} fontWeight={700}>{center ?? fmt(tot)}</text><text x={60} y={74} textAnchor="middle" fontSize={8} fill="#6B7280">{sub}</text></svg>
    <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>{parts.map((p) => <span key={p.n} style={{ display: "flex", alignItems: "center", gap: 6 }}><i style={{ width: 9, height: 9, borderRadius: 3, background: c(p.tone) }} />{p.n}<b style={{ marginLeft: "auto", paddingLeft: 10 }}>{fmt(p.v)}</b></span>)}</div></div>;
}
export function Spark({ v, tone = "lav" }: { v: number[]; tone?: Tone }) {
  const max = Math.max(1, ...v), W = 90, H = 22; const pts = v.map((x, i) => `${(i * W) / Math.max(1, v.length - 1)},${H - 2 - ((H - 4) * x) / max}`).join(" ");
  return <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}><polyline points={pts} fill="none" stroke={c(tone)} strokeWidth={1.6} /></svg>;
}
export function PctBar({ a, t, tone = "rose" }: { a: number; t: number; tone?: Tone }) {
  const p = Math.min(100, Math.round((a / Math.max(1, t)) * 100));
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="bar-in" style={{ width: 60 }}><i style={{ width: `${p}%`, background: c(a >= t ? "sage" : tone) }} /></span>{a}/{t}</span>;
}
export const Gap = ({ g }: { g: number }) => <span className={g >= 0 ? "gap-pos" : "gap-neg"}>{g >= 0 ? `+${g} surplus` : `${g} deficit`}</span>;
````

### C.16 `components/crm2/export.ts`

````ts
"use client";
// Export / share for every table: Excel (exceljs, already a dependency), PDF & Print (browser print), WhatsApp, Email (own SMTP).
export type ExportCol = { label: string; text: (r: never) => string };
type Row = Record<string, unknown>;

function table(cols: { label: string; text: (r: Row) => string }[], rows: Row[]) { return { head: cols.map((c) => c.label), body: rows.map((r) => cols.map((c) => c.text(r))) }; }

export async function toXlsxBase64(title: string, cols: { label: string; text: (r: Row) => string }[], rows: Row[]) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(title.replace(/[\\/?*[\]:]/g, " ").slice(0, 30) || "Export");
  const t = table(cols, rows); ws.addRow(t.head); t.body.forEach((r) => ws.addRow(r.map((v) => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v))));
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } }; ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC8102E" } };
  ws.columns.forEach((c) => { c.width = 18; }); ws.views = [{ state: "frozen", ySplit: 1 }];
  const buf = await wb.xlsx.writeBuffer(); let bin = ""; new Uint8Array(buf as ArrayBuffer).forEach((b) => (bin += String.fromCharCode(b))); return btoa(bin);
}
export async function exportExcel(title: string, cols: { label: string; text: (r: Row) => string }[], rows: Row[]) {
  const b64 = await toXlsxBase64(title, cols, rows); const a = document.createElement("a");
  a.href = "data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64," + b64; a.download = `${title.replace(/\W+/g, "_")}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
}
export function printTable(title: string, cols: { label: string; text: (r: Row) => string }[], rows: Row[]) {
  const t = table(cols, rows.slice(0, 2000)); const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch] as string));
  const w = window.open("", "_blank"); if (!w) return false;
  w.document.write(`<title>${esc(title)}</title><style>body{font:11px Arial;margin:18px}h2{color:#C8102E;margin:0 0 4px}table{border-collapse:collapse;width:100%}th{background:#C8102E;color:#fff;text-align:left;padding:5px}td{padding:4px 5px;border-bottom:1px solid #eee}tr:nth-child(even) td{background:#fafafa}@page{size:landscape;margin:12mm}</style><h2>${esc(title)}</h2><div style="color:#666;margin-bottom:10px">Altus CRM · ${new Date().toLocaleString("en-IN")} · ${rows.length} rows</div><table><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${t.body.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</table>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 200); return true;
}
export function summaryText(title: string, cols: { label: string; text: (r: Row) => string }[], rows: Row[]) {
  const t = table(cols.slice(0, 5), rows.slice(0, 15));
  return `*${title}* — ${rows.length} rows (Altus CRM, ${new Date().toLocaleDateString("en-IN")})\n` + t.body.map((r, i) => `${i + 1}. ${r.join(" | ")}`).join("\n") + (rows.length > 15 ? `\n…and ${rows.length - 15} more` : "");
}
export const waLink = (phone: string, text: string) => `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
````

### C.17 `components/crm2/context.tsx`

````tsx
"use client";
import { createContext, useContext } from "react";
import type { AppRole } from "@/app/lib/roles";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";

export type Route = { module: string; page: string; dash?: string };
export type Ctx = {
  ws: Workspace;
  role: AppRole;
  canEdit: boolean;
  product: string; setProduct: (p: string) => void;
  period: string; setPeriod: (p: string) => void;
  route: Route; go: (r: Partial<Route> & { module: string }) => void;
  openLead: (row: LeadRow, list?: LeadRow[]) => void;
  patchRows: (ids: string[], patch: Partial<LeadRow>) => void;
  refresh: () => Promise<void>;
};
export const CrmCtx = createContext<Ctx | null>(null);
export const useCrm = () => { const c = useContext(CrmCtx); if (!c) throw new Error("CrmCtx missing"); return c; };
````

### C.18 `components/crm2/DataTable.tsx`

````tsx
"use client";
// Altus CRM v2 — ONE table component for every table: group by, select all, change any field in bulk,
// sort ↑↓, local search, columns (show/hide/reorder/drag), freeze, pagination, export (Excel/PDF/Email/WhatsApp/Print),
// find duplicates, transpose, minimise/maximise, and Table / Kanban / Cards / Calendar views of the same rows.
// On phones (<768 px) the same component renders swipeable toolbar + cards.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TONES, type Tone } from "@/app/lib/crm2/config";
import { Icon, Pill, Popover, Win, fdate, fmt, toneStyle, usePop, useToast } from "./ui";
import { exportExcel, printTable, summaryText, toXlsxBase64, waLink } from "./export";
import { v2ShareEmail } from "@/app/crm/actions";

export type Opt = { v: string; l: string; tone?: Tone };
export type Col<T> = {
  k: string; label: string; w?: number; num?: boolean; group?: false;
  val?: (r: T) => unknown; text?: (r: T) => string; render?: (r: T) => ReactNode;
  groupVal?: (r: T) => string; groupTone?: (r: T) => Tone;
  edit?: { options?: Opt[] | (() => Opt[]); type?: "text" | "date" };
};
export type BulkAction<T> = { icon: string; label: string; run: (rows: T[], clear: () => void) => void | Promise<void> };
export type View = "table" | "kanban" | "cards" | "calendar";
export type TableProps<T extends { id: string }> = {
  id: string; rows: T[]; cols: Col<T>[]; title?: ReactNode; hidden?: string[]; frozen?: number; group?: string | null; sort?: { k: string; dir: 1 | -1 } | null;
  views?: View[]; kanban?: { key: (r: T) => string; cols: { k: string; label: string; tone: Tone }[]; onMove?: (r: T, k: string) => void };
  calendarKey?: (r: T) => string | null; rowTone?: (r: T) => Tone; onOpen?: (r: T, list: T[]) => void; bulk?: BulkAction<T>[];
  onEdit?: (rows: T[], col: Col<T>, value: string) => Promise<void> | void; q?: string; dupeKey?: (r: T) => string; exportName?: string; card?: (r: T) => ReactNode; minHeight?: number;
};
/** Local search text for tables that do not receive `q` directly (e.g. dashboard tables). */
export const TableQCtx = createContext("");
type Prefs = { hidden: string[]; order: string[]; frozen: number; size: number; group: string | null; view: View };

export function useIsMobile() {
  const [m, setM] = useState(false);
  useEffect(() => { const q = window.matchMedia("(max-width: 767px)"); const f = () => setM(q.matches); f(); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, []);
  return m;
}
const textOf = <T,>(c: Col<T>, r: T): string => { const v = c.text ? c.text(r) : c.val ? c.val(r) : (r as Record<string, unknown>)[c.k]; return v == null ? "" : typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? fdate(v) : String(v); };
const sortVal = <T,>(c: Col<T>, r: T): unknown => { const v = c.val ? c.val(r) : (r as Record<string, unknown>)[c.k]; return typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v).getTime() : v; };
const groupOf = <T,>(c: Col<T>, r: T) => (c.groupVal ? c.groupVal(r) : textOf(c, r)) || "—";

export function DataTable<T extends { id: string }>(p: TableProps<T>) {
  const toast = useToast(); const mobile = useIsMobile(); const pop = usePop(); const ctxQ = useContext(TableQCtx); const query = p.q ?? ctxQ;
  const [prefs, setPrefs] = useState<Prefs>(() => {
    const base: Prefs = { hidden: p.hidden ?? [], order: p.cols.map((c) => c.k), frozen: p.frozen ?? 2, size: 25, group: p.group ?? null, view: "table" };
    if (typeof window === "undefined") return base;
    try { const s = JSON.parse(localStorage.getItem("crm2:t:" + p.id) || "null"); return s ? { ...base, ...s } : base; } catch { return base; }
  });
  useEffect(() => { try { localStorage.setItem("crm2:t:" + p.id, JSON.stringify(prefs)); } catch {} }, [p.id, prefs]);
  const set = (x: Partial<Prefs>) => setPrefs((s) => ({ ...s, ...x }));
  const [sort, setSort] = useState(p.sort ?? null); const [page, setPage] = useState(1); const [sel, setSel] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set()); const [dupes, setDupes] = useState(false); const [min, setMin] = useState(false); const [maxed, setMaxed] = useState(false);
  const [win, setWin] = useState<null | "transpose" | "email" | "whatsapp">(null); const [mShow, setMShow] = useState(20);
  const dragCol = useRef<string | null>(null);

  const colMap = useMemo(() => Object.fromEntries(p.cols.map((c) => [c.k, c])), [p.cols]);
  const order = useMemo(() => [...prefs.order.filter((k) => colMap[k]), ...p.cols.map((c) => c.k).filter((k) => !prefs.order.includes(k))], [prefs.order, colMap, p.cols]);
  const cols = order.map((k) => colMap[k]).filter((c) => !prefs.hidden.includes(c.k));
  const view: View = (p.views ?? ["table"]).includes(prefs.view) ? prefs.view : "table";

  const all = useMemo(() => {
    let rows = p.rows; const q = query.trim().toLowerCase();
    if (q) rows = rows.filter((r) => p.cols.some((c) => textOf(c, r).toLowerCase().includes(q)));
    if (dupes && p.dupeKey) { const cnt = new Map<string, number>(); rows.forEach((r) => cnt.set(p.dupeKey!(r), (cnt.get(p.dupeKey!(r)) ?? 0) + 1)); rows = rows.filter((r) => (cnt.get(p.dupeKey!(r)) ?? 0) > 1); }
    if (sort && colMap[sort.k]) { const c = colMap[sort.k]; rows = [...rows].sort((a, b) => { const x = sortVal(c, a), y = sortVal(c, b); if (x == null || x === "") return 1; if (y == null || y === "") return -1; return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir; }); }
    return rows;
  }, [p.rows, query, p.cols, p.dupeKey, dupes, sort, colMap]);
  const size = prefs.size || all.length || 1; const pages = Math.max(1, Math.ceil(all.length / size)); const pg = Math.min(page, pages);
  const pageRows = mobile ? all.slice(0, mShow) : all.slice((pg - 1) * size, pg * size);
  const selected = all.filter((r) => sel.has(r.id)); const allPageSel = pageRows.length > 0 && pageRows.every((r) => sel.has(r.id));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const clear = () => setSel(new Set());
  const editable = p.cols.filter((c) => c.edit);
  const exportCols = cols.map((c) => ({ label: c.label, text: (r: Record<string, unknown>) => textOf(c, r as unknown as T) }));
  const exportRows = (sel.size ? selected : all) as unknown as Record<string, unknown>[];
  const title = p.exportName ?? "Altus CRM export";

  let left = 34; const fz: Record<string, number> = {};
  if (!mobile) cols.forEach((c, i) => { if (i < prefs.frozen) { fz[c.k] = left; left += c.w ?? 140; } });

  const cell = (c: Col<T>, r: T): ReactNode => c.render ? c.render(r) : textOf(c, r) || "—";
  const groups = (rows: T[]) => { if (!prefs.group || !colMap[prefs.group]) return null; const gc = colMap[prefs.group]; const g = new Map<string, T[]>(); rows.forEach((r) => { const k = groupOf(gc, r); g.set(k, [...(g.get(k) ?? []), r]); }); const counts = new Map<string, number>(); all.forEach((r) => { const k = groupOf(gc, r); counts.set(k, (counts.get(k) ?? 0) + 1); }); return { gc, g, counts }; };

  const applyEdit = async (rows: T[], c: Col<T>, v: string) => { if (!p.onEdit) return toast("This field is read-only here"); await p.onEdit(rows, c, v); };

  /* ---------- toolbar ---------- */
  const tools = (
    <div className={mobile ? "mtools" : "tbl-tools"}>
      {p.title && !mobile && <h3 style={{ margin: "0 6px 0 2px", fontSize: 13.5, whiteSpace: "nowrap" }}>{p.title}</h3>}
      <button className="btn sm" onClick={(e) => pop.open(e.currentTarget, "group")}><Icon n="group" s="s" /> {prefs.group && colMap[prefs.group] ? <>Group: <span style={{ color: "var(--red)" }}>{colMap[prefs.group].label}</span></> : "Group by"} <Icon n="chevd" s="s" /></button>
      {mobile ? <button className="btn sm" onClick={(e) => pop.open(e.currentTarget, "sort")}><Icon n="sort" s="s" /> {sort && colMap[sort.k] ? `${colMap[sort.k].label} ${sort.dir > 0 ? "↑" : "↓"}` : "Sort"}</button> : null}
      <label className="selall"><input type="checkbox" className="cb" checked={allPageSel} onChange={() => setSel((s) => { const n = new Set(s); const on = !allPageSel; pageRows.forEach((r) => (on ? n.add(r.id) : n.delete(r.id))); return n; })} /> Select all</label>
      {!sel.size && <button className="btn sm ghost" style={{ color: "var(--muted)" }} onClick={() => setSel(new Set(all.map((r) => r.id)))}>All {fmt(all.length)}</button>}
      {(p.views?.length ?? 0) > 1 && <div className="vtog">{p.views!.filter((v) => !(mobile && v === "cards")).map((v) => <button key={v} className={view === v ? "on" : ""} onClick={() => set({ view: v })}><Icon n={{ table: "table", kanban: "kanban", cards: "cards", calendar: "cal" }[v]} s="s" />{view === v ? " " + v[0].toUpperCase() + v.slice(1) : ""}</button>)}</div>}
      <span className="sp" />
      {view === "table" && !mobile && <div className="pg">Rows <select value={prefs.size} onChange={(e) => { set({ size: +e.target.value }); setPage(1); }}>{[20, 25, 50, 100, 0].map((n) => <option key={n} value={n}>{n || "All"}</option>)}</select>
        <button className="sb" onClick={() => setPage(Math.max(1, pg - 1))}><Icon n="chevl" s="s" /></button> Page <input value={pg} onChange={(e) => setPage(Math.max(1, +e.target.value || 1))} /> of {pages} <button className="sb" onClick={() => setPage(Math.min(pages, pg + 1))}><Icon n="chevr" s="s" /></button></div>}
      <button className="btn sm" onClick={(e) => pop.open(e.currentTarget, "cols")}><Icon n="cols" s="s" /> {mobile ? "Fields" : "Columns"} <span style={{ background: "var(--line-2)", borderRadius: 5, padding: "0 5px" }}>{cols.length}</span></button>
      {!mobile && <button className="btn sm" onClick={(e) => pop.open(e.currentTarget, "freeze")}><Icon n="pin" s="s" /> Freeze {prefs.frozen}</button>}
      <button className="btn sm" onClick={(e) => pop.open(e.currentTarget, "export")}><Icon n="download" s="s" /> Export <Icon n="chevd" s="s" /></button>
      <div className="secbtns"><button className="sb" title="Minimise" onClick={() => setMin((m) => !m)}><Icon n="min" s="s" /></button><button className="sb" title="Maximise" onClick={() => setMaxed((m) => !m)}><Icon n="max" s="s" /></button></div>
    </div>);

  /* ---------- bulk bar ---------- */
  const bulk = sel.size > 0 && (
    <div className={mobile ? "mbulk" : "bulk"}><span className="n">{sel.size} selected</span>
      <button className="btn sm" onClick={(e) => pop.open(e.currentTarget, "bulkfield")}><Icon n="edit" s="s" /> Change field <Icon n="chevd" s="s" /></button>
      {(p.bulk ?? []).map((b) => <button key={b.label} className="btn sm" onClick={() => b.run(selected, clear)}><Icon n={b.icon} s="s" /> {b.label}</button>)}
      <button className="btn sm" onClick={(e) => pop.open(e.currentTarget, "export")}><Icon n="download" s="s" /> Export selected</button>
      <span style={{ flex: 1 }} /><button className="btn sm ghost" onClick={clear}>Clear</button></div>);

  /* ---------- bodies ---------- */
  let body: ReactNode;
  if (view === "kanban" && p.kanban) {
    const kb = p.kanban;
    body = <div className="kan">{kb.cols.map((kc) => { const items = all.filter((r) => kb.key(r) === kc.k); return (
      <div key={kc.k} className="kcol"><div className="kcol-h" style={{ borderTopColor: TONES[kc.tone].mk }}><Pill tone={kc.tone}>{kc.label}</Pill><span style={{ marginLeft: "auto", color: "var(--muted)" }}>{items.length}</span></div>
        <div className="kcol-b" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData("text/id"); const r = all.find((x) => x.id === id); if (r && kb.onMove) kb.onMove(r, kc.k); }}>
          {items.slice(0, 80).map((r) => <div key={r.id} className="kcard" draggable onDragStart={(e) => e.dataTransfer.setData("text/id", r.id)} onClick={() => p.onOpen?.(r, all)}>{p.card ? p.card(r) : <><b>{cell(cols[0], r)}</b>{cols.slice(1, 4).map((c) => <span key={c.k} style={{ color: "var(--muted)" }}>{cell(c, r)}</span>)}</>}</div>)}
          {items.length > 80 && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 11 }}>+{items.length - 80} more</div>}</div></div>); })}</div>;
  } else if (view === "calendar" && p.calendarKey) {
    const ck = p.calendarKey; const t = new Date(); const first = new Date(t.getFullYear(), t.getMonth(), 1); const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
    body = <><div style={{ padding: "10px 10px 0", fontWeight: 700 }}>{first.toLocaleString("en-IN", { month: "long", year: "numeric" })}</div><div className="cal">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="lbl" style={{ padding: "2px 4px" }}>{d}</div>)}
      {Array.from({ length: 35 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); const k = d.toDateString(); const items = all.filter((r) => { const v = ck(r); return v && new Date(v).toDateString() === k; }); return (
        <div key={i} className={`cd ${k === t.toDateString() ? "today" : ""}`} style={{ opacity: d.getMonth() !== t.getMonth() ? 0.45 : 1 }}><span className="dn">{d.getDate()}</span>
          {items.slice(0, 3).map((r) => <span key={r.id} className="ce" style={toneStyle(p.rowTone?.(r) ?? "slate")} onClick={() => p.onOpen?.(r, all)}>{textOf(cols[0], r)}</span>)}{items.length > 3 && <span style={{ color: "var(--muted)", fontSize: 10 }}>+{items.length - 3} more</span>}</div>); })}</div></>;
  } else if (view === "cards" && !mobile) {
    body = <div className="cgrid">{all.slice(0, 150).map((r) => <div key={r.id} className="card" style={{ padding: 11, gap: 6, cursor: "pointer", boxShadow: `inset 3px 0 0 ${p.rowTone ? TONES[p.rowTone(r)].mk : "transparent"}` }} onClick={() => p.onOpen?.(r, all)}>{p.card ? p.card(r) : <><b>{cell(cols[0], r)}</b>{cols.slice(1, 5).map((c) => <span key={c.k} style={{ fontSize: 11.5 }}><span style={{ color: "var(--faint)" }}>{c.label}: </span>{cell(c, r)}</span>)}</>}</div>)}</div>;
  } else if (!all.length) {
    body = <div className="empty"><Icon n="search" s="l" /><div style={{ marginTop: 6 }}>No records match these filters.</div></div>;
  } else if (mobile) {
    const card = (r: T) => <div key={r.id} className={`mrow ${sel.has(r.id) ? "sel" : ""}`} style={{ ["--lbc" as string]: p.rowTone ? TONES[p.rowTone(r)].mk : "transparent" }} onClick={(e) => { if (!(e.target as HTMLElement).closest("input")) p.onOpen?.(r, all); }}>
      <input type="checkbox" className="cb" checked={sel.has(r.id)} onChange={() => toggle(r.id)} /><div className="mrow-b"><div className="mt">{cell(cols[0], r)}</div><div className="mm">{cols.slice(1).filter((c) => c.k !== "contact").slice(0, 6).map((c) => <span key={c.k}><i>{c.label}</i>{cell(c, r)}</span>)}</div></div></div>;
    const gr = groups(pageRows);
    body = <><div className="mlist">{gr ? [...gr.g.entries()].map(([k, rs]) => <div key={k}><div className="mgrp">{gr.gc.groupTone ? <Pill tone={gr.gc.groupTone(rs[0])}>{k}</Pill> : k}<span style={{ color: "var(--muted)", fontWeight: 400 }}>{gr.counts.get(k)}</span></div>{rs.map(card)}</div>) : pageRows.map(card)}</div>
      {all.length > pageRows.length ? <button className="btn more" onClick={() => setMShow((n) => n + 30)}>Show more · {pageRows.length} of {all.length}</button> : <div className="empty" style={{ padding: 12 }}>{all.length} records</div>}</>;
  } else {
    const gr = groups(pageRows);
    const tr = (r: T) => { const tn = p.rowTone?.(r); return (
      <tr key={r.id} className={`${sel.has(r.id) ? "sel" : ""} ${tn ? "lb" : ""}`} style={tn ? ({ ["--lbc" as string]: TONES[tn].mk }) : undefined} onDoubleClick={() => p.onOpen?.(r, all)}>
        <td className="c0 frz" style={{ left: 0 }}><input type="checkbox" className="cb" checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
        {cols.map((c, i) => <td key={c.k} className={`${c.num ? "num" : ""} ${fz[c.k] != null ? "frz" + (i === prefs.frozen - 1 ? " last" : "") : ""} ${c.edit ? "edit" : ""}`} style={fz[c.k] != null ? { left: fz[c.k] } : undefined}
          onClick={(e) => { if (i === 0) return p.onOpen?.(r, all); if (c.edit) pop.open(e.currentTarget, `cell:${r.id}:${c.k}`); }}>{i === 0 ? <span className="lname">{cell(c, r)}</span> : cell(c, r)}</td>)}</tr>); };
    body = <table className="t"><thead><tr><th className="c0 frz" style={{ left: 0 }} />
      {cols.map((c, i) => { const s = sort?.k === c.k; return <th key={c.k} draggable onDragStart={() => (dragCol.current = c.k)} onDragOver={(e) => e.preventDefault()} onDrop={() => { const f = dragCol.current; if (!f || f === c.k) return; const o = order.filter((k) => k !== f); o.splice(o.indexOf(c.k), 0, f); set({ order: o }); }}
        className={`${c.num ? "num" : ""} ${s ? "sorted" : ""} ${fz[c.k] != null ? "frz" + (i === prefs.frozen - 1 ? " last" : "") : ""}`} style={{ ...(fz[c.k] != null ? { left: fz[c.k] } : {}), ...(c.w ? { minWidth: c.w } : {}) }}>
        <span className="h" onClick={() => setSort(!s ? { k: c.k, dir: 1 } : sort!.dir === 1 ? { k: c.k, dir: -1 } : null)}>{c.label} <span className="srt">{s ? (sort!.dir > 0 ? "▲" : "▼") : "↕"}</span></span></th>; })}</tr></thead>
      <tbody>{gr ? [...gr.g.entries()].flatMap(([k, rs]) => [<tr key={"g" + k} className="grp" onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })}><td className="c0 frz" style={{ left: 0 }}>{collapsed.has(k) ? "▸" : "▾"}</td><td colSpan={cols.length}>{gr.gc.label}: {gr.gc.groupTone ? <Pill tone={gr.gc.groupTone(rs[0])}>{k}</Pill> : k} <span className="gc">{gr.counts.get(k)} records</span></td></tr>, ...(collapsed.has(k) ? [] : rs.map(tr))]) : pageRows.map(tr)}</tbody></table>;
  }

  /* ---------- popovers ---------- */
  const close = pop.close; const key = pop.key; let popBody: ReactNode = null; let popW: number | undefined; let popRight = false;
  if (key === "group") popBody = <><div className="ph">Group rows by</div><button className={`pi ${!prefs.group ? "on" : ""}`} onClick={() => { set({ group: null }); close(); }}>No grouping</button>{p.cols.filter((c) => c.group !== false).map((c) => <button key={c.k} className={`pi ${prefs.group === c.k ? "on" : ""}`} onClick={() => { set({ group: c.k }); setCollapsed(new Set()); close(); }}>{c.label}</button>)}</>;
  if (key === "sort") popBody = <><div className="ph">Sort by</div><button className="pi" onClick={() => { setSort(null); close(); }}>None</button>{p.cols.map((c) => <div key={c.k} className="pi">{c.label}<span className="r"><button onClick={() => { setSort({ k: c.k, dir: 1 }); close(); }}>↑</button>&nbsp;&nbsp;<button onClick={() => { setSort({ k: c.k, dir: -1 }); close(); }}>↓</button></span></div>)}</>;
  if (key === "freeze") popBody = <><div className="ph">Freeze first columns</div>{[0, 1, 2, 3, 4].map((n) => <button key={n} className={`pi ${prefs.frozen === n ? "on" : ""}`} onClick={() => { set({ frozen: n }); close(); }}>{n ? `First ${n}` : "None"}</button>)}<div style={{ padding: "6px 8px", color: "var(--muted)", fontSize: 11 }}>Tip: drag headers to reorder.</div></>;
  if (key === "cols") { popW = 280; popRight = true; popBody = <><div className="ph">Show columns</div><div style={{ display: "flex", gap: 8, padding: "0 8px 6px", fontSize: 11.5 }}><b>{p.cols.length - prefs.hidden.length} shown</b><span style={{ flex: 1 }} /><button style={{ color: "var(--red)", fontWeight: 700 }} onClick={() => set({ hidden: [] })}>Select all</button><button style={{ color: "var(--muted)", fontWeight: 700 }} onClick={() => set({ hidden: p.cols.slice(1).map((c) => c.k) })}>Clear</button></div>
    {order.map((k) => <div key={k} className="colrow"><input type="checkbox" className="cb" checked={!prefs.hidden.includes(k)} onChange={(e) => set({ hidden: e.target.checked ? prefs.hidden.filter((x) => x !== k) : [...prefs.hidden, k] })} /><span style={{ flex: 1 }}>{colMap[k].label}</span>
      <button className="sb" onClick={() => { const o = [...order]; const i = o.indexOf(k); if (i > 0) { [o[i - 1], o[i]] = [o[i], o[i - 1]]; set({ order: o }); } }}><Icon n="up" s="s" /></button><button className="sb" onClick={() => { const o = [...order]; const i = o.indexOf(k); if (i < o.length - 1) { [o[i + 1], o[i]] = [o[i], o[i + 1]]; set({ order: o }); } }}><Icon n="down" s="s" /></button></div>)}</>; }
  if (key === "export") { popRight = true; popBody = <><div className="ph">Export / share {sel.size ? `(${sel.size} selected)` : ""}</div>
    <button className="pi" onClick={async () => { close(); await exportExcel(title, exportCols, exportRows); toast(`Excel: ${exportRows.length} rows`); }}><Icon n="xls" /> Export to Excel</button>
    <button className="pi" onClick={() => { close(); if (!printTable(title, exportCols, exportRows)) toast("Allow pop-ups to save as PDF"); }}><Icon n="file" /> Export to PDF</button>
    <button className="pi" onClick={() => { close(); setWin("email"); }}><Icon n="mail" /> Email</button><button className="pi" onClick={() => { close(); setWin("whatsapp"); }}><Icon n="wa" /> WhatsApp</button>
    <button className="pi" onClick={() => { close(); printTable(title, exportCols, exportRows); }}><Icon n="print" /> Print</button><hr />
    {p.dupeKey && <button className="pi" onClick={() => { close(); setDupes(true); setPage(1); }}><Icon n="dup" /> Find duplicates</button>}
    <button className="pi" onClick={() => { close(); setWin("transpose"); }}><Icon n="transpose" /> Transpose view</button></>; }
  if (key === "bulkfield") { popW = 260; popBody = <BulkField cols={editable} onApply={async (c, v) => { close(); await applyEdit(selected, c, v); clear(); }} count={sel.size} />; }
  if (key.startsWith("cell:")) { const [, rid, ck] = key.split(":"); const r = all.find((x) => x.id === rid); const c = colMap[ck]; if (r && c) popBody = <CellEdit col={c} row={r} onPick={async (v) => { close(); await applyEdit([r], c, v); }} />; }

  return <div className={`card grow ${min ? "min" : ""} ${maxed ? "maxed" : ""}`} style={{ minHeight: p.minHeight }}>
    {tools}{bulk}<div className="tw">{body}</div>
    {view === "table" && !mobile && <div className="tbl-foot">Showing {all.length ? (pg - 1) * size + 1 : 0}–{Math.min(pg * size, all.length)} of {fmt(all.length)}{dupes && <> · <b style={{ color: "var(--red)" }}>duplicates only</b> <button className="btn sm ghost" onClick={() => setDupes(false)}>show all</button></>}
      <div className="pgn"><button onClick={() => setPage(Math.max(1, pg - 1))}>‹ Prev</button>{pagerNums(pg, pages).map((n, i) => n < 0 ? <button key={"e" + i} disabled>…</button> : <button key={n} className={n === pg ? "on" : ""} onClick={() => setPage(n)}>{n}</button>)}<button onClick={() => setPage(Math.min(pages, pg + 1))}>Next ›</button></div></div>}
    {pop.anchor && popBody && <Popover anchor={pop.anchor} onClose={close} width={popW} right={popRight}>{popBody}</Popover>}
    {win === "transpose" && <Win title="Transpose view — fields as rows" onClose={() => setWin(null)}><div className="win-b"><table className="t"><thead><tr><th>Field</th>{all.slice(0, 12).map((r) => <th key={r.id}>{textOf(cols[0], r)}</th>)}</tr></thead><tbody>{cols.map((c) => <tr key={c.k}><td><b>{c.label}</b></td>{all.slice(0, 12).map((r) => <td key={r.id}>{cell(c, r)}</td>)}</tr>)}</tbody></table></div></Win>}
    {win === "whatsapp" && <ShareWhatsApp title={title} text={summaryText(title, exportCols, exportRows)} onClose={() => setWin(null)} />}
    {win === "email" && <ShareEmail title={title} text={summaryText(title, exportCols, exportRows)} make={() => toXlsxBase64(title, exportCols, exportRows)} onClose={() => setWin(null)} />}
  </div>;
}
function pagerNums(p: number, n: number) { const s = [...new Set([1, 2, p - 1, p, p + 1, n - 1, n].filter((x) => x >= 1 && x <= n))].sort((a, b) => a - b); const out: number[] = []; s.forEach((x, i) => { if (i && x - s[i - 1] > 1) out.push(-i); out.push(x); }); return out; }
function opts<T>(c: Col<T>): Opt[] | null { const o = c.edit?.options; return o ? (typeof o === "function" ? o() : o) : null; }
function CellEdit<T>({ col, row, onPick }: { col: Col<T>; row: T; onPick: (v: string) => void }) {
  const [q, setQ] = useState(""); const [txt, setTxt] = useState(textOf(col, row)); const o = opts(col);
  if (!o) return <><div className="ph">Edit {col.label}</div><input type={col.edit?.type === "date" ? "date" : "text"} value={txt} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onPick(txt)} autoFocus /><button className="btn red sm" style={{ width: "100%", marginTop: 6 }} onClick={() => onPick(txt)}>Save</button></>;
  return <><div className="ph">{col.label}</div><input type="text" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />{o.filter((x) => x.l.toLowerCase().includes(q.toLowerCase())).map((x) => <button key={x.v} className="pi" onClick={() => onPick(x.v)}>{x.tone ? <Pill tone={x.tone}>{x.l}</Pill> : x.l}</button>)}</>;
}
function BulkField<T>({ cols, onApply, count }: { cols: Col<T>[]; onApply: (c: Col<T>, v: string) => void; count: number }) {
  const [k, setK] = useState(cols[0]?.k ?? ""); const c = cols.find((x) => x.k === k); const o = c ? opts(c) : null; const [v, setV] = useState("");
  if (!cols.length) return <div className="ph">No editable fields on this table</div>;
  return <><div className="ph">Change a field for {count} records</div><select value={k} onChange={(e) => { setK(e.target.value); setV(""); }}>{cols.map((x) => <option key={x.k} value={x.k}>{x.label}</option>)}</select>
    {o ? <select value={v} onChange={(e) => setV(e.target.value)}><option value="">Choose…</option>{o.map((x) => <option key={x.v} value={x.v}>{x.l}</option>)}</select> : <input type={c?.edit?.type === "date" ? "date" : "text"} placeholder="New value" value={v} onChange={(e) => setV(e.target.value)} />}
    <button className="btn red sm" style={{ width: "100%", marginTop: 6 }} disabled={!v || !c} onClick={() => c && onApply(c, v)}>Apply to {count}</button></>;
}
export function ShareWhatsApp({ title, text, onClose, phone = "" }: { title: string; text: string; onClose: () => void; phone?: string }) {
  const [num, setNum] = useState(phone); const [t, setT] = useState(text); const toast = useToast();
  return <Win small title={<><Icon n="wa" /> WhatsApp — {title}</>} onClose={onClose}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
    <div className="fld"><label>Send to (number with country code)</label><input value={num} onChange={(e) => setNum(e.target.value)} placeholder="9198XXXXXXXX" /></div>
    <div className="fld"><label>Message</label><textarea style={{ width: "100%", height: 200, border: 0, outline: 0 }} value={t} onChange={(e) => setT(e.target.value)} /></div>
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}><span style={{ color: "var(--muted)", fontSize: 11.5, flex: 1 }}>Opens WhatsApp with this summary. Connect a WhatsApp Business API later to send PDFs directly.</span>
      <button className="btn" onClick={() => navigator.clipboard?.writeText(t).then(() => toast("Copied"))}><Icon n="copy" s="s" /> Copy</button><a className="btn red" href={waLink(num, t)} target="_blank" rel="noopener noreferrer"><Icon n="wa" s="s" /> Open WhatsApp</a></div></div></Win>;
}
export function ShareEmail({ title, text, make, onClose }: { title: string; text: string; make: () => Promise<string>; onClose: () => void }) {
  const [to, setTo] = useState(""); const [subj, setSubj] = useState(`${title} — ${new Date().toLocaleDateString("en-IN")}`); const [t, setT] = useState(text); const [busy, setBusy] = useState(false); const toast = useToast();
  return <Win small title={<><Icon n="mail" /> Email — {title}</>} onClose={onClose}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
    <div className="fld"><label>To (comma separated)</label><input value={to} onChange={(e) => setTo(e.target.value)} /></div><div className="fld"><label>Subject</label><input value={subj} onChange={(e) => setSubj(e.target.value)} /></div>
    <div className="fld"><label>Message · Excel file attached</label><textarea style={{ width: "100%", height: 170, border: 0, outline: 0 }} value={t} onChange={(e) => setT(e.target.value)} /></div>
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}><span style={{ color: "var(--muted)", fontSize: 11.5, flex: 1 }}>Sends through your own SMTP (Settings → Email).</span>
      <button className="btn red" disabled={busy} onClick={async () => { setBusy(true); const b64 = await make(); const r = await v2ShareEmail({ to, subject: subj, text: t, attachments: [{ filename: title.replace(/\W+/g, "_") + ".xlsx", base64: b64, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }] }); setBusy(false); toast(r.message); if (r.ok) onClose(); }}><Icon n="send" s="s" /> {busy ? "Sending…" : "Send"}</button></div></div></Win>;
}
````

### C.19 `components/crm2/leads.tsx`

````tsx
"use client";
// Lead columns, filters, KPI chips and bulk actions — shared by every lead table and dashboard list.
import type { ReactNode } from "react";
import { BUCKET, BUCKETS, PERIODS, TONES, type Tone } from "@/app/lib/crm2/config";
import { daysSince, inDays, missingFields, nextAction, personName, priorityScore, winProb } from "@/app/lib/crm2/metrics";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { v2UpdateField } from "@/app/crm/actions";
import { Avatar, Icon, Pill, ago, fdate } from "./ui";
import type { BulkAction, Col, Opt } from "./DataTable";
import type { Ctx } from "./context";

export const leadTone = (r: LeadRow): Tone => BUCKET[r.bucket].tone;
const salesPeople = (ws: Workspace) => ws.people.filter((p) => p.roles.some((r) => r === "sales_executive" || r === "sales_manager" || r === "consultant" || r === "admin"));
export const ownerOpts = (ws: Workspace): Opt[] => salesPeople(ws).map((p) => ({ v: p.id, l: p.name }));
const resTone = (ws: Workspace, r: LeadRow): Tone => (r.resolutionId ? BUCKET[ws.resolutions.find((x) => x.id === r.resolutionId)?.bucket ?? "approach"].tone : "lav");

export function leadCols(ws: Workspace, canEdit: boolean): Col<LeadRow>[] {
  const custom = ws.columns.filter((c) => c.source === "custom" && !["company_name", "priority"].includes(c.key));
  const e = <T,>(x: T) => (canEdit ? x : undefined);
  return [
    { k: "name", label: "Lead", w: 180, group: false, render: (r) => <>{r.name}{r.isNew && <span className="newtag">NEW</span>}</> },
    { k: "contact", label: "Contact", w: 84, group: false, text: (r) => r.phone, render: (r) => <span className="cact" onClick={(ev) => ev.stopPropagation()}><a href={`tel:${r.phone}`} title="Call"><Icon n="phone" /></a><a href={`https://wa.me/91${r.phone.replace(/\D/g, "").slice(-10)}`} target="_blank" rel="noopener noreferrer" title="WhatsApp"><Icon n="wa" /></a>{r.email && <a href={`mailto:${r.email}`} title={r.email}><Icon n="mail" /></a>}</span> },
    { k: "company", label: "Company", group: false, edit: e({ type: "text" as const }) },
    { k: "phone", label: "Cell number", group: false },
    { k: "product", label: "Product", render: (r) => <Pill tone="slate">{r.product}</Pill> },
    { k: "stage", label: "Stage" },
    { k: "bucket", label: "Priority stage", text: (r) => BUCKET[r.bucket].label, val: (r) => BUCKET[r.bucket].weight, groupVal: (r) => BUCKET[r.bucket].label, groupTone: (r) => BUCKET[r.bucket].tone, render: (r) => <Pill tone={BUCKET[r.bucket].tone}>{BUCKET[r.bucket].label}</Pill> },
    { k: "resolution", label: "Call resolution", text: (r) => r.resolution ?? "Not called", groupTone: (r) => resTone(ws, r), render: (r) => (r.resolution ? <Pill tone={resTone(ws, r)}>{r.resolution}</Pill> : <span style={{ color: "var(--faint)" }}>Not called</span>), edit: e({ options: () => ws.resolutions.map((x) => ({ v: x.id, l: x.name, tone: BUCKET[x.bucket].tone })) }) },
    { k: "owner", label: "Sales person", text: (r) => personName(ws, r.owner), render: (r) => (r.owner ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Avatar name={personName(ws, r.owner)} />{personName(ws, r.owner)}</span> : <span style={{ color: "var(--faint)" }}>Unassigned</span>), edit: e({ options: () => ownerOpts(ws) }) },
    { k: "lastCalledAt", label: "Last called", groupVal: (r) => (!r.lastCalledAt ? "Never called" : (daysSince(r.lastCalledAt) ?? 0) <= 3 ? "0–3 days" : (daysSince(r.lastCalledAt) ?? 0) <= 7 ? "4–7 days" : "8+ days"), render: (r) => { const d = daysSince(r.lastCalledAt); return <span style={{ color: d == null ? TONES.rose.ink : d > 7 ? TONES.butter.ink : undefined, fontWeight: d == null || d > 7 ? 700 : 400 }}>{ago(r.lastCalledAt)}</span>; } },
    { k: "notCalled", label: "Not called since assigned", num: true, group: false, val: (r) => (!r.lastCalledAt && r.assignedAt ? daysSince(r.assignedAt) : null), render: (r) => { const v = !r.lastCalledAt && r.assignedAt ? daysSince(r.assignedAt) : null; return v == null ? "—" : <b style={{ color: v > 3 ? TONES.rose.ink : TONES.butter.ink }}>{v} d</b>; } },
    { k: "nextFollowUp", label: "Next follow-up", edit: e({ type: "date" as const }), groupVal: (r) => { if (!r.nextFollowUp) return "No follow-up"; const d = -(daysSince(r.nextFollowUp) ?? 0); return d < 0 ? "Overdue" : d === 0 ? "Today" : d <= 7 ? "This week" : "Later"; }, render: (r) => { if (!r.nextFollowUp) return "—"; const d = -(daysSince(r.nextFollowUp) ?? 0); return <span style={{ color: d < 0 ? TONES.rose.ink : d === 0 ? TONES.peach.ink : undefined, fontWeight: d <= 0 ? 700 : 400 }}>{fdate(r.nextFollowUp)}{d < 0 ? ` · ${-d}d late` : d === 0 ? " · today" : ""}</span>; } },
    { k: "score", label: "Focus score", num: true, group: false, val: priorityScore },
    { k: "win", label: "AI win %", num: true, group: false, val: winProb, render: (r) => { const p = winProb(r); return <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="bar-in" style={{ width: 50 }}><i style={{ width: `${p}%`, background: TONES[p > 50 ? "mint" : p > 20 ? "butter" : "slate"].mk }} /></span>{p}%</span>; } },
    { k: "action", label: "AI next best action", w: 240, group: false, val: nextAction },
    { k: "source", label: "Source" },
    { k: "calls", label: "Calls (60 d)", num: true, group: false }, { k: "connected", label: "Connected", num: true, group: false },
    { k: "hyg", label: "Empty fields", num: true, group: false, val: (r) => missingFields(ws, r).length, render: (r) => { const m = missingFields(ws, r); return m.length ? <span title={m.join(", ")} style={{ color: m.length > 4 ? TONES.rose.ink : TONES.butter.ink, fontWeight: 700 }}>{m.length}</span> : <span style={{ color: TONES.mint.ink }}>✓</span>; } },
    { k: "email", label: "Email", group: false, edit: e({ type: "text" as const }) },
    { k: "ambassador", label: "Ambassador", text: (r) => (r.ambassador ? personName(ws, r.ambassador) : "—") },
    { k: "createdAt", label: "Created on", groupVal: (r) => fdate(r.createdAt) }, { k: "assignedAt", label: "Assigned on", groupVal: (r) => fdate(r.assignedAt) },
    { k: "no", label: "Lead no.", group: false },
    ...custom.map((c): Col<LeadRow> => ({ k: "c:" + c.key, label: c.label, text: (r) => r.custom[c.key] ?? "", edit: e({ type: "text" as const }) })),
  ];
}
export const LEAD_HIDDEN = ["phone", "notCalled", "score", "action", "connected", "email", "ambassador", "createdAt", "assignedAt", "no"];
export const hiddenWithCustom = (ws: Workspace) => [...LEAD_HIDDEN, ...ws.columns.filter((c) => c.source === "custom").map((c) => "c:" + c.key)];

/** Save an edit through the existing actions, then patch the local rows. */
export function leadEditor(ctx: Ctx, toast: (m: string) => void) {
  return async (rows: LeadRow[], col: Col<LeadRow>, value: string) => {
    const field = col.k === "owner" ? "owner" : col.k === "resolution" ? "resolutionId" : col.k === "nextFollowUp" ? "nextFollowUp" : col.k === "company" ? "company_name" : col.k.startsWith("c:") ? col.k.slice(2) : col.k;
    const res = await v2UpdateField(rows.map((r) => ({ leadId: r.leadId, assignmentId: r.id })), field, field === "nextFollowUp" ? new Date(value).toISOString() : value);
    toast(res.message);
    if (!res.ok) return;
    const patch: Partial<LeadRow> = field === "owner" ? { owner: value, assignedAt: new Date().toISOString() } : field === "resolutionId" ? (() => { const x = ctx.ws.resolutions.find((q) => q.id === value); return { resolutionId: value, resolution: x?.name ?? null, bucket: x?.bucket ?? "approach", lastCalledAt: new Date().toISOString() }; })() : field === "nextFollowUp" ? { nextFollowUp: new Date(value).toISOString() } : field === "company_name" ? { company: value } : field === "email" ? { email: value } : {};
    if (col.k.startsWith("c:")) rows.forEach((r) => ctx.patchRows([r.id], { custom: { ...r.custom, [field]: value } }));
    else ctx.patchRows(rows.map((r) => r.id), patch);
  };
}
export function leadBulk(ctx: Ctx, toast: (m: string) => void, onWhatsApp: (rows: LeadRow[]) => void): BulkAction<LeadRow>[] {
  // Reassign / stage / resolution / follow-up / any field in bulk = "Change field" in the bulk bar (same server actions).
  return [{ icon: "wa", label: "WhatsApp", run: (rows) => onWhatsApp(rows) }, { icon: "download", label: "Copy phones", run: (rows) => { navigator.clipboard?.writeText(rows.map((r) => r.phone).filter(Boolean).join(", ")); toast(`${rows.length} numbers copied`); void ctx; } }];
}

/* ---------- filters ---------- */
export type FilterDef<T> = { k: string; label: string; icon: string; get: (r: T) => string | null; opts?: (rows: T[]) => Opt[]; period?: boolean };
const uniq = <T,>(rows: T[], f: (r: T) => string | null) => [...new Set(rows.map(f).filter((x): x is string => !!x))].sort().map((v) => ({ v, l: v }));
export function leadFilters(ws: Workspace): FilterDef<LeadRow>[] {
  return [
    { k: "created", label: "Created", icon: "cal", get: (r) => r.createdAt, period: true },
    { k: "owner", label: "Sales person", icon: "user", get: (r) => r.owner ?? "none", opts: () => [{ v: "none", l: "Unassigned" }, ...ownerOpts(ws)] },
    { k: "product", label: "Product", icon: "cards", get: (r) => r.product, opts: (rows) => uniq(rows, (r) => r.product) },
    { k: "stage", label: "Stage", icon: "layers", get: (r) => r.stage, opts: (rows) => uniq(rows, (r) => r.stage) },
    { k: "bucket", label: "Priority stage", icon: "fire", get: (r) => r.bucket, opts: () => BUCKETS.map((b) => ({ v: b.key, l: b.label })) },
    { k: "resolution", label: "Resolution", icon: "phone", get: (r) => r.resolution ?? "Not called", opts: (rows) => uniq(rows, (r) => r.resolution ?? "Not called") },
    { k: "fu", label: "Follow-up", icon: "clock", get: (r) => { if (!r.nextFollowUp) return "none"; const d = -(daysSince(r.nextFollowUp) ?? 0); return d < 0 ? "overdue" : d === 0 ? "today" : d <= 7 ? "week" : "later"; }, opts: () => [{ v: "overdue", l: "Overdue" }, { v: "today", l: "Today" }, { v: "week", l: "This week" }, { v: "later", l: "Later" }, { v: "none", l: "No follow-up" }] },
    { k: "source", label: "Source", icon: "megaphone", get: (r) => r.source, opts: (rows) => uniq(rows, (r) => r.source) },
    { k: "amb", label: "Ambassador", icon: "users", get: (r) => (r.ambassador ? personName(ws, r.ambassador) : "None"), opts: (rows) => uniq(rows, (r) => (r.ambassador ? personName(ws, r.ambassador) : "None")) },
    { k: "hyg", label: "Data hygiene", icon: "db", get: (r) => (missingFields(ws, r).length ? "incomplete" : "complete"), opts: () => [{ v: "incomplete", l: "Has empty fields" }, { v: "complete", l: "Complete" }] },
  ];
}
export type FilterState = Record<string, Set<string> | { period: string }>;
export function applyFilters<T>(rows: T[], defs: FilterDef<T>[], f: FilterState) {
  return rows.filter((r) => defs.every((d) => { const v = f[d.k]; if (!v) return true; if ("period" in v) return inDays(d.get(r), PERIODS.find((p) => p.key === v.period)?.days ?? 7); return v.size === 0 || v.has(String(d.get(r))); }));
}
export type Kpi<T> = { k: string; n: number; label: string; tone: Tone; test?: (r: T) => boolean };
export function leadKpis(ws: Workspace, rows: LeadRow[]): Kpi<LeadRow>[] {
  const t = (fn: (r: LeadRow) => boolean) => ({ n: rows.filter(fn).length, test: fn });
  return [
    { k: "all", label: "Total", tone: "slate", n: rows.length },
    { k: "new", label: "New / not called", tone: "lav", ...t((r) => r.bucket === "new") },
    { k: "approach", label: "Approach", tone: "sky", ...t((r) => r.bucket === "approach") },
    { k: "followup", label: "Follow-up", tone: "peach", ...t((r) => r.bucket === "followup") },
    { k: "negotiation", label: "Negotiation", tone: "butter", ...t((r) => r.bucket === "negotiation") },
    { k: "closing", label: "Closing", tone: "mint", ...t((r) => r.bucket === "closing") },
    { k: "lost", label: "Lost / DND", tone: "rose", ...t((r) => r.bucket === "lost") },
    { k: "overdue", label: "Overdue follow-ups", tone: "rose", ...t((r) => r.bucket !== "lost" && !!r.nextFollowUp && (daysSince(r.nextFollowUp) ?? 0) > 0) },
    { k: "uncalled", label: "Assigned, never called", tone: "butter", ...t((r) => !!r.owner && !r.lastCalledAt && r.bucket !== "lost") },
    { k: "hyg", label: "Incomplete data", tone: "aqua", ...t((r) => ["followup", "negotiation", "closing"].includes(r.bucket) && missingFields(ws, r).length > 0) },
  ];
}
export const leadCard = (ws: Workspace) => function LeadCard(r: LeadRow): ReactNode {
  return <><b>{r.name}</b><span style={{ color: "var(--muted)" }}>{r.company}</span><div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}><Pill tone="slate">{r.product}</Pill>{r.resolution && <Pill tone={resTone(ws, r)}>{r.resolution}</Pill>}</div>
    <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--muted)", fontSize: 11 }}>{r.owner ? <><Avatar name={personName(ws, r.owner)} />{personName(ws, r.owner).split(" ")[0]}</> : "Unassigned"}<span style={{ marginLeft: "auto" }}>{r.nextFollowUp ? "FU " + fdate(r.nextFollowUp) : ago(r.lastCalledAt)}</span></div></>;
};
````

### C.20 `components/crm2/bars.tsx`

````tsx
"use client";
// Filter bar (one row, carousel, clear all, local search) and mini KPI chips (count first, then title).
import { useRef, useState, type ReactNode } from "react";
import { PERIODS, TONES } from "@/app/lib/crm2/config";
import type { FilterDef, FilterState, Kpi } from "./leads";
import { Icon, Popover, fmt, usePop } from "./ui";

export function FilterBar<T>({ defs, rows, state, setState, q, setQ, lead }: { defs: FilterDef<T>[]; rows: T[]; state: FilterState; setState: (s: FilterState) => void; q: string; setQ: (q: string) => void; lead?: ReactNode }) {
  const [min, setMin] = useState(false); const car = useRef<HTMLDivElement>(null); const pop = usePop();
  const active = defs.filter((d) => { const v = state[d.k]; return v && ("period" in v || v.size > 0); });
  if (min) return <div className="bar can-hide"><button className="fchip" onClick={() => setMin(false)}><Icon n="funnel" s="s" /> Filters {active.length ? `(${active.length})` : ""} <Icon n="chevd" s="s" /></button></div>;
  const d = defs.find((x) => x.k === pop.key);
  return <div className="bar boxed can-hide">{lead}
    <button className="carr" onClick={() => car.current?.scrollBy({ left: -300, behavior: "smooth" })}><Icon n="chevl" s="s" /></button>
    <div className="carousel" ref={car}>{defs.map((x) => { const v = state[x.k]; const on = !!v && ("period" in v || v.size > 0); const lab = !on ? x.label : "period" in v! ? `${x.label}: ${PERIODS.find((p) => p.key === (v as { period: string }).period)?.label}` : `${x.label} (${(v as Set<string>).size})`;
      return <button key={x.k} className={`fchip ${on ? "on" : ""}`} onClick={(e) => pop.open(e.currentTarget, x.k)}><Icon n={x.icon} s="s" />{lab}{on ? <span className="x" onClick={(e) => { e.stopPropagation(); const n = { ...state }; delete n[x.k]; setState(n); }}><Icon n="x" s="s" /></span> : <Icon n="chevd" s="s" />}</button>; })}</div>
    <button className="carr" onClick={() => car.current?.scrollBy({ left: 300, behavior: "smooth" })}><Icon n="chevr" s="s" /></button>
    {active.length > 0 && <button className="clearall" onClick={() => setState({})}>Clear all ({active.length})</button>}
    <div className="lsearch"><Icon n="search" s="s" /><input placeholder="Search this table…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="secbtns"><button className="sb" title="Minimise" onClick={() => setMin(true)}><Icon n="min" s="s" /></button></div>
    {pop.anchor && d && <Popover anchor={pop.anchor} onClose={pop.close} width={260}><FilterPicker def={d} rows={rows} value={state[d.k]} onApply={(v) => { const n = { ...state }; if (v) n[d.k] = v; else delete n[d.k]; setState(n); pop.close(); }} /></Popover>}
  </div>;
}
function FilterPicker<T>({ def, rows, value, onApply }: { def: FilterDef<T>; rows: T[]; value: FilterState[string] | undefined; onApply: (v: FilterState[string] | null) => void }) {
  const [q, setQ] = useState(""); const [sel, setSel] = useState<Set<string>>(new Set(value && !("period" in value) ? value : []));
  if (def.period) return <><div className="ph">{def.label}</div><button className="pi" onClick={() => onApply(null)}>Any time</button>{PERIODS.filter((p) => p.key !== "range").map((p) => <button key={p.key} className={`pi ${value && "period" in value && value.period === p.key ? "on" : ""}`} onClick={() => onApply({ period: p.key })}>{p.label}</button>)}</>;
  const opts = def.opts ? def.opts(rows) : [];
  return <><div className="ph">{def.label}</div><input type="text" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
    <div style={{ display: "flex", gap: 8, padding: "2px 8px 4px", fontSize: 11.5 }}><button style={{ color: "var(--red)", fontWeight: 700 }} onClick={() => setSel(new Set(opts.map((o) => o.v)))}>Select all</button><button style={{ color: "var(--muted)", fontWeight: 700 }} onClick={() => setSel(new Set())}>Clear</button></div>
    {opts.filter((o) => o.l.toLowerCase().includes(q.toLowerCase())).map((o) => <label key={o.v} className="pi" style={{ cursor: "pointer" }}><input type="checkbox" className="cb" checked={sel.has(o.v)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(o.v)) n.delete(o.v); else n.add(o.v); return n; })} /> {o.l}<span className="r">{rows.filter((r) => String(def.get(r)) === o.v).length}</span></label>)}
    <button className="btn red sm" style={{ width: "100%", marginTop: 6 }} onClick={() => onApply(sel.size ? sel : null)}>Apply</button></>;
}
export function KpiBar<T>({ kpis, active, onPick }: { kpis: Kpi<T>[]; active: string | null; onPick: (k: string | null) => void }) {
  const [min, setMin] = useState(false);
  if (min) return <div className="bar can-hide"><button className="fchip" onClick={() => setMin(false)}><Icon n="gauge" s="s" /> KPI chips <Icon n="chevd" s="s" /></button></div>;
  return <div className="bar can-hide"><div className="carousel">{kpis.map((k) => { const t = TONES[k.tone]; return <button key={k.k} className={`kchip ${active === k.k ? "on" : ""}`} style={{ background: t.bg, borderColor: t.bd, color: t.ink }} onClick={() => onPick(active === k.k ? null : k.k)}><span className="d" style={{ background: t.mk }} /><b>{fmt(k.n)}</b>{k.label}</button>; })}</div>
    <div className="secbtns"><button className="sb" title="Minimise" onClick={() => setMin(true)}><Icon n="min" s="s" /></button></div></div>;
}
````

### C.21 `components/crm2/LeadWindow.tsx`

````tsx
"use client";
// Lead detail opens as a WINDOW (not a side panel): ‹ › moves through the list it came from; maximise; tabs.
import { useEffect, useMemo, useState } from "react";
import { BUCKET, TONES } from "@/app/lib/crm2/config";
import { daysSince, missingFields, nextAction, personName, priorityScore, winProb } from "@/app/lib/crm2/metrics";
import type { LeadRow } from "@/app/lib/crm2/types";
import { v2AddNote, v2LogCall, v2UpdateField } from "@/app/crm/actions";
import { useCrm } from "./context";
import { ownerOpts } from "./leads";
import { Avatar, Icon, Pill, Win, fdate, fdt, toneStyle, useToast } from "./ui";

type Activity = { id: string; activity_type: string; note: string | null; created_at: string; actor: string; follow_up_at: string | null };
const TABS = [["overview", "Overview"], ["products", "Products & stages"], ["activity", "Activity"], ["calls", "Calls"], ["meetings", "Meetings"], ["notes", "Notes"], ["ai", "AI insights"]] as const;

export function LeadWindow({ row, list, onClose, onNav }: { row: LeadRow; list: LeadRow[]; onClose: () => void; onNav: (r: LeadRow) => void }) {
  const ctx = useCrm(); const { ws } = ctx; const toast = useToast();
  const l = ws.rows.find((x) => x.id === row.id) ?? row; const b = BUCKET[l.bucket]; const miss = missingFields(ws, l);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("overview"); const [actsFor, setActsFor] = useState<{ key: string; data: Activity[] } | null>(null); const actKey = `${l.id}:${tab}`; const acts = actsFor?.key === actKey ? actsFor.data : null; const [logOpen, setLogOpen] = useState(false); const [note, setNote] = useState("");
  useEffect(() => { if (tab !== "activity" && tab !== "notes") return; let live = true; fetch(`/api/leads/${l.leadId}/activities?assignmentId=${l.id}`).then((r) => r.json()).then((j) => live && setActsFor({ key: actKey, data: j.ok ? j.activities : [] })).catch(() => live && setActsFor({ key: actKey, data: [] })); return () => { live = false; }; }, [tab, l.leadId, l.id, actKey]);
  const idx = list.findIndex((x) => x.id === l.id); const nav = (d: number) => { if (!list.length) return; onNav(list[(idx + d + list.length) % list.length]); };
  const save = async (field: string, value: string, patch: Partial<LeadRow>) => { const r = await v2UpdateField([{ leadId: l.leadId, assignmentId: l.id }], field, value); toast(r.message); if (r.ok) ctx.patchRows([l.id], patch); };
  const fields: [string, string, string][] = [["Lead no.", "no", l.no], ["First name", "first_name", l.first], ["Last name", "last_name", l.last], ["Cell number", "phone", l.phone], ["Email", "email", l.email], ["Company", "company_name", l.company], ...ws.columns.filter((c) => c.source === "custom" && c.key !== "company_name").map((c): [string, string, string] => [c.label, c.key, l.custom[c.key] ?? ""])];
  const others = useMemo(() => ws.rows.filter((x) => x.leadId === l.leadId), [ws.rows, l.leadId]);
  const calls = ws.calls.filter((c) => c.a === l.id); const meets = ws.meetings.filter((m) => m.leadId === l.leadId);

  return <Win onClose={onClose} title={<span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}><Avatar name={l.name} /><span>{l.name}{l.isNew && <span className="newtag">NEW</span>}<div style={{ color: "var(--muted)", fontSize: 12, fontWeight: 400 }}>{l.company || "No company"} · {l.phone} · <Pill tone="slate">{l.product}</Pill> <Pill tone={b.tone}>{b.label}</Pill></div></span></span>}
    extra={<><a className="btn" href={`tel:${l.phone}`}><Icon n="phone" s="s" /> Call</a><a className="btn" href={`https://wa.me/91${l.phone.replace(/\D/g, "").slice(-10)}`} target="_blank" rel="noopener noreferrer"><Icon n="wa" s="s" /> WhatsApp</a>{l.email && <a className="btn" href={`mailto:${l.email}`}><Icon n="mail" s="s" /> Email</a>}
      {ctx.canEdit && <button className="btn red" onClick={() => setLogOpen(true)}><Icon n="check" s="s" /> Log call</button>}<a className="btn" href={`/dashboard/leads?lead=${l.leadId}`} title="Open in classic CRM (meetings, transcripts, attachments)"><Icon n="ext" s="s" /> Classic</a>
      <button className="ib" onClick={() => nav(-1)} title="Previous lead"><Icon n="chevl" /></button><button className="ib" onClick={() => nav(1)} title="Next lead"><Icon n="chevr" /></button></>}>
    <div className="tabs">{TABS.map(([k, t]) => <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{t}</button>)}</div>
    <div className="win-b">
      {tab === "overview" && <div className="lw-grid"><div className="fgrid">{fields.map(([lab, key, val]) => { const isMiss = miss.includes(lab) || (ws.hygiene.some((h) => h.key === key) && !val && ["followup", "negotiation", "closing"].includes(l.bucket)); return (
        <div key={key} className={`fld ${isMiss ? "miss" : ""}`}><label>{lab}{isMiss ? " · missing" : ""}</label><input defaultValue={val} readOnly={!ctx.canEdit || key === "no"} placeholder={isMiss ? "Needed from follow-up" : "—"} onBlur={(e) => { if (e.target.value !== val) save(key, e.target.value, key === "email" ? { email: e.target.value } : key === "company_name" ? { company: e.target.value } : { custom: { ...l.custom, [key]: e.target.value } }); }} /></div>); })}</div>
        <div className="lw-rail"><div className="tile" style={toneStyle(b.tone)}><span className="tl1"><Icon n="fire" s="s" /> Priority stage</span><span className="tv">{b.label}</span><span className="ts">Focus score {priorityScore(l)} · {l.stage}</span></div>
          <div className="tile" style={toneStyle("aqua")}><span className="tl1"><Icon n="spark" s="s" /> AI read</span><span className="tv">{winProb(l)}% win</span><span className="ts">{nextAction(l)}</span></div>
          <div className="tile" style={toneStyle(miss.length ? "butter" : "mint")}><span className="tl1"><Icon n="db" s="s" /> Data hygiene</span><span className="tv">{miss.length ? `${miss.length} empty` : "Complete"}</span><span className="ts">{miss.join(", ") || "All key fields filled"}</span></div>
          <div className="fld"><label>Next follow-up</label><input type="datetime-local" disabled={!ctx.canEdit} defaultValue={l.nextFollowUp ? new Date(l.nextFollowUp).toISOString().slice(0, 16) : ""} onBlur={(e) => e.target.value && save("nextFollowUp", new Date(e.target.value).toISOString(), { nextFollowUp: new Date(e.target.value).toISOString() })} /></div>
          <div className="fld"><label>Sales person</label><select disabled={!ctx.canEdit} defaultValue={l.owner ?? ""} onChange={(e) => save("owner", e.target.value, { owner: e.target.value })}><option value="">Unassigned</option>{ownerOpts(ws).map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select></div></div></div>}
      {tab === "products" && <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>{others.map((o) => { const pd = ws.products.find((p) => p.code === o.product); return <div key={o.id} className="panel"><div className="panel-h"><Pill tone="slate">{o.product}</Pill><span style={{ color: "var(--muted)", fontWeight: 400 }}>{pd?.name}</span><span style={{ flex: 1 }} />{o.resolution && <Pill tone={BUCKET[o.bucket].tone}>{o.resolution}</Pill>}<span style={{ color: "var(--muted)", fontWeight: 400 }}>{personName(ws, o.owner)}</span></div>
        <div style={{ display: "flex", gap: 6, padding: 12, flexWrap: "wrap" }}>{(pd?.stages ?? []).map((s, i) => { const cur = pd!.stages.findIndex((x) => x.name === o.stage); return <span key={s.id} className="pill" style={{ ...toneStyle(i === cur ? "mint" : i < cur ? "sage" : "slate"), padding: "5px 12px" }}>{i < cur ? "✓ " : i === cur ? "● " : ""}{s.name}</span>; })}</div></div>; })}</div>}
      {(tab === "activity" || tab === "notes") && <div className="tl">{tab === "notes" && ctx.canEdit && <div style={{ display: "flex", gap: 8, marginBottom: 10 }}><textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note…" style={{ flex: 1, height: 70, border: "1px solid var(--line)", borderRadius: 9, padding: 10 }} /><button className="btn red" onClick={async () => { const r = await v2AddNote({ leadId: l.leadId, assignmentId: l.id }, note); toast(r.message); if (r.ok) { setNote(""); setTab("activity"); } }}>Save note</button></div>}
        {acts == null ? <div className="empty">Loading…</div> : acts.filter((a) => tab === "activity" || a.activity_type === "note").map((a) => <div key={a.id} className="tli"><span className="tdot" style={{ background: TONES[a.activity_type === "call" ? "sky" : a.activity_type === "note" ? "peach" : "slate"].mk }} /><div><b>{a.activity_type}{a.note ? ` · ${a.note}` : ""}</b><div style={{ color: "var(--muted)", fontSize: 11.5 }}>{fdt(a.created_at)} · {a.actor}{a.follow_up_at ? ` · follow-up ${fdate(a.follow_up_at)}` : ""}</div></div></div>)}{acts && !acts.length && <div className="empty">No activity yet.</div>}</div>}
      {tab === "calls" && <div style={{ padding: 12 }}><table className="t"><thead><tr><th>Date</th><th>Direction</th><th>Status</th><th>Duration</th></tr></thead><tbody>{calls.map((c, i) => <tr key={i}><td>{fdt(c.t)}</td><td>{c.out ? "Outgoing" : "Incoming"}</td><td><Pill tone={c.c ? "mint" : "rose"}>{c.c ? "Connected" : "Not connected"}</Pill></td><td>{c.d ? Math.round(c.d / 60) + " min" : "—"}</td></tr>)}</tbody></table>{!calls.length && <div className="empty">No calls in the last 60 days.</div>}</div>}
      {tab === "meetings" && <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>{meets.map((m, i) => <div key={i} className="panel" style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 10 }}><Pill tone={m.upcoming ? "sky" : "mint"}>{m.upcoming ? "Upcoming" : "Done"}</Pill><b>{m.kind}</b><span>{fdt(m.t)}</span><span style={{ color: "var(--muted)" }}>{personName(ws, m.u)}</span></div>)}{!meets.length && <div className="empty">No meetings. Schedule Zoom / Google Meet from the classic lead view.</div>}</div>}
      {tab === "ai" && <div style={{ padding: 14, display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(260px,1fr))", gap: 10 }}>{([["Win probability", winProb(l) + "%", "mint", "Stage, recency and connects"], ["Next best action", nextAction(l), "aqua", "Do this on the next touch"], ["Risk", (daysSince(l.lastCalledAt) ?? 99) > 7 ? `Going cold — ${l.lastCalledAt ? daysSince(l.lastCalledAt) + " days since last call" : "never called"}` : "Low", (daysSince(l.lastCalledAt) ?? 99) > 7 ? "rose" : "sage", "Recency & follow-up discipline"], ["Missing data", miss.join(", ") || "None", miss.length ? "butter" : "mint", "Fill before the next stage"]] as const).map(([t, v, tn, s]) => <div key={t} className="ins" style={{ borderColor: TONES[tn].bd }}><span className="cat" style={{ color: TONES[tn].ink }}><Icon n="spark" s="s" /> {t}</span><h4>{v}</h4><p>{s}</p></div>)}</div>}
    </div>
    {logOpen && <LogCall onClose={() => setLogOpen(false)} onSave={async (resId, fu, n) => { const r = await v2LogCall({ leadId: l.leadId, assignmentId: l.id }, resId, fu, n); toast(r.message); if (r.ok) { const x = ws.resolutions.find((q) => q.id === resId); ctx.patchRows([l.id], { resolutionId: resId, resolution: x?.name ?? null, bucket: x?.bucket ?? l.bucket, lastCalledAt: new Date().toISOString(), nextFollowUp: fu || l.nextFollowUp }); setLogOpen(false); } }} />}
  </Win>;
}
function LogCall({ onClose, onSave }: { onClose: () => void; onSave: (resolutionId: string, followUpAt: string, note: string) => void }) {
  const { ws } = useCrm(); const [res, setRes] = useState(""); const [fu, setFu] = useState(""); const [n, setN] = useState("");
  return <Win small title="Log call" onClose={onClose}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
    <div className="lbl">Resolution</div><div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{ws.resolutions.map((r) => <button key={r.id} className="pill" style={{ ...toneStyle(BUCKET[r.bucket].tone), padding: "5px 10px", outline: res === r.id ? "2px solid var(--ink)" : "none" }} onClick={() => setRes(r.id)}>{r.name}</button>)}</div>
    <div className="fld"><label>Next follow-up</label><input type="datetime-local" value={fu} onChange={(e) => setFu(e.target.value)} /></div><div className="fld"><label>Note</label><input value={n} onChange={(e) => setN(e.target.value)} placeholder="What happened?" /></div>
    <button className="btn red" disabled={!res} onClick={() => onSave(res, fu ? new Date(fu).toISOString() : "", n)}>Save</button></div></Win>;
}
````

### C.22 `components/crm2/dashboards.tsx`

````tsx
"use client";
// Altus CRM v2 — every dashboard. Same Workspace rows, same metrics, one panel at a time (no scrolling).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BUCKET, PERIODS, TONES, type Tone } from "@/app/lib/crm2/config";
import * as M from "@/app/lib/crm2/metrics";
import type { LeadRow } from "@/app/lib/crm2/types";
import { useCrm, type Ctx } from "./context";
import { DataTable, ShareWhatsApp, type Col } from "./DataTable";
import { Bars, Donut, Gap, HStack, Legend, PctBar, Spark, type Series } from "./charts";
import { hiddenWithCustom, leadBulk, leadCard, leadCols, leadEditor, leadTone } from "./leads";
import { Avatar, Icon, Pill, Tiles, Win, fdate, fdt, fmt, money, toneStyle, useToast } from "./ui";

type R = Record<string, unknown> & { id: string };
export type DX = { ctx: Ctx; users: string[]; leads: LeadRow[]; days: number; periodLabel: string; listWin: (title: string, rows: LeadRow[]) => void; goDash: (id: string) => void };
const Panel = ({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) => <div className="panel" style={{ minHeight: 0 }}><div className="panel-h"><span className="lbl">{title}</span>{extra}</div><div style={{ padding: "8px 10px", overflow: "auto", flex: 1 }}>{children}</div></div>;
const Split = ({ l, r, lw = "36%" }: { l: ReactNode; r: ReactNode; lw?: string }) => <div className="dsplit" style={{ display: "grid", gridTemplateColumns: `${lw} 1fr`, gap: 10, flex: 1, minHeight: 0 }}>{l}{r}</div>;
const S = (pairs: [string, Tone][]): Series[] => pairs.map(([n, tone]) => ({ n, tone }));
const person = (k = "person"): Col<R> => ({ k, label: "Person", group: false, render: (r) => <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Avatar name={String(r[k])} /><b>{String(r[k])}</b></span> });
const num = (k: string, label: string, render?: (r: R) => ReactNode): Col<R> => ({ k, label, num: true, group: false, val: (r) => Number(r[k]), render });

function LeadList({ id, rows, title, group, sort, hideExtra = [] }: { id: string; rows: LeadRow[]; title?: string; group?: string; sort?: { k: string; dir: 1 | -1 }; hideExtra?: string[] }) {
  const ctx = useCrm(); const toast = useToast(); const [wa, setWa] = useState<LeadRow[] | null>(null);
  const cols = useMemo(() => leadCols(ctx.ws, ctx.canEdit), [ctx.ws, ctx.canEdit]);
  return <><DataTable<LeadRow> id={id} rows={rows} cols={cols} title={title} hidden={[...hiddenWithCustom(ctx.ws), ...hideExtra]} group={group ?? null} sort={sort ?? null} frozen={1} views={["table", "kanban", "cards", "calendar"]}
    kanban={{ key: (r) => r.bucket, cols: Object.values(BUCKET).map((b) => ({ k: b.key, label: b.label, tone: b.tone })) }} calendarKey={(r) => r.nextFollowUp} rowTone={leadTone}
    onOpen={(r, list) => ctx.openLead(r, list)} onEdit={leadEditor(ctx, toast)} bulk={leadBulk(ctx, toast, setWa)} dupeKey={(r) => r.phone} exportName={title ?? "Leads"} card={leadCard(ctx.ws)} minHeight={280} />
    {wa && <ShareWhatsApp title="Message" text={wa.map((r) => r.name).join(", ")} onClose={() => setWa(null)} />}</>;
}
export function ListWin({ title, rows, onClose }: { title: string; rows: LeadRow[]; onClose: () => void }) {
  return <Win title={title} onClose={onClose}><div className="win-b" style={{ display: "flex", padding: 10 }}><LeadList id={"win-" + title.slice(0, 20)} rows={rows} title={title} sort={{ k: "score", dir: -1 }} /></div></Win>;
}

const D: Record<string, (x: DX) => ReactNode> = {};
D.hot = (x) => {
  const live = x.leads.filter((l) => ["closing", "negotiation", "followup", "approach"].includes(l.bucket));
  const fc = Math.round(live.filter((l) => l.bucket === "closing").length * 0.72 + live.filter((l) => l.bucket === "negotiation").length * 0.48 + live.filter((l) => l.bucket === "followup").length * 0.1);
  return <><Tiles items={[...(["closing", "negotiation", "followup", "approach"] as const).map((k) => { const ls = live.filter((l) => l.bucket === k); return { label: BUCKET[k].label, value: ls.length, sub: `${ls.filter((l) => (M.daysSince(l.lastCalledAt) ?? 0) > 3).length} not called 3+ days`, tone: BUCKET[k].tone, icon: "fire", onClick: () => x.listWin(`${BUCKET[k].label} leads`, ls) }; }), { label: "Expected closures · 30 d", value: "~" + fc, sub: "Stage-weighted", tone: "sage", icon: "trend" }, { label: "Overdue on hot leads", value: live.filter((l) => l.bucket !== "approach" && l.nextFollowUp && (M.daysSince(l.nextFollowUp) ?? 0) > 0).length, sub: "Clear these first", tone: "rose", icon: "clock" }]} />
    <LeadList id="d-hot" rows={live} group="bucket" sort={{ k: "score", dir: -1 }} hideExtra={["contact", "hyg", "source"]} /></>;
};
D.calling = (x) => {
  const rows = M.callingReport(x.ctx.ws, x.users, x.days); const s = (k: keyof (typeof rows)[number]) => rows.reduce((a, r) => a + Number(r[k]), 0);
  const daily = M.dailyCalls(x.ctx.ws, x.users, Math.max(7, Math.min(30, x.days)));
  return <><Tiles items={[{ label: "Calls", value: fmt(s("calls")), sub: `Target ${fmt(s("target"))}`, tone: "slate", icon: "phone" }, { label: "Connected", value: fmt(s("connected")), sub: `${Math.round((s("connected") / Math.max(1, s("calls"))) * 100)}% connect rate`, tone: "mint", icon: "check" }, { label: "Out / in", value: `${fmt(s("outgoing"))} / ${fmt(s("incoming"))}`, tone: "sky", icon: "phone" }, { label: "Unique leads called", value: fmt(s("unique")), sub: `${fmt(s("assigned"))} assigned in period`, tone: "lav", icon: "users" }, { label: "Talk time", value: Math.round(s("talkMins") / 60) + " h", tone: "sage", icon: "clock" }, { label: "Below call target", value: `${rows.filter((r) => r.calls < r.target).length} / ${rows.length}`, tone: "rose", icon: "flag" }]} />
    <Split l={<Panel title={`Daily calls · last ${daily.length} days`}><Bars data={daily.map((d) => ({ label: fdate(d.day), short: d.day.slice(8), v: [d.connected, d.total - d.connected] }))} series={S([["Connected", "mint"], ["Not connected", "slate"]])} /><Legend series={S([["Connected", "mint"], ["Not connected", "slate"]])} /></Panel>}
      r={<DataTable<R> id="d-call" title={`Per person · ${x.periodLabel}`} exportName={`Calling report ${x.periodLabel}`} rows={rows as unknown as R[]} sort={{ k: "calls", dir: -1 }} frozen={1} onOpen={(r) => x.listWin(`Leads called by ${r.person}`, x.leads.filter((l) => l.owner === r.id && M.inDays(l.lastCalledAt, x.days)))}
        cols={[person(), num("calls", "Calls", (r) => <PctBar a={Number(r.calls)} t={Number(r.target)} tone="butter" />), num("outgoing", "Outgoing"), num("incoming", "Incoming"), num("connected", "Connected"), num("connectRate", "Connect %", (r) => <b style={{ color: Number(r.connectRate) >= 35 ? TONES.mint.ink : TONES.rose.ink }}>{String(r.connectRate)}%</b>), num("unique", "Unique leads"), num("assigned", "Assigned"), num("calledPct", "Assigned & called %", (r) => `${r.calledPct}%`), num("talkMins", "Talk mins"), num("followUps", "Follow-ups set")]} />} /></>;
};
D.ageing = (x) => {
  const ws = x.ctx.ws; const rows = M.ageing(ws, x.users) as R[]; const all = x.leads.filter((l) => l.owner && x.users.includes(l.owner) && !l.lastCalledAt && l.bucket !== "lost" && l.assignedAt); const ser = M.AGE_BANDS.map(([n, , , t]) => ({ n, tone: t }));
  return <><Tiles items={[{ label: "Never called", value: all.length, tone: "lav", icon: "phone", sub: "assigned leads", onClick: () => x.listWin("Never called", all) }, { label: "> 3 days", value: all.filter((l) => (M.daysSince(l.assignedAt) ?? 0) > 3).length, tone: "butter", icon: "clock" }, { label: "> 7 days", value: all.filter((l) => (M.daysSince(l.assignedAt) ?? 0) > 7).length, tone: "peach", icon: "clock" }, { label: "> 15 days", value: all.filter((l) => (M.daysSince(l.assignedAt) ?? 0) > 15).length, tone: "rose", icon: "flag" }, { label: "Follow-up untouched 7+ d", value: rows.reduce((s, r) => s + Number(r.followupStale), 0), tone: "rose", icon: "cal" }]} />
    <Split lw="40%" l={<Panel title="Pending by age · per person"><HStack rows={rows.map((r) => ({ label: String(r.person), v: M.AGE_BANDS.map(([b]) => Number(r[b])) }))} series={ser} /><Legend series={ser} /></Panel>}
      r={<DataTable<R> id="d-age" title="Assigned but never called · days since assignment" exportName="Lead ageing" rows={rows} sort={{ k: "notCalled", dir: -1 }} frozen={1} onOpen={(r) => x.listWin(`Never called · ${r.person}`, all.filter((l) => l.owner === r.id))}
        cols={[person(), ...M.AGE_BANDS.map(([b, , , t]) => num(b, b, (r) => (Number(r[b]) ? <Pill tone={t}>{String(r[b])}</Pill> : <span style={{ color: "var(--faint)" }}>0</span>))), num("notCalled", "Total never called"), num("oldest", "Oldest (days)"), num("followupStale", "Follow-up untouched 7+ d")]} />} /></>;
};
D["follow-ups"] = (x) => {
  const ws = x.ctx.ws; const rows = M.followups(ws, x.users); const fl = x.leads.filter((l) => l.nextFollowUp && (M.daysSince(l.nextFollowUp) ?? 0) >= -7 && l.bucket !== "lost"); const ser = S([["Overdue", "rose"], ["Today", "peach"], ["Tomorrow", "butter"], ["This week", "sky"]]);
  const t = (k: "overdue" | "today" | "tomorrow" | "week" | "total") => rows.reduce((s, r) => s + r[k], 0);
  return <><Tiles items={[{ label: "Overdue", value: t("overdue"), tone: "rose", icon: "flag" }, { label: "Due today", value: t("today"), tone: "peach", icon: "cal" }, { label: "Tomorrow", value: t("tomorrow"), tone: "butter", icon: "cal" }, { label: "Rest of week", value: t("week"), tone: "sky", icon: "cal" }, { label: "Follow-up discipline", value: Math.round(100 - (t("overdue") / Math.max(1, t("total"))) * 100) + "%", tone: "sage", icon: "check", sub: "not overdue" }]} />
    <Split lw="32%" l={<Panel title="Follow-ups per person"><HStack rows={rows.map((r) => ({ label: r.person, v: [r.overdue, r.today, r.tomorrow, r.week] }))} series={ser} /><Legend series={ser} /></Panel>} r={<LeadList id="d-fu" rows={fl} group="nextFollowUp" sort={{ k: "nextFollowUp", dir: 1 }} />} /></>;
};
D.ranking = (x) => {
  const rows = M.ranking(x.ctx.ws, x.users, x.days);
  return <><div className="dgrid" style={{ padding: 0, flex: "none" }}>{rows.slice(0, 3).map((r, i) => <div key={r.id} className="tile" style={{ gridColumn: "span 4", ...toneStyle((["sage", "sky", "peach"] as Tone[])[i]), flexDirection: "row", alignItems: "center", gap: 12 }}><span style={{ fontSize: 24 }}>{["🥇", "🥈", "🥉"][i]}</span><Avatar name={r.person} /><div style={{ flex: 1 }}><b>{r.person}</b><div className="ts">{r.closures} closing · {r.demos} demos · {r.refs} refs · {r.connected} connects</div></div><span className="tv">{r.score}</span></div>)}</div>
    <DataTable<R> id="d-rank" title="Score = 30% closures · 20% demos · 15% connects · 15% references · 10% ambassadors · 10% follow-up discipline" exportName="Sales ranking" rows={rows as unknown as R[]} sort={{ k: "rank", dir: 1 }} frozen={2}
      cols={[num("rank", "#"), person(), num("score", "Score /100", (r) => <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="bar-in" style={{ width: 80 }}><i style={{ width: `${r.score}%`, background: TONES.sage.mk }} /></span><b>{String(r.score)}</b></span>), num("closures", "Closing-stage leads"), num("demos", "Demos", (r) => <PctBar a={Number(r.demos)} t={Number(r.demosT)} />), num("connected", "Connected calls"), num("refs", "References", (r) => <PctBar a={Number(r.refs)} t={Number(r.refsT)} />), num("ambs", "Ambassadors", (r) => <PctBar a={Number(r.ambs)} t={Number(r.ambT)} />), num("discipline", "Follow-up discipline", (r) => `${r.discipline}%`)]} /></>;
};
function Targets(x: DX) {
  const ctx = useCrm(); const isAmb = ctx.role === "ambassador"; const [tab, setTab] = useState(isAmb ? "amb" : "sales");
  const sales = M.targets(ctx.ws, x.users, x.days), amb = M.ambTargets(ctx.ws, x.days, isAmb ? ctx.ws.me : undefined); const sum = (rs: R[], k: string) => rs.reduce((s, r) => s + Number(r[k]), 0);
  const tiles = tab === "sales" ? [["Demos / meetings / pitches", sum(sales, "demos"), sum(sales, "demosT")], ["References", sum(sales, "refs"), sum(sales, "refsT")], ["Ambassadors appointed", sum(sales, "ambs"), sum(sales, "ambT")], ["People on all targets", sales.filter((r) => r.demosGap >= 0 && r.refsGap >= 0 && r.ambGap >= 0).length, sales.length]] as const : [["Ambassador demos", sum(amb, "demos"), sum(amb, "demosT")], ["Ambassador leads", sum(amb, "leads"), sum(amb, "leadsT")], ["On demo target", amb.filter((r) => r.demosGap >= 0).length, amb.length]] as const;
  return <><div className="bar" style={{ flex: "none" }}>{!isAmb && <button className={`stab ${tab === "sales" ? "on" : ""}`} onClick={() => setTab("sales")}><Icon n="trend" s="s" /> Sales team</button>}<button className={`stab ${tab === "amb" ? "on" : ""}`} onClick={() => setTab("amb")}><Icon n="users" s="s" /> Ambassadors</button><span className="sample" style={{ marginLeft: "auto" }}>Weekly targets scaled to {x.periodLabel}</span></div>
    <Tiles items={tiles.map(([l, a, t]) => ({ label: l, value: `${a} / ${t}`, sub: a - t >= 0 ? `+${a - t} surplus` : `${a - t} deficit`, tone: a >= t ? "sage" : "rose", icon: "target" }))} />
    {tab === "sales" ? <DataTable<R> id="d-tg-s" title="Demos 3/wk · References 15/wk · Ambassadors 3/wk" exportName={`Targets ${x.periodLabel}`} rows={sales as unknown as R[]} frozen={1} rowTone={(r) => (Number(r.demosGap) + Number(r.refsGap) + Number(r.ambGap) >= 0 ? "sage" : "rose")}
      cols={[person(), num("demos", "Demos / meetings / pitches", (r) => <PctBar a={Number(r.demos)} t={Number(r.demosT)} />), num("demosGap", "Demo gap", (r) => <Gap g={Number(r.demosGap)} />), num("refs", "References", (r) => <PctBar a={Number(r.refs)} t={Number(r.refsT)} />), num("refsGap", "Reference gap", (r) => <Gap g={Number(r.refsGap)} />), num("ambs", "Ambassadors appointed", (r) => <PctBar a={Number(r.ambs)} t={Number(r.ambT)} />), num("ambGap", "Ambassador gap", (r) => <Gap g={Number(r.ambGap)} />)]} />
      : <DataTable<R> id="d-tg-a" title="Ambassadors · Demos 3/wk · Leads 10/wk" exportName="Ambassador targets" rows={amb as unknown as R[]} frozen={1} rowTone={(r) => (Number(r.demosGap) + Number(r.leadsGap) >= 0 ? "sage" : "rose")}
        cols={[person(), num("demos", "Demos / meetings / pitches", (r) => <PctBar a={Number(r.demos)} t={Number(r.demosT)} />), num("demosGap", "Demo gap", (r) => <Gap g={Number(r.demosGap)} />), num("leads", "Leads added", (r) => <PctBar a={Number(r.leads)} t={Number(r.leadsT)} />), num("leadsGap", "Lead gap", (r) => <Gap g={Number(r.leadsGap)} />)]} />}</>;
}
D.targets = (x) => <Targets {...x} />;
const Inflow = (kind: "amb" | "sales") => function InflowDash(x: DX) {
  const ws = x.ctx.ws; const ids = kind === "amb" ? M.ambassadorIds(ws) : x.users; const rows = M.inflow(ws, kind, ids, x.days) as R[]; const s = (k: string) => rows.reduce((a, r) => a + Number(r[k]), 0);
  return <><Tiles items={[{ label: "Today", value: s("d1"), tone: "lav", icon: "plus" }, { label: "3 days", value: s("d3"), tone: "lav" }, { label: "7 days", value: s("d7"), tone: "lav" }, { label: "30 days", value: s("d30"), tone: "lav" }, { label: kind === "amb" ? "Ambassadors with 0 in 7 d" : "People with 0 in 3 d", value: rows.filter((r) => !Number(kind === "amb" ? r.d7 : r.d3)).length, tone: "rose", icon: "flag" }, { label: "Selected period", value: s("range"), sub: x.periodLabel, tone: "slate" }]} />
    <DataTable<R> id={"d-in-" + kind} title={kind === "amb" ? "New leads added by each ambassador" : "Leads added / assigned to each sales person"} exportName={kind === "amb" ? "Ambassador inflow" : "Assignments"} rows={rows} frozen={1} sort={{ k: "d7", dir: -1 }} rowTone={(r) => (Number(r.d7) ? "lav" : "rose")}
      cols={[person(), ...M.INFLOW_DAYS.map((d) => num("d" + d, d === 1 ? "Today" : `${d} days`, (r) => (Number(r["d" + d]) ? <b>{String(r["d" + d])}</b> : <span style={{ color: TONES.rose.ink }}>0</span>))), num("range", `Selected (${x.periodLabel})`, (r) => <Pill tone="lav">{String(r.range)}</Pill>), { k: "spark", label: "Last 14 days", group: false, val: (r) => (r.spark as number[]).reduce((a, b) => a + b, 0), render: (r) => <Spark v={r.spark as number[]} /> }]} /></>;
};
const AmbInflow = Inflow("amb"), SalesInflow = Inflow("sales");
D["ambassador-inflow"] = (x) => <AmbInflow {...x} />;
D.assignments = (x) => <SalesInflow {...x} />;
D.hygiene = (x) => {
  const ws = x.ctx.ws; const rows = M.hygiene(ws, x.leads); const drill = x.leads.filter((l) => ["followup", "negotiation", "closing"].includes(l.bucket) && M.missingFields(ws, l).length);
  const mx = Math.max(0.01, ...rows.flatMap((r) => ws.hygiene.map((h) => Number(r[h.key]) / Math.max(1, Number(r.leads)))));
  return <><Tiles items={[...rows.map((r) => ({ label: String(r.stage), value: `${r.complete}%`, sub: `${r.empty} empty · ${r.leads} leads`, tone: (Number(r.complete) > 75 ? "mint" : Number(r.complete) > 55 ? "butter" : "rose") as Tone, icon: "db" }))]} />
    <div className="panel" style={{ flex: "none", maxHeight: 210 }}><div style={{ overflow: "auto" }}><table className="t heat" style={{ width: "100%" }}><thead><tr><th>Stage (from follow-up on)</th><th className="num">Leads</th><th className="num">Complete</th>{ws.hygiene.map((h) => <th key={h.key} className="num">{h.label}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={String(r.bucket)}><td><Pill tone={BUCKET[r.bucket as keyof typeof BUCKET].tone}>{String(r.stage)}</Pill></td><td className="num">{String(r.leads)}</td><td className="num"><b>{String(r.complete)}%</b></td>{ws.hygiene.map((h) => { const v = Number(r[h.key]); const p = v / Math.max(1, Number(r.leads)); return <td key={h.key} className="num" title={`${r.stage} · ${h.label} empty: ${v}`} style={{ cursor: "pointer", background: `rgba(217,103,126,${((p / mx) * 0.55).toFixed(2)})` }} onClick={() => x.listWin(`${r.stage} leads missing ${h.label}`, x.leads.filter((l) => l.bucket === r.bucket && !M.fieldValue(l, h.key)))}>{v}</td>; })}</tr>)}</tbody></table></div></div>
    <LeadList id="d-hy" rows={drill} title="Leads with empty fields (only after follow-up starts)" group="owner" sort={{ k: "hyg", dir: -1 }} /></>;
};
D.resolution = (x) => {
  const ws = x.ctx.ws; const rows = M.resolutionReport(ws, x.leads, x.days) as unknown as R[];
  const parts = Object.values(BUCKET).filter((b) => b.key !== "new").map((b) => ({ n: b.label, tone: b.tone, v: rows.filter((r) => r.bucketKey === b.key).reduce((s, r) => s + Number(r.total), 0) }));
  return <Split lw="30%" l={<Panel title="Resolutions by bucket"><Donut parts={parts} sub="LEADS" /></Panel>} r={<DataTable<R> id="d-res" title="Activity resolution overview" exportName="Activity resolution" rows={rows} group="bucket" rowTone={(r) => r.tone as Tone}
    cols={[{ k: "name", label: "Activity resolution", group: false, render: (r) => <Pill tone={r.tone as Tone}>{String(r.name)}</Pill> }, { k: "bucket", label: "Bucket", groupTone: (r) => r.tone as Tone }, num("today", "Today"), num("period", x.periodLabel), num("avg", "Average / day"), num("total", "Total")]} />} />;
};
D.funnel = (x) => {
  const ctx = x.ctx; const prods = ctx.product === "ALL" ? ctx.ws.products : ctx.ws.products.filter((p) => p.code === ctx.product);
  return <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(340px,1fr))", gap: 10, overflow: "auto", flex: 1, alignContent: "start" }}>{prods.map((p) => { const f = M.funnel(ctx.ws, p.code, x.leads); const top = Math.max(1, f[0]?.n ?? 1); return <Panel key={p.id} title={`${p.code} · ${p.name}`}>{f.map((s, i) => <div key={s.stage} style={{ display: "flex", alignItems: "center", gap: 8, margin: "5px 0", fontSize: 11.5 }}><span style={{ width: 130, fontWeight: 700 }}>{s.stage}</span><div style={{ flex: 1, background: "#F4F4F6", borderRadius: 5, height: 18 }}><i title={`${s.stage}: ${s.n}`} style={{ display: "block", height: "100%", width: `${(s.n / top) * 100}%`, background: TONES[(["lav", "sky", "peach", "butter", "mint"] as Tone[])[i % 5]].mk, borderRadius: 5 }} /></div><b style={{ width: 30, textAlign: "right" }}>{s.n}</b><span style={{ width: 40, textAlign: "right", color: "var(--muted)" }}>{i ? Math.round((s.n / Math.max(1, f[i - 1].n)) * 100) + "%" : ""}</span></div>)}</Panel>; })}</div>;
};
D.sources = (x) => {
  const rows = M.sources(x.leads) as unknown as R[];
  return <Split lw="40%" l={<Panel title="Leads vs hot leads by source"><Bars stacked={false} data={rows.map((r) => ({ label: String(r.source), short: String(r.source).split(" ")[0], v: [Number(r.leads), Number(r.hot)] }))} series={S([["Leads", "slate"], ["Hot", "mint"]])} h={220} /><Legend series={S([["Leads", "slate"], ["Hot (negotiation + closing)", "mint"]])} /></Panel>}
    r={<DataTable<R> id="d-src" title="Source quality" exportName="Lead sources" rows={rows} sort={{ k: "conv", dir: -1 }} cols={[{ k: "source", label: "Source", render: (r) => <b>{String(r.source)}</b> }, num("leads", "Leads"), num("connectRate", "Connect %"), num("hot", "In negotiation / closing"), num("won", "Closing"), num("conv", "Conversion %", (r) => <b style={{ color: TONES.mint.ink }}>{String(r.conv)}%</b>), num("lost", "Lost / DND")]} />} />;
};
D.speed = (x) => {
  const rows = M.speedToLead(x.ctx.ws, x.users) as unknown as R[]; const avg = (k: string) => rows.reduce((s, r) => s + Number(r[k]), 0) / Math.max(1, rows.length);
  return <><Tiles items={[{ label: "Team avg to first call", value: avg("avgHrs").toFixed(1) + " h", tone: "butter", icon: "clock" }, { label: "Called within 1 h", value: Math.round(avg("within1h")) + "%", tone: "mint", icon: "check" }, { label: "Never called", value: rows.reduce((s, r) => s + Number(r.never), 0), tone: "rose", icon: "flag" }]} />
    <DataTable<R> id="d-sp" title="Hours from assignment to first call" exportName="Speed to lead" rows={rows} sort={{ k: "avgHrs", dir: 1 }} cols={[person(), num("assigned", "Assigned"), num("called", "Called"), num("never", "Never called"), num("avgHrs", "Avg hours", (r) => <b style={{ color: Number(r.avgHrs) > 12 ? TONES.rose.ink : TONES.mint.ink }}>{String(r.avgHrs)} h</b>), num("within1h", "Within 1 h", (r) => `${r.within1h}%`), num("within24h", "Within 24 h", (r) => `${r.within24h}%`)]} /></>;
};
D["best-time"] = (x) => {
  const ws = x.ctx.ws; const g = M.hourHeat(ws, x.users, Math.max(30, x.days)); const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], hrs = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
  return <Panel title="Connect rate by weekday × hour (last 30+ days)"><table className="heat" style={{ borderCollapse: "separate", borderSpacing: 3, margin: "auto" }}><tbody><tr><td />{hrs.map((h) => <td key={h} style={{ fontWeight: 700, color: "var(--muted)" }}>{h > 12 ? `${h - 12}p` : `${h}a`}</td>)}</tr>{days.map((dn, i) => <tr key={dn}><td style={{ fontWeight: 700, color: "var(--muted)", width: 40 }}>{dn}</td>{hrs.map((h) => { const c = g[`${i + 1}-${h}`] ?? { n: 0, c: 0 }; const r = c.n ? c.c / c.n : 0; return <td key={h} title={`${dn} ${h}:00 · ${c.n} calls · ${Math.round(r * 100)}% connected`} style={{ background: `rgba(63,167,122,${(r * 1.4).toFixed(2)})`, width: 54, height: 30, textAlign: "center", borderRadius: 4 }}>{Math.round(r * 100)}%</td>; })}</tr>)}</tbody></table><Legend series={[{ n: "Darker = more calls connect", tone: "mint" }]} /></Panel>;
};
D.meetings = (x) => {
  const ctx = x.ctx; const ev = ctx.ws.meetings.filter((e) => (ctx.role === "ambassador" ? e.u === ctx.ws.me : x.users.includes(e.u) || M.ambassadorIds(ctx.ws).includes(e.u)) && (e.upcoming || M.inDays(e.t, x.days))).map((e, i) => ({ id: "e" + i, ...e, person: M.personName(ctx.ws, e.u), lead: ctx.ws.rows.find((r) => r.leadId === e.leadId)?.name ?? "—", status: e.upcoming ? "Upcoming" : "Done" })) as unknown as R[];
  return <><Tiles items={[{ label: "Done in period", value: ev.filter((e) => !e.upcoming).length, tone: "sky", icon: "video" }, { label: "Upcoming", value: ev.filter((e) => e.upcoming).length, tone: "slate", icon: "cal" }, { label: "Zoom", value: ev.filter((e) => e.kind === "Zoom").length, tone: "lav" }, { label: "Google Meet", value: ev.filter((e) => e.kind === "Google Meet").length, tone: "peach" }]} />
    <DataTable<R> id="d-ev" title="Demos, meetings & pitches" exportName="Meetings" rows={ev} group="status" views={["table", "calendar"]} calendarKey={(r) => String(r.t)} rowTone={(r) => (r.upcoming ? "sky" : "mint")} onOpen={(r) => { const l = ctx.ws.rows.find((q) => q.leadId === r.leadId); if (l) ctx.openLead(l); }}
      cols={[{ k: "t", label: "When", render: (r) => fdt(String(r.t)), groupVal: (r) => fdate(String(r.t)) }, { k: "kind", label: "Via" }, { k: "status", label: "Status", render: (r) => <Pill tone={r.upcoming ? "sky" : "mint"}>{String(r.status)}</Pill> }, { k: "person", label: "By" }, { k: "lead", label: "Lead" }]} /></>;
};
D["ambassador-performance"] = (x) => {
  const ws = x.ctx.ws; const rows = M.ambassadorIds(ws).map((id) => { const own = ws.rows.filter((r) => r.ambassador === id); return { id, person: M.personName(ws, id), leads: ws.ambLeads.filter((e) => e.u === id && M.inDays(e.t, x.days)).length, demos: ws.meetings.filter((m) => m.u === id && !m.upcoming && M.inDays(m.t, x.days)).length, hot: own.filter((r) => r.bucket === "closing" || r.bucket === "negotiation").length, closing: own.filter((r) => r.bucket === "closing").length, total: own.length }; }) as unknown as R[];
  return <DataTable<R> id="d-ap" title={`Ambassador performance · ${x.periodLabel}`} exportName="Ambassador performance" rows={rows} sort={{ k: "leads", dir: -1 }} cols={[person(), num("leads", "Leads added"), num("demos", "Demos"), num("hot", "Leads in negotiation / closing"), num("closing", "Closing"), num("total", "All their leads")]} />;
};
D.lost = (x) => {
  const ws = x.ctx.ws; const lost = x.leads.filter((l) => l.bucket === "lost"); const rs = M.lostReasons(ws, x.leads);
  return <Split lw="34%" l={<Panel title="Why we lose"><Donut parts={rs.map((r, i) => ({ n: r.reason, v: r.n, tone: (["rose", "peach", "butter", "lav", "slate", "sky", "sage"] as Tone[])[i % 7] }))} sub="LOST / DND" /></Panel>} r={<LeadList id="d-lost" rows={lost} group="resolution" />} />;
};
D["my-day"] = (x) => {
  const ctx = x.ctx; const users = ctx.role === "sales_manager" ? x.users : [ctx.ws.me]; const today = M.callingReport(ctx.ws, users, 1);
  const calls = today.reduce((s, r) => s + r.calls, 0), conn = today.reduce((s, r) => s + r.connected, 0), tgt = today.reduce((s, r) => s + r.target, 0);
  const mine = x.leads.filter((l) => l.owner && users.includes(l.owner)); const due = mine.filter((l) => l.nextFollowUp && M.daysSince(l.nextFollowUp) === 0), over = mine.filter((l) => l.bucket !== "lost" && l.nextFollowUp && (M.daysSince(l.nextFollowUp) ?? 0) > 0);
  const tg = M.targets(ctx.ws, users, 7); const list = mine.filter((l) => l.bucket !== "lost").sort((a, b) => M.priorityScore(b) - M.priorityScore(a)).slice(0, 150);
  return <><Tiles items={[{ label: "Calls today", value: `${calls} / ${tgt}`, sub: "target", tone: calls >= tgt ? "sage" : "rose", icon: "phone" }, { label: "Connected", value: conn, tone: "mint", icon: "check" }, { label: "Follow-ups due today", value: due.length, tone: "peach", icon: "cal", onClick: () => x.listWin("Due today", due) }, { label: "Overdue", value: over.length, tone: "rose", icon: "flag", onClick: () => x.listWin("Overdue follow-ups", over) }, { label: "Closing + negotiation", value: mine.filter((l) => l.bucket === "closing" || l.bucket === "negotiation").length, tone: "butter", icon: "fire" }, { label: "Demos this week", value: `${tg.reduce((s, r) => s + r.demos, 0)} / ${tg.reduce((s, r) => s + r.demosT, 0)}`, tone: "sky", icon: "video" }]} />
    <LeadList id="d-my" rows={list} title="Today's call list — highest focus score first" hideExtra={["hyg", "source", "product"]} /></>;
};
D["my-ambassador"] = (x) => {
  const ctx = x.ctx; const t = M.ambTargets(ctx.ws, 7, ctx.ws.me)[0]; const mine = ctx.ws.rows.filter((r) => r.ambassador === ctx.ws.me);
  return <><Tiles items={t ? [{ label: "Leads this week", value: `${t.leads} / ${t.leadsT}`, sub: t.leadsGap >= 0 ? `+${t.leadsGap} surplus` : `${t.leadsGap} deficit`, tone: t.leadsGap >= 0 ? "sage" : "rose", icon: "plus" }, { label: "Demos this week", value: `${t.demos} / ${t.demosT}`, sub: t.demosGap >= 0 ? `+${t.demosGap} surplus` : `${t.demosGap} deficit`, tone: t.demosGap >= 0 ? "sage" : "rose", icon: "video" }, { label: "In negotiation / closing", value: mine.filter((r) => r.bucket === "closing" || r.bucket === "negotiation").length, tone: "mint", icon: "fire" }, { label: "All my leads", value: mine.length, tone: "slate", icon: "list" }] : []} />
    <LeadList id="d-ma" rows={mine} title="Leads I have introduced" hideExtra={["contact", "hyg", "win"]} /></>;
};
D.ai = (x) => <AiDash {...x} />;

function AiDash(x: DX) {
  const ctx = useCrm(); const toast = useToast(); const rules = useMemo(() => M.insights(ctx.ws, x.leads, x.users), [ctx.ws, x.leads, x.users]);
  const [ai, setAi] = useState<{ brief?: string; insights?: { cat: string; sev: string; title: string; body: string }[]; source?: string } | null>(null);
  const [today] = useState(() => fdate(new Date()));
  const [cat, setCat] = useState("All"); const [q, setQ] = useState(""); const [answer, setAnswer] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const top = useMemo(() => x.leads.filter((l) => l.bucket !== "lost").sort((a, b) => M.priorityScore(b) - M.priorityScore(a)).slice(0, 50).map((l) => ({ name: l.name, company: l.company, product: l.product, stage: l.stage, bucket: l.bucket, resolution: l.resolution, owner: M.personName(ctx.ws, l.owner), lastCalledDays: M.daysSince(l.lastCalledAt), followUpInDays: l.nextFollowUp ? -(M.daysSince(l.nextFollowUp) ?? 0) : null, missing: M.missingFields(ctx.ws, l) })), [x.leads, ctx.ws]);
  const payload = (question?: string) => ({ role: ctx.role, product: ctx.product, period: x.periodLabel, facts: rules.map((r) => ({ cat: r.cat, title: r.title, body: r.body, metric: r.metric })), leads: top, question });
  useEffect(() => { fetch("/api/crm2/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload()) }).then((r) => r.json()).then(setAi).catch(() => setAi({ source: "rules" })); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.product, x.periodLabel]);
  const cards = ai?.insights?.length ? ai.insights.map((i) => ({ ...i, tone: (i.sev === "high" ? "rose" : i.sev === "med" ? "butter" : "sky") as Tone, metric: "", action: undefined as undefined | (typeof rules)[number]["action"] })) : rules;
  const cats = ["All", ...new Set(cards.map((c) => c.cat))];
  const act = (a?: (typeof rules)[number]["action"]) => { if (!a) return; if (a.dash) return x.goDash(a.dash); const f = a.filter; const rows = x.leads.filter((l) => (f === "closing" || f === "negotiation" ? l.bucket === f : f === "overdue" ? l.bucket !== "lost" && l.nextFollowUp && (M.daysSince(l.nextFollowUp) ?? 0) > 0 : !!l.owner && !l.lastCalledAt && (M.daysSince(l.assignedAt) ?? 0) > 3)); x.listWin(a.label, rows); };
  return <><div className="ins" style={{ borderColor: TONES.aqua.bd, background: TONES.aqua.bg, flex: "none" }}><span className="cat" style={{ color: TONES.aqua.ink }}><Icon n="spark" s="s" /> Daily brief · {today} · {ai?.source === "claude" ? "Claude" : "Rule engine (add ANTHROPIC_API_KEY for Claude)"}</span>
    <p style={{ fontSize: 13 }}>{ai?.brief ?? `${rules[0]?.title}. ${rules[2]?.title} — ${rules[2]?.body} ${rules[4]?.title}.`}</p>
    <div className="act"><div className="lsearch" style={{ flex: 1, width: "auto", background: "#fff" }}><Icon n="spark" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about your pipeline… e.g. “Which BSS leads can close this week?”" /></div>
      <button className="btn red sm" disabled={busy || !q} onClick={async () => { setBusy(true); const r = await fetch("/api/crm2/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload(q)) }).then((x) => x.json()).catch(() => ({})); setBusy(false); if (r.answer) setAnswer(r.answer); else toast("Add ANTHROPIC_API_KEY to enable Ask AI"); }}><Icon n="send" s="s" /> {busy ? "Thinking…" : "Ask AI"}</button></div></div>
    {answer && <Win small title={<><Icon n="spark" /> AI answer</>} onClose={() => setAnswer(null)}><div className="win-b" style={{ padding: 16, whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{answer}</div></Win>}
    <div className="bar" style={{ flex: "none" }}>{cats.map((c) => <button key={c} className={`stab ${cat === c ? "on" : ""}`} onClick={() => setCat(c)}>{c}</button>)}</div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(300px,1fr))", gap: 10, overflow: "auto", flex: 1, alignContent: "start" }}>{cards.filter((c) => cat === "All" || c.cat === cat).map((c, i) => { const t = TONES[c.tone]; const sevT: Tone = c.sev === "high" ? "rose" : c.sev === "med" ? "butter" : "slate"; return (
      <div key={i} className="ins" style={{ borderColor: t.bd }}><span className="cat" style={{ color: t.ink }}><span style={{ width: 8, height: 8, borderRadius: 3, background: t.mk }} />{c.cat}<span className="sev" style={toneStyle(sevT)}>{c.sev === "high" ? "Act today" : c.sev === "med" ? "This week" : "Watch"}</span></span>
        <div style={{ display: "flex", gap: 10 }}><h4 style={{ flex: 1 }}>{c.title}</h4>{c.metric !== "" && <b style={{ fontSize: 20, color: t.ink }}>{String(c.metric)}</b>}</div><p>{c.body}</p>{c.action && <div className="act"><button className="btn sm" onClick={() => act(c.action)}><Icon n="chevr" s="s" /> {c.action.label}</button></div>}</div>); })}</div></>;
}

// Each dashboard renders as its own component (key = id) so hooks never mix between dashboards.
export function DashboardBody({ id, x }: { id: string; x: DX }) { const F = D[id]; return F ? <F key={id} {...x} /> : <div className="empty">Dashboard not found</div>; }
export { LeadList, money, PERIODS };
````

### C.23 `components/crm2/pages.tsx`

````tsx
"use client";
// Sidebars per module + every page. Table pages = filter bar → KPI chips → table (≈80% of the screen).
import { useMemo, useState, type ReactNode } from "react";
import { BUCKETS, BUCKET, TONES, dashesFor, type BucketKey, type Tone } from "@/app/lib/crm2/config";
import * as M from "@/app/lib/crm2/metrics";
import type { LeadRow } from "@/app/lib/crm2/types";
import { v2SaveBucket, v2SaveHygieneRule, v2SaveTarget } from "@/app/crm/actions";
import { useCrm, type Ctx } from "./context";
import { DataTable, ShareWhatsApp, type Col } from "./DataTable";
import { FilterBar, KpiBar } from "./bars";
import { applyFilters, hiddenWithCustom, leadBulk, leadCard, leadCols, leadEditor, leadFilters, leadKpis, leadTone, type FilterDef, type FilterState, type Kpi } from "./leads";
import { Avatar, Icon, Pill, fdt, toneStyle, useToast } from "./ui";

export type NavItem = { id: string; label: string; icon?: string; cnt?: number; group?: string };
export function sidebar(ctx: Ctx, mod: string): NavItem[] {
  const { ws } = ctx; const isAdmin = ws.roles.includes("admin"); const isMgr = isAdmin || ws.roles.includes("sales_manager");
  const live = ws.rows.filter(M.isLive);
  if (mod === "dashboards") return dashesFor(ws.roles).map((d) => ({ id: d.id, label: d.label, icon: d.icon }));
  if (mod === "sales") return [
    { id: "leads", label: isMgr ? "Leads Master" : "My Leads", icon: "list", cnt: live.length },
    ...(isMgr ? [{ id: "team", label: "Team Leads", icon: "users" }] : []),
    { id: "uncategorized", label: "Uncategorized", icon: "layers", cnt: ws.rows.filter((r) => r.product === "UNCATEGORIZED").length },
    { id: "follow-ups", label: "Follow-ups", icon: "cal", cnt: live.filter((r) => r.nextFollowUp && (M.daysSince(r.nextFollowUp) ?? 0) >= 0).length },
    { id: "product-ALL", label: "All products", icon: "cards", group: "Products", cnt: live.length },
    ...ws.products.map((p) => ({ id: "product-" + p.code, label: p.code, group: "Products", cnt: live.filter((r) => r.product === p.code).length })),
    { id: "dnd", label: "Do Not Call", icon: "ban", cnt: ws.rows.length - live.length },
    { id: "calls", label: "Call Log", icon: "phone" }, { id: "activity", label: "Activity Report", icon: "list" },
    { id: "classic-templates", label: "Message Templates", icon: "note" },
  ];
  if (mod === "ambassadors") return [{ id: "all", label: "All Ambassadors", icon: "users", cnt: M.ambassadorIds(ws).length }, { id: "leads", label: "Ambassador Leads", icon: "list", cnt: ws.rows.filter((r) => r.ambassador).length }, { id: "targets", label: "Targets & Actuals", icon: "target" }, { id: "classic-ambassadors", label: "Ambassador workspace (classic)", icon: "ext" }];
  if (mod === "admin") return [{ id: "targets", label: "Targets Setup", icon: "target" }, { id: "classic-users", label: "Users", icon: "user" }, { id: "classic-team", label: "Teams", icon: "users" }, { id: "classic-marketplace", label: "CRM Marketplace · API", icon: "key" }];
  if (mod === "control") return [{ id: "buckets", label: "Stage Buckets", icon: "funnel" }, { id: "hygiene", label: "Hygiene Rules", icon: "db" }, { id: "colours", label: "Colour Legend", icon: "palette" }, { id: "classic-leadcfg", label: "Lead Configuration", icon: "sliders" }, { id: "classic-columns", label: "Columns", icon: "cols" }, { id: "classic-products", label: "Products & Stages", icon: "layers" }, { id: "classic-dropdowns", label: "Dropdowns", icon: "list" }, { id: "classic-smtp", label: "Email (SMTP)", icon: "mail" }];
  return [{ id: "overview", label: "Overview", icon: "info" }];
}
const CLASSIC: Record<string, [string, string]> = {
  "classic-templates": ["/dashboard/message-templates", "Message templates"], "classic-ambassadors": ["/dashboard/my-ambassador", "Ambassador workspace"],
  "classic-users": ["/dashboard/users", "Users & roles"], "classic-team": ["/dashboard/team", "Teams"], "classic-marketplace": ["/dashboard/crm-market-place", "CRM Marketplace"],
  "classic-leadcfg": ["/dashboard/lead-settings", "Lead configuration (round robin, distribution, weekly targets)"], "classic-columns": ["/dashboard/lead-settings?tab=columns", "Columns management"],
  "classic-products": ["/dashboard/lead-settings?tab=products", "Products, stages & call resolutions"], "classic-dropdowns": ["/dashboard/lead-settings?tab=stages", "Dropdown management"], "classic-smtp": ["/dashboard/settings", "My email (SMTP) settings"],
};

/* ---------- generic table page ---------- */
function TablePage<T extends { id: string }>({ pid, rows, filters, kpis, table }: { pid: string; rows: T[]; filters: FilterDef<T>[]; kpis?: (rows: T[]) => Kpi<T>[]; table: (rows: T[], q: string) => ReactNode }) {
  const [f, setF] = useState<FilterState>({}); const [q, setQ] = useState(""); const [k, setK] = useState<string | null>(null);
  const after = useMemo(() => applyFilters(rows, filters, f), [rows, filters, f]); const kp = kpis ? kpis(after) : []; const kk = kp.find((x) => x.k === k);
  const shown = kk?.test ? after.filter(kk.test) : after;
  return <><FilterBar defs={filters} rows={rows} state={f} setState={setF} q={q} setQ={setQ} />{kp.length > 0 && <KpiBar kpis={kp} active={k} onPick={setK} />}<div key={pid} style={{ display: "contents" }}>{table(shown, q)}</div></>;
}
function LeadPage({ pid, rows, group, sort, kanbanStages }: { pid: string; rows: LeadRow[]; group?: string; sort?: { k: string; dir: 1 | -1 }; kanbanStages?: string[] }) {
  const ctx = useCrm(); const toast = useToast(); const [wa, setWa] = useState<LeadRow[] | null>(null);
  const cols = useMemo(() => leadCols(ctx.ws, ctx.canEdit), [ctx.ws, ctx.canEdit]); const filters = useMemo(() => leadFilters(ctx.ws), [ctx.ws]);
  const kpis = kanbanStages ? (rs: LeadRow[]): Kpi<LeadRow>[] => [{ k: "all", n: rs.length, label: "Total", tone: "slate" }, ...kanbanStages.map((s, i) => ({ k: "st" + i, n: rs.filter((r) => r.stage === s).length, label: s, tone: (["lav", "sky", "peach", "butter", "mint"] as Tone[])[i % 5], test: (r: LeadRow) => r.stage === s })), { k: "overdue", n: rs.filter((r) => r.nextFollowUp && (M.daysSince(r.nextFollowUp) ?? 0) > 0).length, label: "Overdue follow-ups", tone: "rose", test: (r) => !!r.nextFollowUp && (M.daysSince(r.nextFollowUp) ?? 0) > 0 }] : (rs: LeadRow[]) => leadKpis(ctx.ws, rs);
  const stageCols = kanbanStages?.map((s, i) => ({ k: s, label: s, tone: (["lav", "sky", "peach", "butter", "mint"] as Tone[])[i % 5] }));
  return <><TablePage pid={pid} rows={rows} filters={filters} kpis={kpis} table={(shown, q) => <DataTable<LeadRow> id={pid} rows={shown} q={q} cols={cols} hidden={hiddenWithCustom(ctx.ws)} group={group ?? null} sort={sort ?? null} frozen={2} views={["table", "kanban", "cards", "calendar"]}
    kanban={stageCols ? { key: (r) => r.stage, cols: stageCols, onMove: (r, s) => { const st = ctx.ws.products.find((p) => p.code === r.product)?.stages.find((x) => x.name === s); if (st) leadEditor(ctx, toast)([r], { k: "stageId", label: "Stage" }, st.id).then(() => ctx.patchRows([r.id], { stage: s, stageId: st.id })); } } : { key: (r) => r.bucket, cols: BUCKETS.map((b) => ({ k: b.key, label: b.label, tone: b.tone })) }}
    calendarKey={(r) => r.nextFollowUp} rowTone={leadTone} onOpen={(r, list) => ctx.openLead(r, list)} onEdit={leadEditor(ctx, toast)} bulk={leadBulk(ctx, toast, setWa)} dupeKey={(r) => r.phone} exportName={pid} card={leadCard(ctx.ws)} />} />
    {wa && <ShareWhatsApp title="Message to selected leads" text="" onClose={() => setWa(null)} />}</>;
}

/* ---------- page router ---------- */
export function PageBody({ mod, page }: { mod: string; page: string }) {
  const ctx = useCrm(); const { ws } = ctx; const live = ws.rows.filter(M.isLive);
  if (CLASSIC[page]) { const [href, label] = CLASSIC[page]; return <Center tone="slate" icon="ext" title={label} text="This screen is unchanged and keeps working in the classic CRM (same login, same data)."><a className="btn red" href={href}><Icon n="ext" s="s" /> Open {label}</a></Center>; }
  if (mod === "sales") {
    if (page === "leads") return <LeadPage pid="sales-leads" rows={live.filter((r) => r.product !== "UNCATEGORIZED")} sort={{ k: "score", dir: -1 }} />;
    if (page === "team") return <LeadPage pid="sales-team" rows={live.filter((r) => r.owner)} group="owner" />;
    if (page === "uncategorized") return <LeadPage pid="sales-uncat" rows={ws.rows.filter((r) => r.product === "UNCATEGORIZED")} />;
    if (page === "follow-ups") return <LeadPage pid="sales-fu" rows={live.filter((r) => r.nextFollowUp)} group="nextFollowUp" sort={{ k: "nextFollowUp", dir: 1 }} />;
    if (page.startsWith("product-")) { const code = page.slice(8); const p = ws.products.find((x) => x.code === code); return <LeadPage key={page} pid={"sales-" + page} rows={code === "ALL" ? live : live.filter((r) => r.product === code)} kanbanStages={p?.stages.map((s) => s.name)} />; }
    if (page === "dnd") return <LeadPage pid="sales-dnd" rows={ws.rows.filter((r) => !M.isLive(r))} group="resolution" />;
    if (page === "calls") return <CallLog />;
    if (page === "activity") return null; // rendered as the Activity Resolution dashboard by the shell
  }
  if (mod === "ambassadors") {
    if (page === "all") return <AmbassadorTable />;
    if (page === "leads") return <LeadPage pid="amb-leads" rows={ws.rows.filter((r) => r.ambassador)} group="ambassador" />;
  }
  if (mod === "admin" && page === "targets") return <TargetsSetup />;
  if (mod === "control" && page === "buckets") return <BucketsPage />;
  if (mod === "control" && page === "hygiene") return <HygienePage />;
  if (mod === "control" && page === "colours") return <ColoursPage />;
  return <Center tone="lav" icon="info" title="Coming soon" text="This module's slot is reserved in the top bar, so the layout will not change when it ships." />;
}
const Center = ({ tone, icon, title, text, children }: { tone: Tone; icon: string; title: string; text: string; children?: ReactNode }) => <div className="soonbox"><div className="tile" style={{ ...toneStyle(tone), padding: 28, alignItems: "center", gap: 10, textAlign: "center" }}><Icon n={icon} s="l" /><span className="tv">{title}</span><span className="ts">{text}</span>{children}</div></div>;

type CallRow = { id: string; t: string; u: string; person: string; out: string; c: string; d: number; lead: string; product: string };
function CallLog() {
  const ctx = useCrm(); const { ws } = ctx;
  const rows: CallRow[] = useMemo(() => { const byA = new Map(ws.rows.map((r) => [r.id, r])); return ws.calls.slice(0, 5000).map((c, i) => { const l = c.a ? byA.get(c.a) : undefined; return { id: "c" + i, t: c.t, u: c.u, person: M.personName(ws, c.u), out: c.out ? "Outgoing" : "Incoming", c: c.c ? "Connected" : "Not connected", d: c.d, lead: l?.name ?? "—", product: l?.product ?? "—" }; }); }, [ws]);
  const filters: FilterDef<CallRow>[] = [{ k: "t", label: "Call date", icon: "cal", get: (r) => r.t, period: true }, { k: "u", label: "Sales person", icon: "user", get: (r) => r.person, opts: (rs) => [...new Set(rs.map((r) => r.person))].sort().map((v) => ({ v, l: v })) }, { k: "dir", label: "Direction", icon: "phone", get: (r) => r.out, opts: () => [{ v: "Outgoing", l: "Outgoing" }, { v: "Incoming", l: "Incoming" }] }, { k: "c", label: "Status", icon: "check", get: (r) => r.c, opts: () => [{ v: "Connected", l: "Connected" }, { v: "Not connected", l: "Not connected" }] }, { k: "p", label: "Product", icon: "cards", get: (r) => r.product, opts: (rs) => [...new Set(rs.map((r) => r.product))].sort().map((v) => ({ v, l: v })) }];
  const kpis = (rs: CallRow[]): Kpi<CallRow>[] => [{ k: "all", n: rs.length, label: "Calls", tone: "slate" }, { k: "c", n: rs.filter((r) => r.c === "Connected").length, label: "Connected", tone: "mint", test: (r) => r.c === "Connected" }, { k: "nc", n: rs.filter((r) => r.c !== "Connected").length, label: "Not connected", tone: "rose", test: (r) => r.c !== "Connected" }, { k: "o", n: rs.filter((r) => r.out === "Outgoing").length, label: "Outgoing", tone: "sky", test: (r) => r.out === "Outgoing" }, { k: "m", n: Math.round(rs.reduce((s, r) => s + r.d, 0) / 60), label: "Talk minutes", tone: "sage" }];
  const cols: Col<CallRow>[] = [{ k: "t", label: "Called at", render: (r) => fdt(r.t), groupVal: (r) => r.t.slice(0, 10) }, { k: "person", label: "Sales person" }, { k: "lead", label: "Lead", group: false }, { k: "product", label: "Product" }, { k: "out", label: "Direction" }, { k: "c", label: "Status", render: (r) => <Pill tone={r.c === "Connected" ? "mint" : "rose"}>{r.c}</Pill> }, { k: "d", label: "Duration (s)", num: true, group: false }];
  return <TablePage pid="calls" rows={rows} filters={filters} kpis={kpis} table={(shown, q) => <DataTable<CallRow> id="sales-calls" rows={shown} q={q} cols={cols} group="t" rowTone={(r) => (r.c === "Connected" ? "mint" : "rose")} exportName="Call log" />} />;
}
type AmbRow = { id: string; name: string; leads30: number; leadsAll: number; hot: number; demos30: number; tLeads: number; tDemos: number };
function AmbassadorTable() {
  const { ws } = useCrm();
  const rows: AmbRow[] = M.ambassadorIds(ws).map((id) => { const own = ws.rows.filter((r) => r.ambassador === id); return { id, name: M.personName(ws, id), leads30: ws.ambLeads.filter((e) => e.u === id && M.inDays(e.t, 30)).length, leadsAll: own.length, hot: own.filter((r) => r.bucket === "closing" || r.bucket === "negotiation").length, demos30: ws.meetings.filter((m) => m.u === id && !m.upcoming && M.inDays(m.t, 30)).length, tLeads: ws.targets[id]?.leads ?? 10, tDemos: ws.targets[id]?.demos ?? 3 }; });
  const cols: Col<AmbRow>[] = [{ k: "name", label: "Ambassador", group: false, render: (r) => <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Avatar name={r.name} /><b>{r.name}</b></span> }, { k: "leads30", label: "Leads (30 d)", num: true }, { k: "demos30", label: "Demos (30 d)", num: true }, { k: "hot", label: "Leads in negotiation / closing", num: true }, { k: "leadsAll", label: "All leads", num: true }, { k: "tLeads", label: "Target leads / wk", num: true }, { k: "tDemos", label: "Target demos / wk", num: true }];
  const kpis = (rs: AmbRow[]): Kpi<AmbRow>[] => [{ k: "all", n: rs.length, label: "Ambassadors", tone: "slate" }, { k: "z", n: rs.filter((r) => !r.leads30).length, label: "No leads in 30 d", tone: "rose", test: (r) => !r.leads30 }, { k: "h", n: rs.filter((r) => r.hot).length, label: "With hot leads", tone: "mint", test: (r) => r.hot > 0 }];
  return <TablePage pid="amb" rows={rows} filters={[]} kpis={kpis} table={(shown, q) => <DataTable<AmbRow> id="amb-all" rows={shown} q={q} cols={cols} views={["table", "cards"]} exportName="Ambassadors" frozen={1} />} />;
}
type TRow = { id: string; person: string; kind: string; demos: number; references_per_week: number; ambassadors: number; calls_per_day: number; leads: number };
function TargetsSetup() {
  const { ws } = useCrm(); const toast = useToast(); const [rows, setRows] = useState<TRow[]>(() => ws.people.filter((p) => p.roles.some((r) => r === "sales_executive" || r === "sales_manager" || r === "consultant" || r === "ambassador")).map((p) => { const t = ws.targets[p.id] ?? {}; return { id: p.id, person: p.name, kind: p.roles.includes("ambassador") ? "Ambassador" : "Sales", demos: t.demos ?? 3, references_per_week: t.references ?? 15, ambassadors: t.ambassadors ?? 3, calls_per_day: t.callsPerDay ?? 60, leads: t.leads ?? 10 }; }));
  const n = (k: keyof TRow, label: string): Col<TRow> => ({ k, label, num: true, group: false, edit: { type: "text" } });
  return <DataTable<TRow> id="admin-targets" title="Weekly targets — click a number to edit, or select rows → Change field" rows={rows} group="kind" exportName="Targets" frozen={1}
    cols={[{ k: "person", label: "Person", group: false, render: (r) => <b>{r.person}</b> }, { k: "kind", label: "Type" }, n("demos", "Demos / meetings / pitches per week"), n("references_per_week", "References per week"), n("ambassadors", "Ambassadors appointed per week"), n("calls_per_day", "Calls per day"), n("leads", "Leads added per week")]}
    onEdit={async (rs, col, v) => { const val = Math.max(0, Math.round(Number(v) || 0)); for (const r of rs) { const res = await v2SaveTarget(r.id, { [col.k]: val }); if (!res.ok) return toast(res.message); } setRows((all) => all.map((x) => (rs.some((r) => r.id === x.id) ? { ...x, [col.k]: val } : x))); toast(`Saved for ${rs.length}`); }} />;
}
type BRow = { id: string; name: string; bucket: BucketKey; leads: number };
function BucketsPage() {
  const { ws, patchRows } = useCrm(); const toast = useToast(); const [rows, setRows] = useState<BRow[]>(() => ws.resolutions.map((r) => ({ id: r.id, name: r.name, bucket: r.bucket, leads: ws.rows.filter((x) => x.resolutionId === r.id).length })));
  return <DataTable<BRow> id="ctrl-buckets" title="Which call resolution counts as Closing / Negotiation / Follow-up / Approach / Lost" rows={rows} group="bucket" views={["table", "kanban"]} exportName="Stage buckets"
    kanban={{ key: (r) => r.bucket, cols: BUCKETS.map((b) => ({ k: b.key, label: b.label, tone: b.tone })), onMove: async (r, k) => { const res = await v2SaveBucket(r.id, k); toast(res.message); if (res.ok) setRows((a) => a.map((x) => (x.id === r.id ? { ...x, bucket: k as BucketKey } : x))); } }}
    cols={[{ k: "name", label: "Resolution", group: false, render: (r) => <Pill tone={BUCKET[r.bucket].tone}>{r.name}</Pill> }, { k: "bucket", label: "Bucket", text: (r) => BUCKET[r.bucket].label, groupVal: (r) => BUCKET[r.bucket].label, groupTone: (r) => BUCKET[r.bucket].tone, render: (r) => <Pill tone={BUCKET[r.bucket].tone}>{BUCKET[r.bucket].label}</Pill>, edit: { options: BUCKETS.map((b) => ({ v: b.key, l: b.label, tone: b.tone })) } }, { k: "leads", label: "Leads now", num: true }]}
    onEdit={async (rs, _c, v) => { for (const r of rs) { const res = await v2SaveBucket(r.id, v); if (!res.ok) return toast(res.message); } setRows((a) => a.map((x) => (rs.some((r) => r.id === x.id) ? { ...x, bucket: v as BucketKey } : x))); ws.rows.filter((x) => rs.some((r) => r.id === x.resolutionId)).forEach((x) => patchRows([x.id], { bucket: v as BucketKey })); toast("Saved — dashboards updated"); }} />;
}
type HRow = { id: string; label: string; from: string; weight: number; empty: number };
function HygienePage() {
  const { ws } = useCrm(); const toast = useToast(); const fields = [{ key: "email", label: "Email" }, ...ws.columns.filter((c) => c.source === "custom")];
  const [rows, setRows] = useState<HRow[]>(() => fields.map((f) => { const h = ws.hygiene.find((x) => x.key === f.key); return { id: f.key, label: f.label, from: h ? h.fromBucket : "off", weight: h?.weight ?? 1, empty: ws.rows.filter((r) => ["followup", "negotiation", "closing"].includes(r.bucket) && !M.fieldValue(r, f.key)).length }; }));
  return <DataTable<HRow> id="ctrl-hygiene" title="Fields that must be filled — and from which stage (default: once follow-up starts)" rows={rows} exportName="Hygiene rules"
    cols={[{ k: "label", label: "Field", group: false }, { k: "from", label: "Required from", render: (r) => (r.from === "off" ? <span style={{ color: "var(--faint)" }}>Not tracked</span> : <Pill tone="aqua">{BUCKET[r.from as BucketKey]?.label}</Pill>), edit: { options: [{ v: "off", l: "Not tracked" }, ...(["approach", "followup", "negotiation", "closing"] as BucketKey[]).map((b) => ({ v: b, l: BUCKET[b].label }))] } }, { k: "weight", label: "Importance (1–3)", num: true, edit: { options: [1, 2, 3].map((v) => ({ v: String(v), l: String(v) })) } }, { k: "empty", label: "Leads missing it now", num: true }]}
    onEdit={async (rs, col, v) => { for (const r of rs) { const next = { ...r, [col.k]: col.k === "weight" ? Number(v) : v }; const res = await v2SaveHygieneRule({ field_key: r.id, label: r.label, from_bucket: next.from === "off" ? "followup" : next.from, weight: next.weight, is_active: next.from !== "off" }); if (!res.ok) return toast(res.message); } setRows((a) => a.map((x) => (rs.some((r) => r.id === x.id) ? { ...x, [col.k]: col.k === "weight" ? Number(v) : v } : x))); toast("Saved — refresh to recalculate dashboards"); }} />;
}
function ColoursPage() {
  return <div className="card grow"><div className="card-b" style={{ padding: 14 }}><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(250px,1fr))", gap: 10 }}>{(Object.keys(TONES) as Tone[]).map((k) => <div key={k} className="tile" style={toneStyle(k)}><span className="tl1"><i style={{ width: 12, height: 12, borderRadius: 4, background: TONES[k].mk, display: "inline-block" }} />{TONES[k].name}</span><span className="tv" style={{ fontSize: 15 }}>{TONES[k].means}</span></div>)}</div>
    <h4 style={{ margin: "18px 0 8px" }}>Priority stages</h4><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{BUCKETS.map((b) => <Pill key={b.key} tone={b.tone}>{b.label}</Pill>)}</div>
    <h4 style={{ margin: "18px 0 8px" }}>Chrome</h4><p style={{ color: "var(--muted)" }}>Altus red = active / primary actions · black = text · grey = secondary · white = surfaces. Pastels are only used for meaning.</p></div></div>;
}
````

### C.24 `components/crm2/CrmApp.tsx`

````tsx
"use client";
// Altus CRM v2 — app shell: module bar (auto-hides after 8 s), retained left menu, title bar, bars, dashboards,
// lead window, mobile bottom nav. Navigation is client-side (data loads once), so any page is ≤ 2 clicks.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BUCKET, DASHES, DEFAULT_DASH, PERIODS, TONES, dashesFor, modulesFor, primaryRole } from "@/app/lib/crm2/config";
import * as M from "@/app/lib/crm2/metrics";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { refreshWorkspace, v2CreateLead } from "@/app/crm/actions";
import { CrmCtx, useCrm, type Ctx, type Route } from "./context";
import { TableQCtx } from "./DataTable";
import { DashboardBody, ListWin, type DX } from "./dashboards";
import { FilterBar, KpiBar } from "./bars";
import { LeadWindow } from "./LeadWindow";
import { PageBody, sidebar } from "./pages";
import { ownerOpts, type FilterDef, type FilterState, type Kpi } from "./leads";
import { Avatar, Icon, Pill, Popover, PortalCtx, ToastHost, Win, fmt, toneStyle, usePop, useToast } from "./ui";

export function CrmApp({ initial, initialRoute }: { initial: Workspace; initialRoute: Route }) {
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  return <div className="crm2"><PortalCtx.Provider value={portal}><ToastHost><Shell initial={initial} initialRoute={initialRoute} /></ToastHost></PortalCtx.Provider><div ref={setPortal} /></div>;
}

function Shell({ initial, initialRoute }: { initial: Workspace; initialRoute: Route }) {
  const toast = useToast();
  const [ws, setWs] = useState(initial); const role = primaryRole(ws.roles);
  const [route, setRoute] = useState<Route>(initialRoute); const [product, setProduct] = useState("ALL"); const [period, setPeriod] = useState("7");
  const [lead, setLead] = useState<{ row: LeadRow; list: LeadRow[] } | null>(null); const [listWin, setListWin] = useState<{ title: string; rows: LeadRow[] } | null>(null);
  const [focus, setFocus] = useState(false); const [sideMini, setSideMini] = useState(false); const [sheet, setSheet] = useState<null | "modules" | "sections">(null); const [adding, setAdding] = useState(false);
  const canEdit = ws.roles.some((r) => r === "admin" || r === "sales_manager" || r === "sales_executive" || r === "consultant");
  const mods = modulesFor(ws.roles);

  const go = useCallback((r: Partial<Route> & { module: string }) => {
    const mod = r.module; const first = mod === "dashboards" ? DEFAULT_DASH[role] ?? dashesFor(ws.roles)[0]?.id ?? "ai" : r.page ?? "";
    const page = r.page ?? first; const next = { module: mod, page };
    setRoute(next); setSheet(null); window.history.pushState(null, "", `/crm/${mod}/${page}`);
  }, [role, ws.roles]);
  useEffect(() => { const f = () => { const [, , m, p] = location.pathname.split("/"); if (m) setRoute({ module: m, page: p ?? "" }); }; addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const refresh = useCallback(async () => { try { setWs(await refreshWorkspace()); toast("Data refreshed"); } catch { toast("Refresh failed"); } }, [toast]);
  useEffect(() => { const t = setInterval(() => { refreshWorkspace().then(setWs).catch(() => {}); }, 5 * 60_000); return () => clearInterval(t); }, []);
  const patchRows = useCallback((ids: string[], patch: Partial<LeadRow>) => setWs((w) => ({ ...w, rows: w.rows.map((r) => (ids.includes(r.id) ? { ...r, ...patch } : r)) })), []);
  const ctx: Ctx = { ws, role, canEdit, product, setProduct, period, setPeriod, route, go, openLead: (row, list) => setLead({ row, list: list ?? [row] }), patchRows, refresh };

  const mod = mods.find((m) => m.id === route.module) ?? mods[0];
  const items = sidebar(ctx, mod.id);
  const isDash = mod.id === "dashboards" || (mod.id === "sales" && route.page === "activity") || (mod.id === "ambassadors" && route.page === "targets");
  const dashId = mod.id === "dashboards" ? route.page || DEFAULT_DASH[role] || "ai" : route.page === "activity" ? "resolution" : "targets";
  const title = mod.id === "dashboards" ? DASHES.find((d) => d.id === dashId)?.label ?? "Dashboard" : items.find((i) => i.id === route.page)?.label ?? mod.label;

  return <CrmCtx.Provider value={ctx}><div className={`app ${focus ? "focus" : ""}`}>
    <ModuleBar mods={mods} cur={mod.id} onPick={(id) => { const m = mods.find((x) => x.id === id)!; if (m.ext) window.open(m.ext, "_blank", "noopener"); else go({ module: id }); }} />
    <div className="m-top"><button className="mmod" onClick={() => setSheet("modules")}><Icon n={mod.icon} />{mod.label}<Icon n="chevd" s="s" /></button><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => setSheet("sections")}><Icon n="list" s="s" /> {items.length} sections</button></div>
    <div className="body">
      <aside className={`side ${sideMini ? "mini" : ""}`}><div className="side-h"><span className="mark"><Icon n={mod.icon} /></span><b>{mod.label.toUpperCase()}</b></div>
        <nav className="nav">{renderNav(items, route.page, (id) => go({ module: mod.id, page: id }))}</nav>
        <div className="side-f"><button className="ni" onClick={() => setSideMini((x) => !x)}><Icon n={sideMini ? "chevr" : "chevl"} /><span className="nl">Collapse menu</span></button><Link className="ni" href="/dashboard"><Icon n="ext" /><span className="nl">Classic CRM</span></Link></div></aside>
      <main className="main">
        <TitleBar title={title} module={mod.label} focus={focus} setFocus={setFocus} onAdd={canEdit && mod.id !== "admin" && mod.id !== "control" ? () => setAdding(true) : undefined} />
        {ws.warnings.length > 0 && <div className="sample" style={{ flex: "none" }}>{ws.warnings.join(" · ")}</div>}
        {isDash ? <DashArea dashId={dashId} lockDash={mod.id !== "dashboards"} onList={(t, r) => setListWin({ title: t, rows: r })} /> : <PageBody mod={mod.id} page={route.page} />}
      </main></div>
    <nav className="mnav">{mobileTabs(role).map(([m, p, ic, l]) => <button key={l} className={route.module === m && (!p || route.page === p) ? "on" : ""} onClick={() => (m === "more" ? setSheet("modules") : go({ module: m, page: p || undefined }))}><Icon n={ic} s="l" />{l}</button>)}</nav>
    {canEdit && <button className="fab" onClick={() => setAdding(true)}><Icon n="plus" /></button>}
    {sheet === "modules" && <Win small title="Modules" onClose={() => setSheet(null)}><div className="win-b" style={{ padding: 12 }}><div className="modgrid">{mods.map((m) => <button key={m.id} className={m.id === mod.id ? "on" : ""} onClick={() => (m.ext ? window.open(m.ext, "_blank", "noopener") : go({ module: m.id }))}><Icon n={m.icon} s="l" />{m.label}{m.soon && <span className="soon">SOON</span>}</button>)}</div>
      <div className="install" style={{ marginTop: 14 }}><Icon n="download" /><div><b>Install on your phone</b><div style={{ opacity: 0.75 }}>Open this link in Chrome / Safari → Share → “Add to Home Screen”.</div></div></div></div></Win>}
    {sheet === "sections" && <Win small title={`${mod.label} · sections`} onClose={() => setSheet(null)}><div className="win-b seclist">{items.map((i) => <button key={i.id} onClick={() => go({ module: mod.id, page: i.id })} style={i.id === route.page ? { color: "var(--red)" } : undefined}><Icon n={i.icon ?? "chevr"} />{i.group ? <span style={{ color: "var(--muted)", fontWeight: 400 }}>{i.group} ›</span> : null}{i.label}{i.cnt != null && <span style={{ marginLeft: "auto", color: "var(--muted)" }}>{fmt(i.cnt)}</span>}</button>)}</div></Win>}
    {lead && <LeadWindow row={lead.row} list={lead.list} onClose={() => setLead(null)} onNav={(row) => setLead({ row, list: lead.list })} />}
    {listWin && <ListWin title={listWin.title} rows={listWin.rows} onClose={() => setListWin(null)} />}
    {adding && <AddLead onClose={() => setAdding(false)} />}
  </div></CrmCtx.Provider>;
}

function renderNav(items: ReturnType<typeof sidebar>, cur: string, pick: (id: string) => void) {
  const out: ReactNode[] = []; let g: string | undefined;
  items.forEach((i) => {
    if (i.group && i.group !== g) { g = i.group; out.push(<div key={"g" + g} className="ni grp-h" style={{ cursor: "default" }}><Icon n="cards" /><span className="nl">{g}</span></div>); }
    if (!i.group) g = undefined;
    out.push(<button key={i.id} className={`ni ${i.id === cur ? "on" : ""}`} style={i.group ? { paddingLeft: 30, fontSize: 12.3 } : undefined} onClick={() => pick(i.id)} title={i.label}>{i.icon && !i.group ? <Icon n={i.icon} /> : null}<span className="nl">{i.label}</span>{i.cnt != null && <span className="cnt">{fmt(i.cnt)}</span>}</button>);
  });
  return out;
}
const mobileTabs = (role: string): [string, string, string, string][] => role === "ambassador" ? [["dashboards", "", "home", "Home"], ["ambassadors", "leads", "list", "My leads"], ["ambassadors", "targets", "target", "Targets"], ["dashboards", "meetings", "video", "Meetings"], ["more", "", "menu", "More"]] : [["dashboards", "", "home", "Home"], ["sales", "leads", "list", "Leads"], ["sales", "follow-ups", "cal", "Follow-ups"], ["sales", "calls", "phone", "Calls"], ["more", "", "menu", "More"]];

function ModuleBar({ mods, cur, onPick }: { mods: ReturnType<typeof modulesFor>; cur: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false); const hover = useRef(false); const timer = useRef<ReturnType<typeof setTimeout> | null>(null); const [tick, setTick] = useState(0);
  const arm = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(function close() { if (hover.current) { timer.current = setTimeout(close, 8000); return; } setOpen(false); }, 8000); setTick((t) => t + 1); }, []);
  const show = () => { setOpen(true); arm(); };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return <div className="modbar-wrap"><div className={`modbar ${open ? "open" : ""}`} onMouseEnter={() => (hover.current = true)} onMouseLeave={() => (hover.current = false)}>
    <span className="logo"><Icon n="trend" /> ALTUS</span>{mods.map((m) => <button key={m.id} className={`mod ${cur === m.id ? "on" : ""}`} onClick={() => { onPick(m.id); setOpen(false); }}><Icon n={m.icon} s="s" />{m.label}{m.soon && <span className="soon">SOON</span>}{m.ext && <Icon n="ext" s="s" />}</button>)}
    {open && <div key={tick} className="modtimer" style={{ width: "100%", animation: "crm2shrink 8s linear forwards" }} />}</div>
    <button className="modtab" onMouseEnter={() => !open && show()} onClick={() => (open ? setOpen(false) : show())} title="Modules — hides after 8 s"><Icon n={open ? "chevu" : "chevd"} s="s" /></button></div>;
}

function TitleBar({ title, module, focus, setFocus, onAdd }: { title: string; module: string; focus: boolean; setFocus: (f: boolean) => void; onAdd?: () => void }) {
  const ctx = useCtx(); const { ws } = ctx; const pop = usePop(); const [q, setQ] = useState("");
  const results = useMemo(() => { const s = q.trim().toLowerCase(); if (s.length < 2) return null; return { leads: ws.rows.filter((r) => `${r.name} ${r.phone} ${r.company} ${r.email}`.toLowerCase().includes(s)).slice(0, 8), dashes: dashesFor(ws.roles).filter((d) => d.label.toLowerCase().includes(s)), people: ws.people.filter((p) => p.name.toLowerCase().includes(s)).slice(0, 4) }; }, [q, ws]);
  const overdue = ws.rows.filter((r) => M.isLive(r) && r.nextFollowUp && (M.daysSince(r.nextFollowUp) ?? 0) > 0); const fresh = ws.rows.filter((r) => r.isNew);
  return <div className="tbar"><span className="crumb"><span className="m">{module}</span><span className="sep">▶</span><span>{title}</span></span><span className="sp" />
    <div className="gsearch" onClick={(e) => pop.open(e.currentTarget, "search")}><Icon n="search" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search leads, phone, company, people, dashboards…" /></div>
    <button className="ib" title={`Refresh data (loaded ${new Date(ws.generatedAt).toLocaleTimeString("en-IN")})`} onClick={() => ctx.refresh()}><Icon n="refresh" /></button>
    {ws.roles.includes("admin") && <Link className="ib" href="/dashboard/leads" title="Bulk upload leads (classic importer)"><Icon n="upload" /></Link>}
    {onAdd && <button className="btn red" onClick={onAdd}><Icon n="plus" s="s" /> Add lead</button>}
    <button className="ib" title="Maximise (focus mode)" onClick={() => { setFocus(!focus); try { if (!focus) document.documentElement.requestFullscreen?.(); else if (document.fullscreenElement) document.exitFullscreen(); } catch {} }}><Icon n={focus ? "min" : "focus"} /></button>
    <button className="ib" onClick={(e) => pop.open(e.currentTarget, "bell")}><Icon n="bell" />{fresh.length + overdue.length > 0 && <span className="dot">{fresh.length + overdue.length}</span>}</button>
    <button className="avatar" onClick={(e) => pop.open(e.currentTarget, "me")}>{ws.displayName.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase()}</button>
    {pop.anchor && pop.key === "search" && results && <Popover anchor={pop.anchor} onClose={pop.close} width={420}>
      {results.leads.length > 0 && <><div className="ph">Leads</div>{results.leads.map((l) => <button key={l.id} className="pi" onClick={() => { pop.close(); ctx.openLead(l, results.leads); }}><Avatar name={l.name} /><span><b>{l.name}</b><br /><span style={{ color: "var(--muted)", fontSize: 11 }}>{l.company} · {l.phone}</span></span><span className="r"><Pill tone={BUCKET[l.bucket].tone}>{l.product}</Pill></span></button>)}</>}
      {results.dashes.length > 0 && <><div className="ph">Dashboards</div>{results.dashes.map((d) => <button key={d.id} className="pi" onClick={() => { pop.close(); ctx.go({ module: "dashboards", page: d.id }); }}><Icon n={d.icon} /> {d.label}</button>)}</>}
      {results.people.length > 0 && <><div className="ph">People</div>{results.people.map((p) => <div key={p.id} className="pi"><Avatar name={p.name} />{p.name}</div>)}</>}
      {!results.leads.length && !results.dashes.length && !results.people.length && <div className="empty" style={{ padding: 20 }}>No matches</div>}</Popover>}
    {pop.anchor && pop.key === "bell" && <Popover anchor={pop.anchor} onClose={pop.close} width={340} right><div className="ph">Notifications</div>
      <button className="pi" onClick={() => { pop.close(); ctx.go({ module: "sales", page: "follow-ups" }); }}><span className="hi" style={{ ...toneStyle("rose"), width: 26, height: 26, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon n="flag" s="s" /></span>{overdue.length} follow-ups overdue</button>
      <button className="pi" onClick={() => { pop.close(); ctx.go({ module: "sales", page: "leads" }); }}><span className="hi" style={{ ...toneStyle("lav"), width: 26, height: 26, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon n="plus" s="s" /></span>{fresh.length} new inbound leads</button>
      <Link className="pi" href="/dashboard">All notifications (classic)</Link></Popover>}
    {pop.anchor && pop.key === "me" && <Popover anchor={pop.anchor} onClose={pop.close} right><div className="ph">{ws.displayName}</div><Link className="pi" href="/dashboard/settings"><Icon n="mail" /> My email (SMTP)</Link><Link className="pi" href="/dashboard"><Icon n="ext" /> Back to classic CRM</Link></Popover>}
  </div>;
}
const useCtx = useCrm;

const DASH_FILTERS: FilterDef<LeadRow>[] = [{ k: "source", label: "Source", icon: "megaphone", get: (r) => r.source, opts: (rs) => [...new Set(rs.map((r) => r.source))].sort().map((v) => ({ v, l: v })) }];
function DashArea({ dashId, lockDash, onList }: { dashId: string; lockDash: boolean; onList: (t: string, r: LeadRow[]) => void }) {
  const ctx = useCtx(); const { ws } = ctx; const [f, setF] = useState<FilterState>({}); const [q, setQ] = useState(""); const [people, setPeople] = useState<Set<string>>(new Set()); const [min, setMin] = useState(false); const [max, setMax] = useState(false);
  const strip = useRef<HTMLDivElement>(null); const dashes = dashesFor(ws.roles); const d = DASHES.find((x) => x.id === dashId) ?? dashes[0];
  const users = ws.scope.filter((u) => !people.size || people.has(u));
  const leads = useMemo(() => { let ls = ws.rows.filter((r) => ctx.product === "ALL" || r.product === ctx.product); if (people.size) ls = ls.filter((r) => r.owner && people.has(r.owner)); if (f.source && !("period" in f.source) && f.source.size) ls = ls.filter((r) => (f.source as Set<string>).has(r.source)); return ls; }, [ws.rows, ctx.product, people, f]);
  const days = PERIODS.find((p) => p.key === ctx.period)?.days ?? 7; const periodLabel = PERIODS.find((p) => p.key === ctx.period)?.label ?? "7 days";
  const x: DX = { ctx, users, leads, days, periodLabel, listWin: onList, goDash: (id) => ctx.go({ module: "dashboards", page: id }) };
  const tc = M.callingReport(ws, users, 1); const tg = M.targets(ws, users, 7);
  const kp: Kpi<LeadRow>[] = [{ k: "c", n: tc.reduce((s, r) => s + r.calls, 0), label: "Calls today", tone: "slate" }, { k: "cn", n: tc.reduce((s, r) => s + r.connected, 0), label: "Connected today", tone: "mint" }, { k: "hot", n: leads.filter((l) => l.bucket === "closing" || l.bucket === "negotiation").length, label: "Closing + negotiation", tone: "butter" }, { k: "fu", n: leads.filter((l) => M.isLive(l) && l.nextFollowUp && (M.daysSince(l.nextFollowUp) ?? 0) > 0).length, label: "Overdue follow-ups", tone: "rose" }, { k: "nc", n: leads.filter((l) => l.owner && !l.lastCalledAt && M.isLive(l)).length, label: "Never called", tone: "lav" }, { k: "dm", n: tg.reduce((s, r) => s + r.demos, 0), label: `Demos this week / ${tg.reduce((s, r) => s + r.demosT, 0)}`, tone: "sky" }, { k: "nw", n: leads.filter((l) => M.inDays(l.createdAt, 1)).length, label: "New leads today", tone: "lav" }];
  const kpiGo: Record<string, () => void> = { c: () => x.goDash("calling"), cn: () => x.goDash("calling"), dm: () => x.goDash("targets"), nw: () => x.goDash(dashes.some((q) => q.id === "assignments") ? "assignments" : "ageing"), hot: () => onList("Closing + negotiation", leads.filter((l) => l.bucket === "closing" || l.bucket === "negotiation")), fu: () => onList("Overdue follow-ups", leads.filter((l) => M.isLive(l) && l.nextFollowUp && (M.daysSince(l.nextFollowUp) ?? 0) > 0)), nc: () => onList("Never called", leads.filter((l) => l.owner && !l.lastCalledAt && M.isLive(l))) };
  const idx = dashes.findIndex((q) => q.id === d.id);
  const periods = <div style={{ display: "flex", gap: 3, flex: "none" }}>{PERIODS.map((p) => <button key={p.key} className={`stab ${ctx.period === p.key ? "on" : ""}`} onClick={() => ctx.setPeriod(p.key)}>{p.label}</button>)}<PeoplePick people={people} setPeople={setPeople} /></div>;
  return <TableQCtx.Provider value={q}>
    <FilterBar defs={DASH_FILTERS} rows={ws.rows} state={f} setState={setF} q={q} setQ={setQ} lead={periods} />
    <KpiBar kpis={kp} active={null} onPick={(k) => k && kpiGo[k]?.()} />
    <div className="bar boxed can-hide"><span className="lbl">Product</span><div className="strip">{["ALL", ...ws.products.map((p) => p.code)].map((c) => <button key={c} className={`ptab ${ctx.product === c ? "on" : ""}`} onClick={() => ctx.setProduct(c)}>{c}<span style={{ opacity: 0.7, fontWeight: 400, marginLeft: 5 }}>{ws.rows.filter((r) => M.isLive(r) && (c === "ALL" || r.product === c)).length}</span></button>)}</div></div>
    {!lockDash && <div className="bar boxed can-hide"><span className="lbl">Dashboards</span><button className="carr" onClick={() => strip.current?.scrollBy({ left: -360, behavior: "smooth" })}><Icon n="chevl" s="s" /></button><div className="strip" ref={strip}>{dashes.map((dd) => <button key={dd.id} className={`stab ${dd.id === d.id ? "on" : ""}`} onClick={() => x.goDash(dd.id)}><span className="sw" style={{ background: TONES[dd.tone].mk }} />{dd.label}</button>)}</div><button className="carr" onClick={() => strip.current?.scrollBy({ left: 360, behavior: "smooth" })}><Icon n="chevr" s="s" /></button><span className="lbl">{idx + 1} / {dashes.length}</span></div>}
    <div className={`card grow ${min ? "min" : ""} ${max ? "maxed" : ""}`}><div className="card-h"><span className="hi" style={toneStyle(d.tone)}><Icon n={d.icon} /></span><h3>{d.label}</h3><span className="sub">{ctx.product === "ALL" ? "All products" : ctx.product} · {periodLabel}</span><span style={{ flex: 1 }} />
      {!lockDash && <><button className="sb" title="Previous" onClick={() => x.goDash(dashes[(idx - 1 + dashes.length) % dashes.length].id)}><Icon n="chevl" s="s" /></button><button className="sb" title="Next" onClick={() => x.goDash(dashes[(idx + 1) % dashes.length].id)}><Icon n="chevr" s="s" /></button></>}
      <a className="sb" title="Share on WhatsApp" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`*${d.label}* · ${periodLabel}\n` + kp.map((k) => `${k.label}: ${k.n}`).join("\n"))}`}><Icon n="wa" s="s" /></a>
      <button className="sb" title="Print" onClick={() => window.print()}><Icon n="print" s="s" /></button>
      <span className="secbtns"><button className="sb" title="Minimise" onClick={() => setMin((v) => !v)}><Icon n="min" s="s" /></button><button className="sb" title="Maximise" onClick={() => setMax((v) => !v)}><Icon n="max" s="s" /></button></span></div>
      <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 10 }}><DashboardBody id={d.id} x={x} /></div></div>
  </TableQCtx.Provider>;
}
function PeoplePick({ people, setPeople }: { people: Set<string>; setPeople: (s: Set<string>) => void }) {
  const ctx = useCtx(); const pop = usePop(); const opts = ownerOpts(ctx.ws).filter((o) => ctx.ws.scope.includes(o.v));
  if (opts.length < 2) return null;
  return <><button className={`fchip ${people.size ? "on" : ""}`} onClick={(e) => pop.open(e.currentTarget, "p")}><Icon n="user" s="s" />{people.size ? `Sales person (${people.size})` : "Sales person"}<Icon n="chevd" s="s" /></button>
    {pop.anchor && <Popover anchor={pop.anchor} onClose={pop.close} width={240}><div className="ph">Sales person</div>{opts.map((o) => <label key={o.v} className="pi"><input type="checkbox" className="cb" checked={people.has(o.v)} onChange={() => { const n = new Set(people); if (n.has(o.v)) n.delete(o.v); else n.add(o.v); setPeople(n); }} /> {o.l}</label>)}<button className="btn sm" style={{ width: "100%", marginTop: 6 }} onClick={() => setPeople(new Set())}>Clear</button></Popover>}</>;
}
function AddLead({ onClose }: { onClose: () => void }) {
  const ctx = useCtx(); const toast = useToast(); const [v, setV] = useState({ firstName: "", lastName: "", phone: "", email: "" }); const [prods, setProds] = useState<string[]>([]); const [busy, setBusy] = useState(false);
  return <Win small title="Add lead" onClose={onClose}><div className="win-b"><div className="fgrid">{([["firstName", "First name *"], ["lastName", "Last name"], ["phone", "Cell number *"], ["email", "Email"]] as const).map(([k, l]) => <div key={k} className="fld"><label>{l}</label><input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></div>)}</div>
    <div style={{ padding: "0 14px" }}><div className="lbl" style={{ marginBottom: 6 }}>Products</div><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{ctx.ws.products.map((p) => <button key={p.id} className={`ptab ${prods.includes(p.id) ? "on" : ""}`} onClick={() => setProds((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))}>{p.code}</button>)}</div></div>
    <div style={{ padding: 14, display: "flex", gap: 8, alignItems: "center" }}><span style={{ color: "var(--muted)", fontSize: 11.5, flex: 1 }}>Uses the existing lead rules: duplicate check, round robin, notifications.</span><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || !v.firstName || !v.phone} onClick={async () => { setBusy(true); const r = await v2CreateLead({ ...v, productIds: prods }); setBusy(false); toast(r.message); if (r.ok) { onClose(); ctx.refresh(); } }}><Icon n="check" s="s" /> Save</button></div></div></Win>;
}
````

---

## PART D — Go-live checklist (tick each one at `/crm` before promoting)
1. `/crm` opens on the role's home dashboard (Admin → Focus Now; Sales Executive → My Day; Ambassador → My Ambassador Desk; Marketing → Lead Sources).
2. **Module bar:** hover the small tab at the top centre. The bar slides down, a red line counts 8 s, then it hides (it pauses while the mouse is on it). Billing opens Altus OS in a new tab.
3. **2-click rule:** module (1) → sidebar item (2). Dashboards: product bar + dashboard strip (one click each). No vertical scrolling to reach another dashboard.
4. **Every table:** group by · select all · Change field on selected rows · sort ↑↓ by clicking headers · local search (right end of the filter bar) · Columns (show/hide/reorder, drag headers) · Freeze · Rows/page · Export → Excel, PDF, Email (own SMTP, Excel attached), WhatsApp, Print, Find duplicates, Transpose · Minimise / Maximise · Table / Kanban / Cards / Calendar.
5. **Lead window:** click a lead name. It opens as a window, with ‹ › for previous/next lead, maximise, and tabs. **Log call** saves through `updateLeadResolutionInline`; check that the classic CRM shows the same change.
6. **Change field → Sales person** on 2 leads works for Admin / Sales Manager. It uses `manuallyAssignLeads`, so the same rules apply.
7. **Control Panel → Stage Buckets:** move "Verbal Yes" between columns, then check that Focus Now updates.
8. **Admin Panel → Targets Setup:** change one person's demos/week, then check Targets · Surplus/Deficit.
9. **AI Insights:** the brief and cards show "Rule engine" without a key and "Claude" with a key. **Ask AI** answers only when a key is set.
10. **Phone:** open `/crm` on a phone. You should see the bottom nav, the module and sections sheets, and card lists with the same toolbar. Install it with Share → Add to Home Screen.
11. The classic `/dashboard` still works exactly as before.

---

## PART E — How each requirement is met
| Requirement | Where |
|---|---|
| Only 2 clicks to any page | Module bar (hover = 0 clicks) → sidebar; dashboards via product bar + dashboard strip; lead = 1 click (window) |
| Module bar that slides down and hides after 8 s | `ModuleBar` in `CrmApp.tsx` |
| Title bar: maximise, add lead, bulk upload, global search, notifications, user | `TitleBar` in `CrmApp.tsx` |
| One-row filter bar with carousel, clear all, local search at the end | `FilterBar` in `bars.tsx` |
| Mini KPI chips, count first, distinct pastel colours | `KpiBar` + `leadKpis` |
| Dashboard bar (ALL + every product) and dashboard strip (no scrolling) | `DashArea` in `CrmApp.tsx` |
| Table ≈80% of the screen; group by, select all, change field, sort, export ×5, local search | `DataTable.tsx` |
| Minimise / maximise on every table, section and dashboard | `secbtns` in `DataTable`, `FilterBar`, `KpiBar`, dashboard panel |
| Pastel colours, each with a meaning; chrome red/white/grey/black | `TONES` in `config.ts`; Control Panel → Colour Legend |
| Different views of the same data | Table / Kanban (drag = stage change) / Cards / Calendar; role-scoped Workspace |
| Each role sees different dashboards | `DASHES[].roles` + `DEFAULT_DASH` in `config.ts` |
| Focus Now: Closing → Negotiation → Follow-up → Approach | `hot` dashboard + Focus score (`priorityScore`) |
| Calling report: today / 3 / 7 / 10 / 15 / 22 / 30 days / range | `calling` dashboard; period pills apply to all dashboards |
| Ageing: not called since assignment; follow-up untouched | `ageing` dashboard |
| Ranking of all sales people | `ranking` (weights in `metrics.ts → ranking`) |
| New leads per ambassador / per sales person for 1–30 days or range | `ambassador-inflow`, `assignments` |
| Targets: 3 demos/week, 15 references/week, 3 ambassadors/week; surplus/deficit | `targets` + Admin → Targets Setup (`crm_targets`) |
| Hygiene, stage-wise, counted only after follow-up | `hygiene` + Control → Hygiene Rules (`crm_hygiene_rules`) |
| In-depth AI insights | `ai` dashboard: brief, 6 categories, Ask AI, per-lead win % and next action |
| Detail view as a window, not a side panel | `LeadWindow.tsx` |
| Installable mobile app from a link | Same code; `@media` layout + `public/crm.webmanifest` |

**How the data is counted (change in `workspace.ts` if your process differs):**
- **References:** leads with `lead_database = 'reference_leads'`, credited to `created_by`.
- **Ambassadors appointed:** AMBASSADOR-product assignments whose resolution is in the Closing bucket, credited to `assigned_to`.
- **Demos / meetings / pitches:** Zoom and Google Meet meetings, credited to `host_user_id`.
- **Last called:** latest of `lead_call_log` and `lead_activities(activity_type = 'call')`.

## PART F — Deliberately left on the classic screens (linked from v2, no rebuild needed today)
Users & roles, Teams, CRM Marketplace, Lead configuration (round robin), Columns, Products & stages, Dropdowns, Message templates, SMTP settings, the CSV bulk importer, and Zoom / Google Meet scheduling. Each one is reachable from the v2 sidebar in 2 clicks and opens the existing page. They can be ported to v2 later, one at a time, using the same `DataTable`.

## PART G — Note found during the build check
`next build` reports that the installed Next.js 16.4.2 has a known security advisory. This is unrelated to this pack. Update Next.js separately, on its own branch, and run the Part D checklist again afterwards.
