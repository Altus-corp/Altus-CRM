// Inbox message parsing — ported from Marketing-Manager lib/inbox-parse.ts (itself a port of Kartik's AltusCampaign
// reply_parser.py). Pure: no network, no database. Opt-out intent is read ONLY from the reply's own new text (quoted
// history stripped first). DSN: 5.x.x = hard bounce, 4.x.x = delay (not a bounce) unless a later "gave up" notice makes it
// final. Auto-replies / out-of-office are ignored. Callers restrict hits to addresses we actually emailed.
// Change from the original: our own mailbox addresses come from email_accounts (the `own` set), not a fixed list.
export type Own = ReadonlySet<string>;

const OPTOUT_RE = new RegExp(
  String.raw`\b(no,?\s+thanks?|no\s+thank\s+you|not\s+interested|unsubscribe|opt[\s-]?out|` +
  String.raw`remove\s+me|please\s+remove|remov(?:e|ed)\s+(?:me|my\s+(?:name|email|address)|from)|take\s+me\s+off|` +
  String.raw`stop\s+(?:e-?mailing|sending|contacting|(?:this|these|all)\s*(?:e-?mails?|mails?|messages?)?|e-?mails?|mails?|messages?)|` +
  String.raw`do\s+not\s+(?:e-?mail|contact|send))\b`, "i");
