// Altus CRM v2 — visiting card scan for the Add Contact tab. No AI/LLM involved.
//
// Two different OCR engines, split by environment (see ON_VERCEL below):
// - In production (Vercel): OCR.space (a free hosted OCR API) is the ONLY engine, and OCR_SPACE_API_KEY is
//   required. tesseract.js's Node implementation runs its engine inside a worker_threads.Worker, which
//   crashes on Vercel's runtime (`Cannot find module '..'` from Vercel's own module loader) — a platform
//   incompatibility, not something fixable by bundling more files, so it cannot be used there at all.
// - Locally (`next dev`): tesseract.js runs fine in a normal Node process — free, no signup, no network
//   needed. Busy cards (lots of text) still escalate to OCR.space as a sharper second pass if a key is
//   configured, same as before.
// A few regexes/heuristics then guess which recognized line is the email, phone, name and company — the UI
// always shows the guesses for the user to fix before applying, so an imperfect guess is a quick edit, not a
// wrong save.
//
// OCR.space key: free sign-up at https://ocr.space/ocrapi/freekey (no card required, 25,000 requests/month),
// set as OCR_SPACE_API_KEY. Required in Vercel's environment variables for scanning to work in production.
import path from "node:path";
import { createWorker } from "tesseract.js";
import { requireUser } from "@/app/lib/auth";

export const maxDuration = 60;

type CardImage = { dataUrl: string };
type Body = { front?: CardImage; back?: CardImage };
export type ScannedFields = { firstName: string; lastName: string; email: string; phone: string; company: string };
type OcrSpaceResult = { ParsedResults?: { ParsedText?: string }[]; IsErroredOnProcessing?: boolean; ErrorMessage?: string | string[] };

const EMAIL_RE = /[a-zA-Z0-9.+_-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(\+?\d[\d\s().-]{7,}\d)/g;
// A line explicitly labelled as the card holder's own number ("M:", "Mobile:", "Cell:") — checked against
// the *line* a phone match came from, not the match text itself, since the label always sits before the
// digits. This matters because an untagged office line with an STD code ("022-4970 1789", 11 digits) is
// often numerically longer than the holder's own mobile ("75066 87314", 10 digits), so the old "longest
// digit run wins" fallback picked the office line over the holder's own number on several real cards.
const MOBILE_LABEL_RE = /\b(mobile|cell|m)\s*[:.]/i;
// A line starting with a landline-style label — deprioritised the same way mobile lines are prioritised.
const LANDLINE_LABEL_RE = /\b(tel|phone|office|landline|fax)\s*[:.]/i;
// Mailbox-style addresses (info@, sales@, enquiry@...) are a company's generic inbox, not the card holder's
// own — several cards print both; when a non-generic email is also present, prefer that one.
const GENERIC_EMAIL_RE = /^(info|sales|enquiry|enquiries|support|contact|admin|hello|office|help|care|mail)@/i;
// Strong legal-entity suffixes only — generic words like "technology"/"solutions"/"services" are left out
// because they show up just as often in a tagline ("Your Technology Partner") as in an actual company name,
// and a false match there would steal the company slot from the real header line. Professional-services
// firms (CAs, advocates, architects) print their practice type instead of a Pvt/Ltd suffix, so those are
// treated the same way.
const COMPANY_SUFFIX_RE = /\b(pvt\.?|private|ltd\.?|limited|llp|plc|llc|inc\.?|incorporated|corp\.?|corporation|enterprises?|industr(y|ies)|group|holdings?|associates?|consultants?|chartered accountants?|advocates?|solicitors?|architects?)\b/i;
const URLISH_RE = /^https?:\/\/|^www\.|^[a-z0-9.-]+\.(com|in|co|net|org|io)\b/i;
// Marketing/tagline lines ("Your Technology Partner", "Trusted since 1998") — never a name or company value,
// just noise that happens to be short and letters-only enough to otherwise look like a candidate for either.
const TAGLINE_RE = /\b(your|we are|trusted|leading|innovative|committed|excellence|quality|since\s*\d{4}|est\.?\s*\d{4})\b/i;
// Words that only ever show up in a job title or an org's own name, never in a person's name — used to keep
// "Business Development Manager" or "OM SAI CORPORATION" from being mistaken for the card holder's name.
const NOT_NAME_RE = /\b(manager|director|officer|founder|owner|proprietor|ceo|coo|cto|cfo|president|partner|partners|consultant|engineer|developer|analyst|specialist|representative|associate|assistant|supervisor|lead|chief|executive|head|advisor|administrator|coordinator|designer|architect|technician|sales|marketing|business|development|operations|finance|admin|support|technology|technologies|solutions?|services?|systems?|group|industries|enterprises?|corporation|company|pvt|ltd|llc|inc|private|limited)\b/i;
// A person's name on a card is 2-3 Title Case words ("Sonali Kubde") — not ALL CAPS (that's usually a logo/
// company lockup) and not a single word (that's usually an acronym like "OSG").
const NAME_SHAPE_RE = /^[A-Z][a-zA-Z'.-]*(?:\s+[A-Z][a-zA-Z'.-]*){1,2}$/;

