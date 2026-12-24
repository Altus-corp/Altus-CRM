import "server-only";
// Reads what Google saved after a Meet (phase 9 · F10.06): when the call really started and ended, who
// joined, and the transcript. Uses the same Google account and settings as the CRM's own Meet code
// (app/lib/google-calendar.ts: GOOGLE_CALENDAR_CLIENT_ID / _SECRET / _REFRESH_TOKEN), read only:
//   1. the Meet REST API (conference records, participants, transcript entries) — works for Meets the
//      CRM created through the Meet API, which is how the CRM creates them;
//   2. else the transcript Google Doc the CRM's cron found (Drive export; needs Drive read access).
// Nothing here throws: a missing permission or an unfinished transcript comes back as a note.
import { meetCode, docId, transcriptFrom } from "./meet-types";

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const TIMEOUT = 15_000;

async function accessToken(): Promise<string | null> {
  const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_CALENDAR_REFRESH_TOKEN?.trim();
  if (!clientId || !clientSecret || !refreshToken) return null;
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
      cache: "no-store", signal: AbortSignal.timeout(TIMEOUT),
    });
    const j = (await res.json().catch(() => ({}))) as Raw;
    return res.ok && j.access_token ? s(j.access_token) : null;
  } catch { return null; }
}

async function get(token: string, url: string): Promise<{ ok: boolean; status: number; json: Raw }> {
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
    return { ok: res.ok, status: res.status, json: (await res.json().catch(() => ({}))) as Raw };
  } catch { return { ok: false, status: 0, json: {} }; }
}
/** Every page of a Meet API list. */
async function list(token: string, url: string, key: string, max = 20): Promise<{ ok: boolean; status: number; items: Raw[] }> {
  const items: Raw[] = []; let page = "";
  for (let i = 0; i < max; i++) {
    const r = await get(token, `${url}${url.includes("?") ? "&" : "?"}pageSize=100${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
    if (!r.ok) return { ok: false, status: r.status, items };
    items.push(...((r.json[key] as Raw[] | undefined) ?? []));
    page = s(r.json.nextPageToken); if (!page) break;
  }
  return { ok: true, status: 200, items };
}

const nameOf = (p: Raw) => s((p.signedinUser as Raw | undefined)?.displayName) || s((p.anonymousUser as Raw | undefined)?.displayName) || s((p.phoneUser as Raw | undefined)?.displayName) || "Guest";

export type MeetArtifacts = {
  /** done: a transcript was read · waiting: not ready yet · none: the call happened with no transcript
   * · error: Google could not be asked (see note). */
  state: "done" | "waiting" | "none" | "error";
  text: string | null; source: "meet" | "doc" | null;
  startedAt: string | null; endedAt: string | null; attendees: string[]; note: string | null;
};

export async function readMeetArtifacts(meetUrl: string, transcriptDocUrl: string | null): Promise<MeetArtifacts> {
  const out: MeetArtifacts = { state: "waiting", text: null, source: null, startedAt: null, endedAt: null, attendees: [], note: null };
  const token = await accessToken();
  if (!token) return { ...out, state: "error", note: "Google Meet is not set up on this server (Google Calendar credentials missing)." };
  const code = meetCode(meetUrl);

  // 1 · Meet API: the conference record of this meeting code, its participants and transcript entries.
  let meetApiNote: string | null = null;
  if (code) {
    const recs = await list(token, `https://meet.googleapis.com/v2/conferenceRecords?filter=${encodeURIComponent(`space.meeting_code="${code}"`)}`, "conferenceRecords", 2);
    if (!recs.ok) meetApiNote = recs.status === 403 || recs.status === 401 ? "Google did not allow reading this Meet's records." : "Google Meet could not be reached.";
    else if (!recs.items.length) return { ...out, note: "Nobody has joined this Meet yet." };
    else {
      const rec = [...recs.items].sort((a, b) => s(b.startTime).localeCompare(s(a.startTime)))[0];
      out.startedAt = s(rec.startTime) || null; out.endedAt = s(rec.endTime) || null;
      const parts = await list(token, `https://meet.googleapis.com/v2/${s(rec.name)}/participants`, "participants");
      const who = new Map(parts.items.map((p) => [s(p.name), nameOf(p)]));
      out.attendees = [...new Set(who.values())];
      if (!out.endedAt) return { ...out, note: "The call is still going on." };
      const trs = await list(token, `https://meet.googleapis.com/v2/${s(rec.name)}/transcripts`, "transcripts", 2);
      if (trs.ok && trs.items.length) {
        const done = trs.items.filter((t) => s(t.state) === "FILE_GENERATED" || s(t.state) === "ENDED");
        if (!done.length) return { ...out, note: "Google is still preparing the transcript." };
        const entries: { speaker: string; text: string; at: string | null }[] = [];
        for (const t of done) {
          const es = await list(token, `https://meet.googleapis.com/v2/${s(t.name)}/entries`, "transcriptEntries", 40);
          es.items.forEach((e) => entries.push({ speaker: who.get(s(e.participant)) ?? "Speaker", text: s(e.text), at: s(e.startTime) || null }));
        }
        entries.sort((a, b) => s(a.at).localeCompare(s(b.at)));
        const text = transcriptFrom(entries);
        if (text) return { ...out, state: "done", text, source: "meet" };
        if (s(done[0].state) === "ENDED") return { ...out, note: "Google is still preparing the transcript." };
      } else if (trs.ok && !trs.items.length && !transcriptDocUrl) {
        const endedHoursAgo = (Date.now() - new Date(out.endedAt).getTime()) / 3600_000;
        // Google adds the transcript within minutes of the call; none after a few hours means it was off.
        if (endedHoursAgo > 3) return { ...out, state: "none", note: "Transcription was not on for this call." };
        return { ...out, note: "Waiting for Google to add the transcript." };
      }
    }
  }

  // 2 · the transcript Google Doc found by the CRM's cron.
  const doc = docId(transcriptDocUrl);
  if (doc) {
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc)}/export?mimeType=text/plain`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
      if (res.ok) { const text = (await res.text()).trim(); if (text) return { ...out, state: "done", text: text.slice(0, 400000), source: "doc" }; }
      else return { ...out, state: meetApiNote ? "error" : out.state, note: res.status === 403 || res.status === 401 ? "The transcript is a Google Doc, but the CRM's Google account has no Drive read access. Open it from the link." : "The transcript document could not be read." };
    } catch { return { ...out, state: "error", note: "The transcript document could not be read." }; }
  }
  return { ...out, state: meetApiNote ? "error" : out.state, note: meetApiNote ?? out.note ?? "Waiting for Google to add the transcript." };
}