const BARE_NO_RE = /^\s*no(?:\s*[.!]+\s*)?$/i;
const STANDALONE_RE = /^\s*(?:please\s+)?(stop|remove|unsubscribe|opt[\s-]?out)[.!]?\s*$/i;
const QUOTE_START_RE = /^(on .{3,200}wrote:\s*$|-{2,}\s*original message\s*-{2,}|from:\s.+|sent:\s.+|_{5,}|-- ?$|sent from my )/i;
const AUTO_SUBJ_RE = /^\s*(?:(?:automatic|automated)\s+reply|auto(?:matic)?\s*reply|auto:|out\s*of\s*office|out-of-office|ooo:|vacation\s+(?:reply|response)|abwesend)/i;
const AUTO_BODY_RE = /\b(out of (?:the )?office|i am (?:currently )?(?:away|out of the office)|(?:this is an )?automatic(?:ally generated)? (?:reply|response)|automated (?:reply|response)|on vacation|on leave until)\b/i;
const EMAIL_RE_G = /[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}/gi;
const EMAIL_FULL = /^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$/i;
const STATUS_RE = /^Status:\s*([245])\.(\d{1,3})\.(\d{1,3})/im;
const FINAL_RE = /^(?:Final|Original)-Recipient:\s*(?:rfc822;)?\s*<?([^>\s;]+)>?/im;
const MSGID_RE = /<[^<>\s]+>/g;
const GAVE_UP_RE = /\b(gave up|giving up|i['’]?m giving up|retry time limit exceeded|delivery (?:has )?permanently failed|permanent (?:failure|error)|will not be delivered|could not be delivered|message expired|the following (?:message|recipient).*(?:permanent|failed permanently))\b/i;
const DELAY_SUBJ_RE = /delivery status notification \(delay\)|delayed mail|will try again/i;
const FAILURE_SUBJ_RE = /delivery status notification \(failure\)|undeliverable|mail delivery failed|returned mail|delivery failure/i;

// ---------------- minimal MIME reader (what Python's email package gave the Kartik scripts) ----------------
export interface Part { headers: Map<string, string[]>; type: string; params: Record<string, string>; body: Buffer; children: Part[] }

function decodeCharset(buf: Buffer, charset?: string): string {
  const cs = (charset || "utf-8").toLowerCase().replace(/^"|"$/g, "");
  try { return new TextDecoder(cs === "us-ascii" || cs === "ascii" ? "utf-8" : cs).decode(buf); } catch { return buf.toString("utf8"); }
}
function decodeWords(s: string): string {
  return s.replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=(\s+(?==\?))?/g, (_m, cs: string, enc: string, txt: string) => {
    try {
      const bytes = enc.toUpperCase() === "B" ? Buffer.from(txt, "base64")
        : Buffer.from(txt.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1");
      return decodeCharset(bytes, cs.split("*")[0]);
    } catch { return txt; }
  });
}
function parseHeaderBlock(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const unfolded = text.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const i = line.indexOf(":"); if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase(); const v = line.slice(i + 1).trim();
    out.set(k, [...(out.get(k) ?? []), v]);
  }
  return out;
}
function parseParams(v: string): { value: string; params: Record<string, string> } {
  const [value, ...rest] = v.split(";");
  const params: Record<string, string> = {};
  for (const p of rest) { const i = p.indexOf("="); if (i > 0) params[p.slice(0, i).trim().toLowerCase().replace(/\*$/, "")] = p.slice(i + 1).trim().replace(/^"|"$/g, ""); }
  return { value: (value || "").trim().toLowerCase(), params };
}
function decodeTransfer(body: Buffer, cte: string): Buffer {
  const e = cte.toLowerCase();
  if (e === "base64") return Buffer.from(body.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, ""), "base64");
  if (e === "quoted-printable") {
    const s = body.toString("latin1").replace(/=\r?\n/g, "");
    return Buffer.from(s.replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1");
  }
  return body;
}
export function parseMime(raw: Buffer, depth = 0): Part {
  const s = raw.toString("latin1");
  const m = /\r?\n\r?\n/.exec(s);
  const headText = m ? s.slice(0, m.index) : s;
  const bodyRaw = m ? raw.subarray(Buffer.byteLength(s.slice(0, m.index + m[0].length), "latin1")) : Buffer.alloc(0);
  const headers = parseHeaderBlock(headText);
  const ct = parseParams(headers.get("content-type")?.[0] ?? "text/plain");
  const part: Part = { headers, type: ct.value || "text/plain", params: ct.params, body: decodeTransfer(bodyRaw, headers.get("content-transfer-encoding")?.[0] ?? ""), children: [] };
  if (depth > 8) return part;
  if (part.type.startsWith("multipart/") && ct.params.boundary) {
    const b = "--" + ct.params.boundary; const txt = bodyRaw.toString("latin1");
    const pieces = txt.split(b).slice(1);
    for (const piece of pieces) {
      if (piece.startsWith("--")) break;
      const chunk = piece.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      part.children.push(parseMime(Buffer.from(chunk, "latin1"), depth + 1));
    }
  } else if (part.type === "message/rfc822") {
    part.children.push(parseMime(part.body, depth + 1));
  }
  return part;
}
export function walk(p: Part): Part[] { return [p, ...p.children.flatMap(walk)]; }
export const header = (p: Part, name: string) => decodeWords(p.headers.get(name.toLowerCase())?.[0] ?? "");
export const isAttachment = (p: Part) => /attachment/i.test(p.headers.get("content-disposition")?.[0] ?? "") || !!parseParams(p.headers.get("content-disposition")?.[0] ?? "").params.filename || !!p.params.name;
export const contentText = (p: Part) => decodeCharset(p.body, p.params.charset);

export function parseAddr(v: string): string {
  const m = /<([^<>]+)>/.exec(v); const a = (m ? m[1] : v).trim();
  const e = /[^\s"<>(),;:]+@[^\s"<>(),;:]+/.exec(a); return (e ? e[0] : "").toLowerCase();
}

// ---------------- reply_parser.py ----------------
export function textOf(msg: Part): string {
  let part: Part | undefined;
  const all = walk(msg);
  if (msg.children.length) {
    part = all.find((p) => p.type === "text/plain" && !isAttachment(p));
    if (!part) part = all.find((p) => p.type === "text/html");
  } else part = msg;
  if (!part) return "";
  let t = contentText(part);
  if (part.type === "text/html") {
    t = t.replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "\n").replace(/<div class="?gmail_quote[\s\S]*/i, "\n")
      .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, " ");
  }
  return t;
}
export function newText(body: string): string {
  const out: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const s = line.trim();
    if (s.startsWith(">")) break;
    if (QUOTE_START_RE.test(s)) break;
    out.push(line);
  }
  return out.join("\n").trim();
}
export function isAutoReply(msg: Part, bodyChecked = true): boolean {
  const auto = header(msg, "Auto-Submitted").trim().toLowerCase();
  if (auto && auto !== "no") return true;
  for (const h of ["X-Autoreply", "X-Autorespond", "X-Auto-Reply", "X-Autoresponse"]) if (header(msg, h).trim()) return true;
  const prec = header(msg, "Precedence").trim().toLowerCase();
  if (["auto_reply", "auto-reply", "autoreply", "auto", "bulk"].includes(prec)) return true;
  if (AUTO_SUBJ_RE.test(header(msg, "Subject"))) return true;
  if (bodyChecked && AUTO_BODY_RE.test(newText(textOf(msg)))) return true;
  return false;
}
const firstLine = (fresh: string) => fresh.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
export function isOptoutText(fresh: string, subj = "", isReplySubject = false): boolean {
  const fl = firstLine(fresh);
  if (OPTOUT_RE.test(fresh) || STANDALONE_RE.test(fl) || BARE_NO_RE.test(fl)) return true;
  if (fresh && BARE_NO_RE.test(fresh.trim())) return true;
  if (isReplySubject) return false;
  const sc = subj.replace(/^(re|fwd?|aw)\s*:\s*/i, "");
  return OPTOUT_RE.test(sc) || BARE_NO_RE.test(sc.trim()) || STANDALONE_RE.test(sc.trim());
}
export function shortQuote(fresh: string, limit = 80): string {
  const first = firstLine(fresh) || (fresh || "").trim().replace(/\s+/g, " ");
  const m = /^(no[.!]*)(\s|$)/i.exec(first.trim());
  let q: string;
  if (m && (BARE_NO_RE.test(first.trim()) || /[*|]|@|https?:\/\/|sales head|engineer|contractor|mobile|phone|\bmo:/i.test(first))) q = m[1];
  else q = first.replace(/\s+/g, " ").trim();
  if (q.length > limit) q = q.slice(0, limit - 1).trimEnd() + "…";
  return q;
}
export function messageTime(msg: Part): Date | null {
  const raw = header(msg, "Date").trim(); if (!raw) return null;
  const d = new Date(raw.replace(/\s*\([^)]*\)\s*$/, "")); return Number.isNaN(+d) ? null : d;
}
export interface OptoutHit { email: string; quote: string; at: Date | null }
export function parseOptoutHit(msg: Part, ownUser: string, OWN: Own): OptoutHit | null {
  if (isAutoReply(msg)) return null;
  const addr = parseAddr(header(msg, "From"));
  if (!addr || OWN.has(addr) || addr === ownUser.toLowerCase() || addr.includes("mailer-daemon") || addr.includes("postmaster")) return null;
  const subj = header(msg, "Subject");
  const fresh = newText(textOf(msg));
  const isRe = /^\s*re\s*:/i.test(subj);
  if (!isOptoutText(fresh, subj, isRe)) return null;
  return { email: addr, quote: shortQuote(fresh || subj), at: messageTime(msg) };
}

