// LMS phase 9 (screen R5 · workflow F10) — instant Google Meet and the saved transcript. Types and pure
// helpers shared by the server (meet.ts) and the screens (components/crm2/lms/meet.tsx). No database here.

export type TranscriptStatus = "upcoming" | "pending" | "saved" | "none" | "manual";
export const TRANSCRIPT_LABEL: Record<TranscriptStatus, string> = {
  upcoming: "Upcoming", pending: "Transcript pending", saved: "Transcript saved", none: "No transcript", manual: "Minutes typed",
};

/** One Meet in a list (the Meets page, a follow-up's Meets card). */
export type MeetRow = {
  meetingId: string; meetId: string | null; leadId: string; assignmentId: string | null; leadNo: string; prospect: string;
  topic: string; startTime: string; durationMin: number; meetUrl: string; calendarUrl: string | null;
  hostName: string; ownerName: string | null; status: TranscriptStatus;
  recordingUrl: string | null; transcriptUrl: string | null;
  startedAt: string | null; endedAt: string | null; attendees: string[];
  hasSummary: boolean; savedAt: string | null; actions: number; views: number;
  /** He may save a summary and action points (lead owner, host, his Manager or Admin). */
  canEdit: boolean;
};
export type MeetsView = { scope: string; rows: MeetRow[]; aiReady: boolean };

export type MeetAction = { text: string; ownerId: string | null; dueAt: string | null; followupId?: string | null };
export type MeetDetail = MeetRow & {
  invited: { name: string; role: string; via: string }[]; inviteMessage: string;
  summary: string; actionItems: MeetAction[]; aiDrafted: boolean; checkNote: string | null; checkedAt: string | null;
  stageId: string | null; productId: string | null;
  recentViews: { by: string; at: string }[];
};

/** What the Meet window (R5) needs to open. */
export type MeetPrep = {
  leadId: string; assignmentId: string; followUpId: string | null;
  prospect: string; phone: string; email: string; company: string;
  ambassador: { name: string; phone: string; email: string } | null;
  manager: { name: string; email: string } | null;
  sender: string; topic: string;
  /** Default length (LMS rule "Meet length"). */
  minutes: number;
  /** Message templates (phase 7 "Meet invite"), when an admin has set them up. */
  templates: { whatsapp: string | null; email: { subject: string; body: string } | null };
};
export type MeetInput = {
  leadId: string; assignmentId: string; followUpId: string | null;
  when: "now" | "schedule"; startLocal: string; duration: number; topic: string;
  inviteAmbassador: boolean; inviteManager: boolean; extraEmails: string; message: string;
};
export type MeetCreated = { meetUrl: string; startTime: string; message: string; phone: string; email: string; subject: string; text: string; notice: string };

export const DEFAULT_INVITE = "Hi {{prospect}}, {{owner}} from Altus here. Join me for a short demo{{time}}: {{meet_link}}. This call is transcribed for our records.";
const first = (n: string) => n.trim().split(/\s+/)[0] || n;
/** The invite text, from the admin's template or the default. Always says the call is transcribed. */
export function inviteText(template: string | null, o: { prospect: string; owner: string; link: string; when: string | null }) {
  const vars: Record<string, string> = { prospect: first(o.prospect) || "there", owner: first(o.owner) || "Altus", meet_link: o.link, link: o.link, time: o.when ? ` on ${o.when}` : "" };
  const text = (template || DEFAULT_INVITE).replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, k: string) => vars[k.toLowerCase()] ?? "").trim();
  return /transcrib/i.test(text) ? text : `${text}\nThis call is transcribed for our records.`;
}

/** "YYYY-MM-DDTHH:mm" in India time, as the CRM's Meet action expects. */
export function istLocal(d: Date) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}
export const istToIso = (local: string) => new Date(`${local}:00+05:30`).toISOString();

/** The meeting code of a Meet link: https://meet.google.com/abc-defg-hij → abc-defg-hij. */
export function meetCode(url: string) {
  const m = /meet\.google\.com\/([a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4})/i.exec(url ?? "");
  return m ? m[1].toLowerCase() : null;
}
/** The document id of a Google Docs link. */
export function docId(url: string | null) {
  const m = /\/document\/d\/([A-Za-z0-9_-]{20,})/.exec(url ?? "") ?? /[?&]id=([A-Za-z0-9_-]{20,})/.exec(url ?? "");
  return m ? m[1] : null;
}

/** Transcript entries → readable text: "[10:32] Mayur: …", consecutive lines of one speaker merged. */
export function transcriptFrom(entries: { speaker: string; text: string; at: string | null }[]) {
  const out: string[] = []; let last = "";
  for (const e of entries) {
    const t = e.text.trim(); if (!t) continue;
    if (e.speaker === last && out.length) { out[out.length - 1] += ` ${t}`; continue; }
    const time = e.at ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(e.at)) : "";
    out.push(`${time ? `[${time}] ` : ""}${e.speaker || "Speaker"}: ${t}`); last = e.speaker;
  }
  return out.join("\n");
}

export const MAX_ACTIONS = 15;
/** Cleans the action points a Sales Executive saves: text required, at most 15, owner and due kept when valid. */
export function cleanActions(raw: unknown): MeetAction[] {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return (Array.isArray(raw) ? raw : []).map((a) => {
    const x = (a ?? {}) as Record<string, unknown>;
    const due = String(x.dueAt ?? "").trim();
    return {
      text: String(x.text ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
      ownerId: UUID.test(String(x.ownerId ?? "")) ? String(x.ownerId) : null,
      dueAt: due && !Number.isNaN(new Date(due).getTime()) ? new Date(due).toISOString() : null,
      followupId: UUID.test(String(x.followupId ?? "")) ? String(x.followupId) : null,
    };
  }).filter((a) => a.text).slice(0, MAX_ACTIONS);
}
