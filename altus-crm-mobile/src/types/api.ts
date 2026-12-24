// Hand-written mirrors of app/api/mobile/* response shapes — intentionally decoupled from the web
// app's Workspace/LeadRow types, which carry far more than a phone screen needs.
export type BucketKey = 'closing' | 'negotiation' | 'followup' | 'approach' | 'new' | 'lost';

export type MyLeadRow = {
  assignmentId: string;
  leadId: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  product: string;
  stage: string | null;
  resolution: string | null;
  bucket: BucketKey;
  nextFollowUp: string | null;
  lastCalledAt: string | null;
  // Not in the mobile API's list response — filled in by src/lib/extras.ts when readable.
  createdAt?: string | null;
  focusedOn?: string | null;
  isNew?: boolean;
  source?: string;
  priority?: string;
  assignedAt?: string | null;
  updatedAt?: string | null;
  /** Latest activity of any kind: call, note, outcome change… */
  lastActivityAt?: string | null;
  resolutionId?: string | null;
  leadNumber?: string;
  /** An ambassador's own CRM login exists. Undefined = not loaded. */
  hasAccount?: boolean;
  /** Tagged to, or sent in by, an ambassador. */
  fromAmbassador?: boolean;
  /** That ambassador's name, 'None', or 'Name not available'. Undefined = not loaded. */
  ambassador?: string;
  /** That ambassador's account id, when there is one. */
  ambassadorId?: string | null;
  /** Amount recorded when the lead was marked Fully Paid. */
  conversionAmount?: number | null;
  /** Admin only: who the lead is assigned to (null = unassigned), and their name. */
  ownerId?: string | null;
  owner?: string;
  /** Synced phone calls in the last 60 days. */
  callCount?: number;
  connectedCount?: number;
  firstName?: string;
  lastName?: string;
  custom?: Record<string, string>;
  /** Data Hygiene: keys of the required fields that are empty. */
  missing?: string[];
  /** Differs once the lead may have changed since it was read. */
  stamp?: string;
};

export type MobileLeadDetail = MyLeadRow & {
  custom: Record<string, string>;
  leadNumber: string;
  availableResolutions: { id: string; name: string }[];
};

export type CallLogRow = {
  id: string;
  calledAt: string;
  leadName: string;
  company: string;
  direction: string;
  isConnected: boolean;
  durationSeconds: number;
};

export type MeetingRow = {
  id: string;
  kind: 'Zoom' | 'Google Meet';
  leadName: string;
  startTime: string;
  upcoming: boolean;
};

// Mirrors app/lib/roles.ts's isAmbassadorWorkspace() — an admin who also holds the ambassador
// role still gets the full admin nav, so it's excluded here too.
export const isAmbassador = (roles: string[]) => roles.includes('ambassador') && !roles.includes('admin');
/** An admin sees the whole CRM: every lead, call and person (the web's loadWorkspace scope for admin). */
export const isAdmin = (roles: string[]) => roles.includes('admin');
/** A sales manager (not an admin) sees their own and their team's leads and calls, as on the web. */
export const isManager = (roles: string[]) => roles.includes('sales_manager') && !isAdmin(roles) && !isAmbassador(roles);
/** Which version of the app a person gets. */
export type Workspace = 'sales' | 'ambassador' | 'admin' | 'manager';
export const workspaceOf = (roles: string[]): Workspace => (isAdmin(roles) ? 'admin' : isAmbassador(roles) ? 'ambassador' : isManager(roles) ? 'manager' : 'sales');
/** Sees other sales people's leads, with whose each one is: an admin (everyone) or a sales manager (their team). */
export const seesTeam = (roles: string[]) => isAdmin(roles) || isManager(roles);

export type ActivityItem = {
  id: string;
  activityType: string;
  note: string | null;
  createdAt: string;
  followUpAt: string | null;
  metadata: Record<string, unknown> | null;
};

export type BantField = 'b' | 'a' | 'n' | 't';
export const BANT_FIELD_LABELS: Record<BantField, string> = { b: 'Budget', a: 'Authority', n: 'Need', t: 'Timeline' };
export const BANT_OPTIONS: Record<BantField, string[]> = {
  b: ['Assumed', 'Confirmed', 'High', 'Not Known'],
  a: ['Assumed', 'Confirmed', 'Not Known'],
  n: ['Assumed', 'Confirmed', 'Not Known'],
  t: ['Assumed', 'Confirmed', 'Not Known'],
};
export const bantCustomKey = (field: BantField) => `bant_${field}`;
// Mirrors app/lib/bant.ts's BANT_TONE/bantToneStyle — duplicated deliberately, see components/bant-field.tsx.
export const BANT_TONE: Record<string, 'yellow' | 'grey' | 'green'> = {
  Assumed: 'yellow',
  'Not Known': 'grey',
  Confirmed: 'green',
  High: 'green',
};

export type CrmNotification = { id: string; title: string; body: string | null; createdAt: string; read: boolean };
export type MyTargets = { demos: number; references: number; ambassadors: number; callsPerDay: number; meetings: number; focusedCalls: number; activity: Record<string, number>;
  /** An ambassador's leads to bring in per week. */
  leads: number };

// What the dashboards need beyond the lead list — read directly from Supabase (src/lib/extras.ts).
/** `userId` (who made the call) is read only for an admin; everyone else gets just their own calls. */
export type CallEvent = { id: string; at: string; connected: boolean; outgoing: boolean; seconds: number; assignmentId: string | null; userId?: string };
/** A CRM user, as an admin sees them. Suspended people are left out, as on the web. */
export type Person = { id: string; name: string; roles: string[] };
/** A lead brought in by an ambassador: sent in through their login, or tagged to them by a sales person. */
export type AmbassadorLead = { userId: string; at: string; leadId: string; name: string };
export type MessageTemplate = { id: string; name: string; channel: 'email' | 'whatsapp'; product: string; stage: string | null; subject: string | null; body: string };
/** sentAt (when the link was created) is null when only the mobile API returned the meeting. */
export type MeetingEvent = { id: string; kind: MeetingRow['kind']; at: string; sentAt: string | null; leadId: string | null; leadName: string; /** Host; admin only. */ userId?: string };
export type DashboardData = {
  calls: CallEvent[];
  meetings: MeetingEvent[];
  references: { name: string; at: string; /** Who added it; admin only. */ userId?: string }[];
  /** Admin and sales manager: everyone in the CRM, each person's targets, and the leads ambassadors brought in (60 days). */
  people?: Person[];
  /** Sales manager: themselves and their team, the people their dashboards cover (the web's `scope`). */
  scope?: string[];
  targetsBy?: Record<string, MyTargets>;
  ambassadorLeads?: AmbassadorLead[];
  resolutions: { id: string; name: string; bucket: BucketKey }[];
  hygiene: { key: string; label: string; fromBucket: BucketKey }[];
  columns: { key: string; label: string; source: string; computedFrom: string[]; type: string; options: string[] }[];
  /** Active products with their own life-cycle stages. */
  products: { code: string; stages: string[] }[];
  /** Names of the parts that could not be loaded. */
  failed: string[];
};