// Many card layouts put a vertical divider bar before each contact line ("| Sujit Bathe", "| Phone: ...") to
// separate two columns — tesseract reads that divider as a literal leading "|" (or similar stray mark), which
// then fails the name-shape regex below since it requires the line to *start* with a capital letter. Only
// unambiguous divider glyphs are stripped — not single letters like "I"/"l", which are legitimate line starts
// ("IT Infrastructure") and would otherwise get mangled.
const LEADING_DIVIDER_RE = /^[|¦!¡┃║;:,.]+\s*/;

function parseFields(text: string): ScannedFields {
  const lines = text.split(/\r?\n/).map((l) => l.trim().replace(LEADING_DIVIDER_RE, "").trim()).filter(Boolean).filter((l) => !TAGLINE_RE.test(l));

  // Prefer a personal-looking email over a generic company mailbox when a card prints both.
  const emailMatches = [...new Set([...text.matchAll(EMAIL_RE)].map((m) => m[0]))];
  const email = emailMatches.find((e) => !GENERIC_EMAIL_RE.test(e)) ?? emailMatches[0] ?? "";

  // A phone match is judged by the line it came from: a line labelled Mobile/Cell/"M:" wins outright, a
  // "+"-prefixed number (almost always the holder's personal line) wins next, and only once neither is
  // present does it fall back to the longest digit run — which otherwise tends to pick an office landline
  // (longer due to its STD code) over the holder's own mobile.
  const phoneCandidates = lines.flatMap((line) => [...line.matchAll(PHONE_RE)].map((m) => ({ match: m[0], line })));
  const phoneMatch =
    phoneCandidates.find((c) => MOBILE_LABEL_RE.test(c.line))?.match ??
    phoneCandidates.find((c) => c.match.trim().startsWith("+"))?.match ??
    phoneCandidates.filter((c) => !LANDLINE_LABEL_RE.test(c.line)).sort((a, b) => b.match.replace(/\D/g, "").length - a.match.replace(/\D/g, "").length)[0]?.match ??
    phoneCandidates.sort((a, b) => b.match.replace(/\D/g, "").length - a.match.replace(/\D/g, "").length)[0]?.match ??
    "";
  const phone = phoneMatch.replace(/[^\d+]/g, "");
  const phoneMatches = phoneCandidates.map((c) => c.match);

  // Lines that are "used up" by the email/phone matches (or look like a URL/address) are taken out of the
  // running for name/company, since a card's contact-detail line is rarely also its name or company line.
  const remaining = lines.filter((l) => !(email && l.includes(email)) && !phoneMatches.some((p) => l.includes(p)) && !URLISH_RE.test(l));

  let company = remaining.find((l) => COMPANY_SUFFIX_RE.test(l)) ?? "";
  // Cards usually print the company name in all-caps/larger type even without a Pvt/Ltd-style suffix —
  // fall back to the longest all-caps line left once the obvious contact-detail lines are removed.
  if (!company) {
    const caps = remaining.filter((l) => l.length > 3 && l === l.toUpperCase() && /[A-Z]/.test(l) && l !== l.replace(/[a-z]/g, ""));
    company = caps.sort((a, b) => b.length - a.length)[0] ?? "";
  }
  const nameLine = remaining.find((l) => l !== company && NAME_SHAPE_RE.test(l) && l !== l.toUpperCase() && !NOT_NAME_RE.test(l)) ?? "";
  const [firstName = "", ...rest] = nameLine.split(/\s+/).filter(Boolean);
  return { firstName, lastName: rest.join(" "), email, phone, company };
}

// Past this much text, or below this confidence, a card is "busy" enough that tesseract tends to mangle
// it (merged columns, misread digits in long number strings, etc.) — worth a sharper second pass.
const BUSY_TEXT_LENGTH = 350;
const BUSY_LINE_COUNT = 14;
const LOW_CONFIDENCE = 65;

