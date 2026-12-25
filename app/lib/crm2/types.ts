import type { AppRole } from "@/app/lib/roles";
import type { BucketKey } from "./config";
import type { LmsAccess, LmsRole } from "@/app/lib/lms/config";

export type Person = { id: string; name: string; roles: AppRole[]; managerId: string | null };
export type ProductDef = { id: string; code: string; name: string; stages: { id: string; name: string }[]; resolutionIds: string[] };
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
  /** Most recent activity of ANY kind on this assignment — calls, notes, attachments, proposals, resolution
   * changes, etc. — used by Lead Ageing to flag leads with no update at all, not just ones never called. */
  lastActivityAt: string | null;
  calls: number;
  connected: number;
  /** Amount entered when resolution is set to "Fully Paid" (lead_product_assignments.conversion_amount) —
   * null for every other resolution. Used to total up conversion revenue per person/product. */
  conversionAmount: number | null;
  createdAt: string;
  source: string; // leads.lead_database
  ambassador: string | null; // leads.ambassador_imported_by
  isNew: boolean;
  focusedOn: string | null; // lead_product_assignments.focused_on — the day this lead is in the assignee's daily call list
  /** Only meaningful when product === "AMBASSADOR": whether this Ambassador lead already has a CRM login
   * (lead_product_assignments.ambassador_user_id, set once Create Ambassador Account matches them by phone). */
  ambassadorHasAccount: boolean;
  photo: string | null; // lead_photos, keyed by this contact's phone — shared across every lead/assignment with the same number
  agreementLink: string | null; // lead_product_assignments.ambassador_signed_agreement_link — only meaningful when product === "AMBASSADOR"
  extraContacts: number; // lead_contacts rows for this lead (secondary contacts beyond the lead's own Primary contact)
  /** One synthetic row per secondary contact — same product/stage/resolution/owner/etc. as this row, only
   * name/phone/email differ. Rendered as child rows under this lead in the table when expanded. */
  extraRows: LeadRow[];
  /** Other active product assignments for this same lead (lead_product_assignments rows beyond this one) —
   * same contact, different product/stage/resolution/owner. Rendered as child rows under this lead in the
   * table, revealed by the "+N" badge next to the Product cell, so one lead never shows as several rows. */
  extraProducts: LeadRow[];
  custom: Record<string, string>;
};
export type CallEv = { u: string; t: string; c: boolean; out: boolean; d: number; a: string | null };
/** `sentAt` is when the Zoom/Meet invite was created (the link-send date) — `t` (start time) is when the call itself
 * happens, and still drives "done vs upcoming" for the demos/meetings count already in use elsewhere. */
export type MeetEv = { u: string; t: string; sentAt: string; kind: string; leadId: string; upcoming: boolean };
export type SimpleEv = { u: string; t: string; leadId?: string; name?: string };
export type TargetSet = { demos?: number; references?: number; ambassadors?: number; callsPerDay?: number; leads?: number; meetings?: number; focusedCalls?: number; activity?: Record<string, number> };
export type HygieneRule = { key: string; label: string; fromBucket: BucketKey; weight: number };

export type Workspace = {
  generatedAt: string;
  me: string;
  roles: AppRole[];
  displayName: string;
  scope: string[]; // sales users this viewer can see
  people: Person[];
  photos: Record<string, string>; // person id -> real profile photo URL (from WMS attendance), when available
  products: ProductDef[];
  resolutions: ResolutionDef[];
  rows: LeadRow[];
  /** Leads from Ambassadors this viewer is the relationship manager for (ambassador_relationship_managers), even when
   * the specific lead/product is currently assigned to someone else — used only by Ambassador Leads, not elsewhere. */
  ambassadorManagedRows: LeadRow[];
  /** Every active product assignment with no owner yet, visible to every role — used only by Sales →
   * Unassigned Leads, never merged into `rows` so it can't inflate other tabs/dashboards/KPIs. Empty in the
   * workspace itself: that page loads them page by page (v2UnassignedLeadsPage / useUnassignedRows). */
  unassignedRows: LeadRow[];
  /** How many active product assignments have no owner yet (the Unassigned Leads count in the sidebar). */
  unassignedCount: number;
  /** Sidebar badge counts (Leads Master, Focused Leads, Uncategorized, Follow-ups, Do Not Call, per product) —
   * computed as cheap indexed `count: exact` queries, like unassignedCount above, so they are correct on a
   * "lite" load too (rows is empty there; see Workspace.full below). */
  sidebarCounts: { total: number; focused: number; uncategorized: number; followUps: number; dnd: number; byProduct: Record<string, number> };
  /** false: loaded without the lead rows (rows, ambassadorManagedRows and ambAppointed are empty) so the page
   * opens fast; pages that work over every lead (dashboards, My Customized Leads, ...) load the rest first.
   * Absent on an older workspace means everything was loaded. */
  full?: boolean;
  /** With full false: the bell's counts, worked out in the database (new inbound leads, overdue follow-ups). */
  bell?: { fresh: number; overdue: number };
  /** The CRM Sales Person managing this Ambassador's relationship — only populated for a pure Ambassador
   * viewer (classic CRM shows this as a persistent "Sales Person: X" badge in the header; see getAmbassadorOwner()). */
  ambassadorOwner: { label: string; phone: string | null } | null;
  /** This Ambassador's own signed agreement link (lead_product_assignments.ambassador_signed_agreement_link,
   * matched via ambassador_user_id) — only populated for a pure Ambassador viewer; null until a sales person
   * uploads one, so the profile menu's "My Agreement" item only appears once it exists. */
  myAgreementLink: string | null;
  calls: CallEv[];
  meetings: MeetEv[];
  references: SimpleEv[];
  ambAppointed: SimpleEv[];
  ambLeads: SimpleEv[];
  ambassadorTargetLeads?: SimpleEv[];
  targets: Record<string, TargetSet>;
  hygiene: HygieneRule[];
  /** `computedFrom` means the classic CRM derives this field from other fields (e.g. Full Name from first +
   * last) and never stores a value for it directly — editing it is a no-op there, so v2 must not offer to either. */
  columns: { key: string; label: string; source: string; fieldType: string; options: string[]; computedFrom: string[] }[];
  warnings: string[];
  /** The LMS module, already resolved for this viewer: whether its top-bar item shows, this viewer's LMS
   * role and the role access matrix from the LMS rules (public.lms_settings). `ready` is false until the
   * LMS foundation migration has run. `url` is kept for the older external-link shape and is now unused. */
  lms: { visible: boolean; url: string; ready?: boolean; role?: LmsRole | null; access?: LmsAccess };
};
