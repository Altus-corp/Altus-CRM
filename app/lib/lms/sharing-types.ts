// LMS demo sharing (phase 4 · A5–A9) — types and pure helpers shared by the server (sharing.ts) and the
// screens (components/crm2/lms/demo-library.tsx, my-shares.tsx). No database access here.
import { REPORT_GROUPS } from "@/app/lib/crm2/config";

export type ShareChannel = "whatsapp" | "email" | "link" | "in_person";
export const SHARE_CHANNELS: { v: ShareChannel; l: string }[] = [
  { v: "whatsapp", l: "WhatsApp" }, { v: "email", l: "Email" }, { v: "link", l: "Copy link only" },
];
export const CHANNEL_LABEL: Record<ShareChannel, string> = { whatsapp: "WhatsApp", email: "Email", link: "Link", in_person: "In person" };
export const RELATIONS = ["Business contact", "Friend", "Family", "Client", "Colleague", "Met at an event", "Other"];
export const INTERESTS = ["Sales CRM", "Follow ups", "Team productivity", "Training (PS)", "Scale up (BSSO)", "Other"];
export const MAX_SHARE_VIDEOS = 10;

/* ---------- phone / email ---------- */
/** Same rule as the database's normalize_lead_phone(): digits only, the last 10 when there are more. */
export function phoneKey(phone: string): string {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}
export const validPhone = (phone: string) => { const d = String(phone ?? "").replace(/\D/g, ""); return d.length >= 10 && d.length <= 15; };
export const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email ?? "").trim());
/** Number for a wa.me link: a bare 10-digit Indian mobile gets the 91 country code. */
export function waNumber(phone: string) {
  const d = String(phone ?? "").replace(/\D/g, "").replace(/^0+/, "");
  return d.length === 10 ? `91${d}` : d;
}
export const waUrl = (phone: string, text: string) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
export const mailUrl = (email: string, subject: string, body: string) => `mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

/* ---------- message ---------- */
export type MessageLink = { title: string; url: string | null };
/** The WhatsApp / email text a prospect receives. `url` null = "link is created when you send". */
export function buildShareMessage(o: { prospect: string; sender: string; personal: string; links: MessageLink[]; nudge?: boolean; renew?: boolean }) {
  const first = o.prospect.trim().split(/\s+/)[0] || "there";
  const me = o.sender.trim().split(/\s+/)[0] || "Altus";
  const n = o.links.length;
  const lines = o.links.map((l, i) => `${i + 1}. ${l.title} ▸ ${l.url ?? "link"}`);
  const intro = o.renew
    ? `Hi ${first}, ${me} here. Here ${n === 1 ? "is a fresh link" : `are fresh links`} to the ${n === 1 ? "video" : `${n} videos`} you asked for:`
    : o.nudge
    ? `Hi ${first}, ${me} here. Just checking if you got a chance to watch ${n === 1 ? "the short video" : `the ${n} short videos`} I sent:`
    : `Hi ${first}, ${me} here. As we discussed, here ${n === 1 ? "is a short video" : `are ${n} short videos`} on Altus:`;
  const personal = o.personal.trim();
  return [intro, ...lines, ...(personal ? ["", personal] : []), "", o.nudge && !o.renew ? "Takes only a few minutes. Tell me what you think!" : "Tell me what you think!"].join("\n");
}
export const shareSubject = (sender: string, n: number) => `${n === 1 ? "A short video" : `${n} short videos`} from ${sender.trim() || "Altus"}`;

/* ---------- lead status shown on shares (stage only, never notes) ---------- */
export type LeadState = "new" | "progress" | "meeting" | "won" | "lost";
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const groupOf = (key: string) => new Set((REPORT_GROUPS.find((g) => g.key === key)?.resolutions ?? []).map(norm));
const WON = new Set([...groupOf("delivered"), ...groupOf("fullypartiallypaid"), ...groupOf("verbalyes")]);
const LOST = groupOf("notinterested");
const MEETING = new Set(["meeting scheduled", "demo scheduled", "scheduled", "meeting done", "demo done", "demo given"].map(norm));
/** Resolutions that block any further send to the person (A6 rule 3). */
const BLOCK = new Set(["not interested", "dnd"].map(norm));
export const blocksSending = (resolution: string | null | undefined) => !!resolution && BLOCK.has(norm(resolution));
export function leadState(resolution: string | null | undefined, closed = false): LeadState {
  if (!resolution) return closed ? "lost" : "new";
  const r = norm(resolution);
  if (WON.has(r)) return "won";
  if (LOST.has(r) || BLOCK.has(r)) return "lost";
  if (MEETING.has(r)) return "meeting";
  return "progress";
}

/* ---------- views ---------- */
export type LibVideo = {
  id: string; code: string; title: string; description: string; tag: string; productId: string | null; productCode: string;
  videoUrl: string | null; thumbnailUrl: string | null; durationSec: number | null; timesSent: number; lastSentAt: string | null;
};
export type LibTiles = { sentMonth: number; prospectsMonth: number; openedProspects: number; prospects: number; inProgress: number; meetings: number; won: number; feedback: number; hot: number };
export type LibraryView = {
  canSend: boolean; scope: string; videos: LibVideo[]; tags: string[]; products: string[]; tiles: LibTiles;
  sender: { name: string; isAmbassador: boolean }; linkExpiryDays: number;
};

export type ProspectCheck = {
  blocked: null | "do_not_call" | "not_interested" | "opted_out";
  existing: null | { leadNo: string; name: string; ownerName: string | null; stage: string | null; product: string | null };
  /** Who a new lead would go to. */
  ownerName: string | null; ownerIsSender: boolean;
};

export type ShareInput = {
  name: string; phone: string; email: string; company: string; city: string; relation: string; interests: string[];
  channel: ShareChannel; consent: boolean; personal: string; videoIds: string[];
};
export type ShareLink = { code: string; title: string; url: string };
export type ShareResult = {
  shareId: string; created: boolean; leadNo: string | null; ownerName: string | null; stage: string | null; followUpAt: string | null;
  prospect: string; phone: string; email: string; channel: ShareChannel; links: ShareLink[]; message: string; subject: string;
};

/** A prospect's feedback from the watch page (phase 5): temperature, rating, call asked, the answers. */
export type ShareFeedback = { temperature: "hot" | "warm" | "cold" | null; rating: number | null; call: boolean; answers: { label: string; answer: string }[] };
export const TEMP_TONE = { hot: "rose", warm: "peach", cold: "sky" } as const;
export const feedbackText = (f: ShareFeedback | null) => (!f ? "" : [f.temperature ? f.temperature[0].toUpperCase() + f.temperature.slice(1) : "", f.call ? "wants a call" : ""].filter(Boolean).join(" · ") || "Received");
export const feedbackHover = (f: ShareFeedback | null) => (!f ? "" : f.answers.map((a) => `${a.label}: ${a.answer}`).join("\n") + (f.call ? `${f.answers.length ? "\n" : ""}Asked for a call` : ""));

export type Recipient = {
  id: string; prospect: string; company: string; sentAt: string; channel: ShareChannel; opened: boolean; openedAt: string | null;
  watchPct: number; stage: string | null; state: LeadState; senderName: string | null; leadId: string | null; feedback: ShareFeedback | null;
};

export type ShareRowVideo = { code: string; title: string; opened: boolean; watchPct: number };
export type ShareRow = {
  id: string; prospect: string; company: string; city: string; phone: string; email: string;
  videos: ShareRowVideo[]; firstSentAt: string; lastSentAt: string; sends: number; channel: ShareChannel;
  openedCount: number; stage: string | null; state: LeadState; locked: boolean;
  stop: "none" | "requested" | "stopped"; canNudge: boolean; nudgeIn: string | null; mine: boolean;
  senderNames: string[]; leadId: string | null; shareIds: string[];
  feedback: ShareFeedback | null; optedOut: boolean; linkRequested: boolean; expired: boolean;
};
export type SharesView = { scope: string; stopLevel: string; rows: ShareRow[]; isAmbassador: boolean; nudgeHours: number; nudgeCapDays: number };