export interface Dsn { hard: string[]; delay: string[]; unresolved: boolean; at: Date | null; finalAfterDelay: boolean }
const uniq = (xs: string[]) => [...new Set(xs)];
export function parseDsn(msg: Part, OWN: Own): Omit<Dsn, "finalAfterDelay"> {
  let hard: string[] = []; let delay: string[] = [];
  const blocks: string[] = [];
  for (const p of walk(msg)) if (p.type === "message/delivery-status") blocks.push(...contentText(p).split(/\r?\n\s*\r?\n/));
  for (const b of blocks) {
    const rec = FINAL_RE.exec(b); const st = STATUS_RE.exec(b);
    if (!rec || !st) continue;
    const em = rec[1].toLowerCase();
    if (st[1] === "5") hard.push(em); else if (st[1] === "4") delay.push(em);
  }
  const xf = header(msg, "X-Failed-Recipients");
  if (xf && !hard.length) {
    const body = textOf(msg);
    if (!/\b4\.\d\.\d\b|delay|will retry|still trying/i.test(body)) hard.push(...(xf.match(EMAIL_RE_G) ?? []).map((e) => e.toLowerCase()));
  }
  hard = uniq(hard).filter((e) => !OWN.has(e));
  delay = uniq(delay).filter((e) => !OWN.has(e) && !hard.includes(e));
  return { hard, delay, unresolved: !hard.length && !delay.length, at: messageTime(msg) };
}
export function parseBounceNotice(raw: Buffer, OWN: Own, msg = parseMime(raw)): Dsn {
  const d: Dsn = { ...parseDsn(msg, OWN), finalAfterDelay: false };
  const subj = header(msg, "Subject"); const body = textOf(msg); const blob = raw.toString("utf8");
  const text = subj + "\n" + body + "\n" + blob;
  const isDelaySubj = DELAY_SUBJ_RE.test(subj);
  let isFinal = FAILURE_SUBJ_RE.test(subj) || GAVE_UP_RE.test(text);
  if (isDelaySubj && !GAVE_UP_RE.test(text)) isFinal = false;
  d.finalAfterDelay = isFinal && (d.delay.length > 0 || /inbox (?:is )?full|out of storage|mailbox (?:is )?full|over quota|4\.2\.2/i.test(text));
  if (isFinal) {
    let extra = [...d.hard];
    const xf = header(msg, "X-Failed-Recipients");
    if (xf) extra.push(...(xf.match(EMAIL_RE_G) ?? []).map((e) => e.toLowerCase()));
    for (const e of d.delay) if (!extra.includes(e)) extra.push(e);
    if (!extra.length) { const rec = FINAL_RE.exec(blob); if (rec) extra.push(rec[1].toLowerCase()); }
    extra = uniq(extra).filter((e) => e && !OWN.has(e));
    d.hard = extra; d.delay = d.delay.filter((e) => !extra.includes(e)); d.unresolved = !d.hard.length;
  }
  return d;
}
export function normalizeMsgid(s: string): string {
  let v = (s || "").trim().toLowerCase(); if (!v) return "";
  if (v[0] !== "<") v = "<" + v; if (v[v.length - 1] !== ">") v += ">"; return v;
}
export function messageIdsReferenced(msg: Part): string[] {
  const ids: string[] = [];
  for (const h of ["In-Reply-To", "References"]) for (const m of (msg.headers.get(h.toLowerCase())?.join(" ") ?? "").match(MSGID_RE) ?? []) {
    const n = normalizeMsgid(m); if (n && !ids.includes(n)) ids.push(n);
  }
  return ids;
}
/** Original campaign recipient(s): thread Message-IDs first (reply from a different address), else the From address. */
export function targetsForReply(msg: Part, fromAddr: string, eligible: Set<string>, msgidIndex: Map<string, string>, OWN: Own): { emails: string[]; by: "thread" | "from" | null; mid: string | null } {
  const originals: string[] = []; let mid: string | null = null;
  for (const id of messageIdsReferenced(msg)) {
    const em = (msgidIndex.get(id) ?? "").trim().toLowerCase();
    if (em && !originals.includes(em) && !OWN.has(em) && eligible.has(em)) { originals.push(em); mid ??= id; }
  }
  if (originals.length) return { emails: originals, by: "thread", mid };
  const f = (fromAddr || "").trim().toLowerCase();
  if (f && eligible.has(f)) return { emails: [f], by: "from", mid: null };
  return { emails: [], by: null, mid: null };
}
export const isBounceSender = (fromHeader: string) => /(mailer-daemon|postmaster)/i.test(fromHeader);
export const emailLike = (s: string) => EMAIL_FULL.test(s);

const IST_FMT = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
export function formatIst(d: Date | null): string {
  const p = Object.fromEntries(IST_FMT.formatToParts(d ?? new Date()).map((x) => [x.type, x.value]));
  return `${p.day} ${p.month} ${p.year} ${p.hour}:${p.minute} ${String(p.dayPeriod || "").toUpperCase()}`;
}
export const optoutRemark = (quote: string, inbox: string, at: Date | null) => {
  let q = (quote || "no").replace(/\n/g, " ").trim(); if (q.length > 80) q = q.slice(0, 79).trimEnd() + "…";
  return `Opt-out reply "${q}" on ${inbox}, ${formatIst(at)} IST (inbox check)`;
};
export const bounceRemark = (inbox: string, at: Date | null, finalAfterDelay: boolean) => finalAfterDelay
  ? `Bounce: delayed delivery later failed (inbox full / 4.x.x became final) on ${inbox}, ${formatIst(at)} IST (inbox check)`
  : `Hard bounce (DSN 5.x.x) on ${inbox}, ${formatIst(at)} IST (inbox check)`;