async function ocrSpaceText(apiKey: string, dataUrl: string): Promise<string> {
  const form = new FormData();
  form.set("apikey", apiKey);
  form.set("base64Image", dataUrl);
  form.set("language", "eng");
  form.set("OCREngine", "2");
  form.set("scale", "true");
  // Without an explicit timeout, a slow or unresponsive OCR.space call hangs the whole request until
  // Vercel's own function timeout kills it — which looks to the user like the scan is stuck on "Reading…"
  // forever instead of falling back to the tesseract reading already in hand.
  const r = await fetch("https://api.ocr.space/parse/image", { method: "POST", body: form, signal: AbortSignal.timeout(20_000) });
  const j = (await r.json()) as OcrSpaceResult;
  if (j.IsErroredOnProcessing) throw new Error([j.ErrorMessage].flat().filter(Boolean).join(" ") || "OCR failed.");
  return j.ParsedResults?.[0]?.ParsedText ?? "";
}

// Neither tesseract.js's worker setup nor its recognize() call accept an abort signal, so a stuck step
// (e.g. the self-fetch of our own /tessdata file hanging on a cold/misconfigured deployment) would otherwise
// leave the request pending until Vercel's platform-level limit kills the function outright — which drops the
// connection with no response at all, so the browser just shows "Reading…" forever with no way to tell why.
// Racing each step against this gives the client an actual error message instead, naming which step stalled.
function withTimeout<T>(promise: Promise<T>, ms: number, step: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`Scanning timed out while ${step}. Try again, or use a clearer photo.`)), ms)),
  ]);
}

// tesseract.js's Node implementation runs its OCR engine inside a worker_threads.Worker started from a
// runtime-built file path. On Vercel's deployed functions that crashes outright — `Cannot find module '..'`
// thrown from inside Vercel's own module loader (confirmed from a real production log) — because Vercel's
// runtime doesn't correctly resolve a relative require() made from a dynamically-started worker thread. No
// amount of bundling the right files fixes this; it's a platform incompatibility with how tesseract.js is
// built for Node, not a missing-file problem. `VERCEL` is a platform-set env var present in every Vercel
// deployment (production and preview) but not in local `next dev`, so it reliably tells the two apart.
const ON_VERCEL = Boolean(process.env.VERCEL);

async function recognizeImages(images: string[]): Promise<string> {
  const apiKey = process.env.OCR_SPACE_API_KEY?.trim();

  if (ON_VERCEL) {
    // OCR.space is a plain HTTPS call with no native module or worker thread involved, so it's the only
    // engine that actually works on Vercel — required here, not just an optional sharper second pass.
    if (!apiKey) throw new Error("Card scanning isn't configured on this server. Set OCR_SPACE_API_KEY in Vercel's environment variables.");
    return (await Promise.all(images.map((img) => withTimeout(ocrSpaceText(apiKey, img), 25_000, "reading the card image")))).join("\n").trim();
  }

  // Local dev: a normal Node process, not Vercel's sandboxed runtime, so tesseract.js's worker thread works
  // fine here — read the trained-data file straight off disk (no network round-trip to worry about locally).
  const langPath = path.join(process.cwd(), "public", "tessdata");
  const worker = await withTimeout(createWorker("eng", 1, { langPath, gzip: false, cachePath: "/tmp" }), 20_000, "setting up the OCR engine");
  try {
    const texts: string[] = [];
    let confidenceSum = 0;
    for (const img of images) {
      const { data } = await withTimeout(worker.recognize(img), 20_000, "reading the card image");
      texts.push(data.text);
      confidenceSum += data.confidence ?? 0;
    }
    let text = texts.join("\n").trim();
    const confidence = confidenceSum / images.length;
    const lineCount = text.split(/\r?\n/).filter((l) => l.trim()).length;
    const looksBusy = !text || text.length > BUSY_TEXT_LENGTH || lineCount > BUSY_LINE_COUNT || confidence < LOW_CONFIDENCE;

    if (looksBusy && apiKey) {
      try {
        const sharper = (await Promise.all(images.map((img) => ocrSpaceText(apiKey, img)))).join("\n").trim();
        if (sharper) text = sharper;
      } catch {
        // OCR.space failed or is unavailable — keep whatever tesseract already read instead of failing outright.
      }
    }
    return text;
  } finally {
    await worker.terminate();
  }
}

export async function POST(request: Request) {
  await requireUser();

  const body = (await request.json().catch(() => null)) as Body | null;
  const images = [body?.front?.dataUrl, body?.back?.dataUrl].filter((v): v is string => !!v);
  if (!images.length) return Response.json({ ok: false, message: "Upload at least one side of the card." });

  let text: string;
  try {
    text = await recognizeImages(images);
  } catch (err) {
    return Response.json({ ok: false, message: err instanceof Error ? err.message : "Could not read the card." });
  }

  if (!text.trim()) return Response.json({ ok: false, message: "Could not read any text off the card." });
  const fields = parseFields(text);
  if (!fields.firstName && !fields.email && !fields.phone && !fields.company) return Response.json({ ok: false, message: "Could not read any details from the card." });
  return Response.json({ ok: true, fields });
}
