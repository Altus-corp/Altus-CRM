// Visiting-card OCR — shared by the Add Contact tab's card scan (app/api/crm2/visiting-card/route.ts)
// and the WhatsApp staff bot's "scan a card" lead-creation flow (app/lib/whatsapp/staff-bot.ts). No
// AI/LLM involved.
//
// Two different OCR engines, split by environment (see ON_VERCEL below):
// - In production (Vercel): OCR.space (a free hosted OCR API) is the ONLY engine, and OCR_SPACE_API_KEY is
//   required. tesseract.js's Node implementation runs its engine inside a worker_threads.Worker, which
//   crashes on Vercel's runtime (`Cannot find module '..'` from Vercel's own module loader) — a platform
//   incompatibility, not something fixable by bundling more files, so it cannot be used there at all.
// - Locally (`next dev`): tesseract.js runs fine in a normal Node process — free, no signup, no network
//   needed. Busy cards (lots of text) still escalate to OCR.space as a sharper second pass if a key is
//   configured, same as before.
// A few regexes/heuristics then guess which recognized line is the email, phone, name and company — every
// caller shows the guesses for the user to fix before applying, so an imperfect guess is a quick edit, not
// a wrong save.
//
// Before either engine sees an image, it goes through two fixes for the most common real-world failures:
// - Enhancement (sharp): grayscale + contrast-normalize + sharpen, and a 2x upscale for anything under 1600px
//   wide (WhatsApp recompresses photos down this far routinely). This is what lets a stylised foil/coloured
//   font (gold-on-green, embossed metallic, etc.) read as cleanly as an ordinary black-on-white card.
// - Rotation search: a phone photo of a landscape card taken in portrait (or vice versa) has no reliable EXIF
//   to auto-correct, so if the straight (0°) reading scores poorly (few real words, no email/phone shape
//   found), the same image is retried at 90/180/270 and the best-scoring reading wins.
//
// OCR.space key: free sign-up at https://ocr.space/ocrapi/freekey (no card required, 25,000 requests/month),
// set as OCR_SPACE_API_KEY. Required in Vercel's environment variables for scanning to work in production.
import path from "node:path";
import { createWorker, type Worker } from "tesseract.js";
import sharp from "sharp";
import { readCardWithGemini, type GeminiCard } from "./visiting-card-gemini";
import { INDIA_CITIES_BY_STATE } from "./lead-address-fields";

export type ScannedCardFields = { firstName: string; lastName: string; email: string; phone: string; company: string };
type OcrSpaceResult = { ParsedResults?: { ParsedText?: string }[]; IsErroredOnProcessing?: boolean; ErrorMessage?: string | string[] };

const EMAIL_RE = /[a-zA-Z0-9.+_-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(\+?\d[\d\s().-]{7,}\d)/g;
// A line explicitly labelled as the card holder's own number ("M:", "Mobile:", "Cell:") — checked against
// the *line* a phone match came from, not the match text itself, since the label always sits before the
// digits. This matters because an untagged office line with an STD code ("022-4970 1789", 11 digits) is
// often numerically longer than the holder's own mobile ("75066 87314", 10 digits), so the old "longest
// digit run wins" fallback picked the office line over the holder's own number on several real cards.
const MOBILE_LABEL_RE = /\b(mobile|mob|cell|m|whatsapp)\s*[:.]/i;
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
// A person's name on a card is 1-4 words, usually Title Case ("Sonali Kubde"), sometimes ALL CAPS ("VIVEK
// KEDIA"). ALL CAPS is also how logos and company lockups are printed, so an ALL CAPS line only counts as the
// name when the card's own email backs it up (see emailNameWords below).
const NAME_WORD_RE = /^(?:[A-Z][a-zA-Z'’-]*\.?|[A-Z]\.)$/;
// "Dr. Meena Kulkarni" — a title before the name is not part of it.
const HONORIFIC_RE = /^(dr|mr|mrs|ms|miss|shri|smt|sri|er|ca|cs|adv|prof)\.?$/i;

// Many card layouts put a vertical divider bar before each contact line ("| Sujit Bathe", "| Phone: ...") to
// separate two columns — tesseract reads that divider as a literal leading "|" (or similar stray mark), which
// then fails the name-shape regex below since it requires the line to *start* with a capital letter. Only
// unambiguous divider glyphs are stripped — not single letters like "I"/"l", which are legitimate line starts
// ("IT Infrastructure") and would otherwise get mangled.
const LEADING_DIVIDER_RE = /^[|¦!¡┃║;:,.]+\s*/;

// Free mailbox providers: their domain says nothing about the company (unlike prateen@kiahmetallurgical.com).
const FREE_MAIL_RE = /@(gmail|googlemail|yahoo|ymail|rediffmail|rediff|hotmail|outlook|live|msn|icloud|me|aol|protonmail|proton|zoho|gmx|mail)\./i;
// Website-ish text anywhere in a line: "www.blazenet.biz", "http://vksoftcons.in", "pramericalife.in".
const SITE_RE = /(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+)\.(?:com|in|co|net|org|io|biz|info|co\.in|org\.in|net\.in|ai|tech|online|store|us|uk)\b/gi;
// Lines that are a postal address rather than a name or company: door/floor/office numbers, roads, landmarks,
// pin codes. The company itself is never a line like "9th floor, Adjoining HP Petrol Pump".
const ADDRESS_RE = /\b(road|rd\.?|marg|street|st\.|lane|nagar|floor|office\s*no|shop\s*no|unit\s*no|plot|sector|opp\.?|nr\.?|near|behind|b\/h|adjoining|chowk|highway|cross|pin\s*code|building|bldg|tower|wing|estate|complex|chambers|plaza|mall|midc|india|maharashtra|mumbai|pune|delhi|thane|andheri|navi|powai|east|west|\(e\)|\(w\))\b|\b\d{3}\s?\d{3}\b/i;
// Sentences rather than a company's own name: "Powered by Piramal Finance Limited and Prudential Financial, Inc.",
// "Scan the QR Code to learn more about Decimal Point Analytics."
const SENTENCE_RE = /\b(powered by|a unit of|a division of|member of|subsidiary of|in association with|scan|learn more|visit us|follow us|the|and)\b/i;
// Words that make a line a business's own name when there is no web address to go by ("Sharma Traders",
// "Orbit Prints Pvt. Ltd."). Singular job words (consultant, architect) are left to ROLE_RE instead.
const FIRM_RE = /\b(pvt\.?|private|ltd\.?|limited|llp|plc|llc|inc\.?|incorporated|corp\.?|corporation|enterprises|industries|group|holdings|associates|consultants|chartered accountants|advocates|solicitors|architects|traders|trading|agencies|agency|brothers|sons|company|& co\.?|works|exports|exporters|clinic|hospital|studios?)\b/i;
const LEGAL_RE = /\b(pvt\.?|private|ltd\.?|limited|llp|inc\.?|corporation)\b/i;
// A person's role printed under the name ("Business Process Automation Consultant", "Consultant Physician").
const ROLE_RE = /\b(consultant|manager|director|officer|founder|owner|proprietor|ceo|coo|cto|cfo|president|partner|engineer|developer|analyst|specialist|representative|executive|head|advisor|adviser|physician|doctor|surgeon|architect|designer|accountant|advocate|lawyer|provider|in-charge|incharge)\b/i;
const LETTERS = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

// Length of the longest stretch two strings share ("rasiwalabrotherllp" vs "rasiwalabrothers" → 15).
function commonRun(a: string, b: string): number {
  let best = 0;
  const prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0;
      if (prev[j] > best) best = prev[j];
      diag = up;
    }
  }
  return best;
}

// ALL CAPS reads like shouting in the CRM: "VIVEK KEDIA" → "Vivek Kedia", "RASIWALA BROTHER LLP" → "Rasiwala
// Brother LLP". Short all-caps words (LLP, PVT, IT, DPA) are acronyms and stay as printed.
function softenCaps(line: string): string {
  if (line !== line.toUpperCase()) return line;
  return line.split(/\s+/).map((w) => (/^[A-Z][A-Z'’.-]{3,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w)).join(" ");
}

// The fields, plus whether the rules are sure of them: a name the email backs up (when the card has a personal
// email) and a company that matches the card's web address (when it has one). Unsure cards get a second
// opinion from Gemini, when it is set up (see scanVisitingCardImages).
function parseCard(rawText: string): { fields: ScannedCardFields; confident: boolean } {
  // OCR sometimes puts a space inside an email ("ajay .jindal@", "ajay. jindal@"): join it back. Only for a
  // lowercase word right before it, so "Pvt. Ltd. sales@x.com" is left alone.
  const text = rawText.replace(/(^|\s)([a-z0-9_-]+)(?:\s+\.|\.\s+)([a-z0-9._-]*@)/g, "$1$2.$3");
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

  // Lines that are "used up" by an email/phone/website, or are part of the postal address, are out of the
  // running for name and company.
  const isContact = (l: string) => emailMatches.some((e) => l.includes(e)) || phoneMatches.some((p) => l.includes(p)) || URLISH_RE.test(l) || /@/.test(l) || /^(tel|phone|mobile|m|e|email|fax|website|web|gst\s*no)\b/i.test(l);
  const remaining = lines.filter((l) => !isContact(l));
  const isAddress = (l: string) => ADDRESS_RE.test(l);

  // The card's own web address is the most reliable clue to the company's name: "@kiahmetallurgical.com" and
  // "www.blazenet.biz" spell it out. A gmail-style address is not (its domain is Google's), but its mailbox
  // often is the company ("amarlifespacesllp@gmail.com") — used too, unless it is the person's own name.
  // A gmail mailbox that spells a name-shaped line ("ravisharma123@" and "RAVI SHARMA") is the person, not the company.
  const nameShaped = (l: string) => !FIRM_RE.test(l) && !ROLE_RE.test(l) && !isAddress(l) && /^[A-Za-z][A-Za-z'’. -]+$/.test(l) && l.split(/\s+/).filter((w) => LETTERS(w).length >= 3).length >= 2;
  const domains = new Set<string>();
  for (const e of emailMatches) {
    const [local, host] = e.toLowerCase().split("@");
    if (FREE_MAIL_RE.test(e)) {
      const isPerson = remaining.some((l) => nameShaped(l) && l.split(/\s+/).filter((w) => LETTERS(w).length >= 3).every((w) => LETTERS(local).includes(LETTERS(w))));
      if (LETTERS(local).length >= 6 && !isPerson) domains.add(LETTERS(local));
    } else domains.add(LETTERS(host.split(".")[0]));
  }
  for (const m of text.matchAll(SITE_RE)) if (!/linkedin|facebook|instagram|twitter|youtube|gmail/i.test(m[1])) domains.add(LETTERS(m[1]));
  const clues = [...domains].filter((d) => d.length >= 4);

  // The email's mailbox usually spells the holder's name: vivek.kedia@, ajay.jindal@, prateen@, umesh.v@.
  // (A gmail mailbox already taken as the company's own, like "amarlifespacesllp@", is not the person's.)
  const personal = emailMatches.filter((e) => !GENERIC_EMAIL_RE.test(e)).map((e) => e.split("@")[0].toLowerCase()).filter((l) => !domains.has(LETTERS(l)));
  const emailNameWords = (line: string) => {
    const words = line.split(/\s+/).map(LETTERS).filter((w) => w.length >= 3 && !HONORIFIC_RE.test(w));
    return words.filter((w) => personal.some((p) => p.split(/[^a-z]+/).includes(w) || LETTERS(p).startsWith(w) || (w.length >= 4 && LETTERS(p).includes(w)))).length;
  };

  // ---- Company: the line (or two neighbouring lines, for a two-line logo) that best spells a domain clue.
  type Pick = { text: string; score: number };
  let company = "";
  const candidates: { text: string; parts: string[] }[] = [];
  remaining.forEach((l, i) => {
    candidates.push({ text: softenCaps(l), parts: [l] });
    const next = remaining[i + 1];
    if (next && lines.indexOf(next) === lines.indexOf(l) + 1) candidates.push({ text: `${softenCaps(l)} ${softenCaps(next)}`, parts: [l, next] });
  });
  let best: Pick | null = null;
  for (const c of candidates) {
    const norm = LETTERS(c.text);
    if (norm.length < 3) continue;
    for (const d of clues) {
      const run = commonRun(norm, d);
      const coverage = run / d.length;
      if (coverage < 0.7) continue;
      const score = coverage * 10 + (COMPANY_SUFFIX_RE.test(c.text) ? 2 : 0) + (run / norm.length) * 2 - (SENTENCE_RE.test(c.text) ? 4 : 0) - (isAddress(c.text) ? 3 : 0);
      if (!best || score > best.score) best = { text: c.text, score };
    }
  }
  if (best) {
    // OCR often glues stray logo marks to the line ("am él R Amar Lifespaces LLP", "BlazeNet Limited al"):
    // trim words at either end that are neither part of the company's web name nor a legal suffix.
    const useful = (w: string) => (LETTERS(w).length >= 3 && clues.some((d) => d.includes(LETTERS(w)))) || COMPANY_SUFFIX_RE.test(w) || /^(llp|pvt|ltd|inc|co)\.?$/i.test(w);
    const words = best.text.split(/\s+/);
    let a = 0;
    let b = words.length;
    while (a < b && !useful(words[a])) a++;
    while (b > a && !useful(words[b - 1])) b--;
    company = words.slice(a, b).join(" ").replace(/[\s,;:]+$/, "");
  }
  if (!company) {
    // No web clue to go on: a line with a legal suffix (Pvt/Ltd/LLP...), that is not a sentence or address.
    company = remaining.find((l) => FIRM_RE.test(l) && !SENTENCE_RE.test(l) && !isAddress(l) && (!ROLE_RE.test(l) || LEGAL_RE.test(l))) ?? "";
    company = softenCaps(company);
  }

  // ---- Name: a short run of capitalised words, cut out of its line (OCR glues junk to either side:
  // "RB VIVEK KEDIA |", "| | Sujit Bathe 3"); the email's mailbox decides between several.
  const nameWord = (w: string) => NAME_WORD_RE.test(w);
  const vowel = (w: string) => /[aeiouy]/i.test(w) || /^[A-Z]\.$/.test(w);
  let nameLine = "";
  let nameScore = -Infinity;
  remaining.forEach((line, index) => {
    if (isAddress(line)) return;
    // Split the line into runs of name-like words; anything else ("3=A", "|", digits) breaks a run.
    const tokens = line.split(/\s+/).map((w) => w.replace(/^[{(\[|"'“‘]+/, "").replace(/[}\])|,"'”’:;]+$/, ""));
    const runs: string[][] = [[]];
    for (const w of tokens) if (w && nameWord(w)) runs[runs.length - 1].push(w); else if (runs[runs.length - 1].length) runs.push([]);
    for (let words of runs) {
      words = words.filter((w, i) => !(i === 0 && HONORIFIC_RE.test(w)));
      const matchedWord = (w: string) => emailNameWords(w) > 0;
      // Stray one- or two-letter marks at either end ("RB", "S") — unless the email backs them up.
      while (words.length && !/\.$/.test(words[0]) && LETTERS(words[0]).length <= 2 && !matchedWord(words[0])) words = words.slice(1);
      while (words.length && !/\.$/.test(words[words.length - 1]) && LETTERS(words[words.length - 1]).length <= 2 && !matchedWord(words[words.length - 1])) words = words.slice(0, -1);
      if (words.length < 1 || words.length > 4) continue;
      const candidate = words.join(" ");
      if (NOT_NAME_RE.test(candidate) || ROLE_RE.test(candidate) || FIRM_RE.test(candidate) || (company && LETTERS(company).includes(LETTERS(candidate)))) continue;
      // The company's logo text ("Amar Lifespaces") — but not a person whose surname is also the firm's ("R. K. Verma", vermasteels.com).
      if (clues.some((d) => commonRun(LETTERS(candidate), d) >= Math.max(4, d.length * 0.6))) continue;
      const matched = emailNameWords(candidate);
      const allCaps = candidate === candidate.toUpperCase();
      const someCaps = words.some((w) => LETTERS(w).length >= 2 && w === w.toUpperCase());
      if ((allCaps || someCaps) && !matched) continue; // a logo/lockup, or OCR noise like "LIE Nee"
      if (!matched && (words.length < 2 || !words.every(vowel) || LETTERS(candidate).length < 5)) continue; // "OSG", "S EYE Za"
      const score = matched * 10 + (allCaps ? 0 : 2) - index * 0.1;
      if (score > nameScore) { nameScore = score; nameLine = candidate; }
    }
  });
  const [firstName = "", ...rest] = softenCaps(nameLine).split(/\s+/).filter(Boolean);
  const confident = !!firstName && !!(phone || email) && (personal.length ? nameScore >= 10 : true) && (clues.length ? !!best : true);
  return { fields: { firstName, lastName: rest.join(" "), email, phone, company }, confident };
}

// ---- The lead's other details: designation, website, LinkedIn and the office address, named as the CRM's own
// lead fields (Address Line 1-4, Nearby Landmark, City, State, Pincode, Country). "" for anything not on the card.
export type ScannedCardDetails = {
  designation: string;
  website: string;
  linkedin: string;
  addressLine1: string;
  addressLine2: string;
  addressLine3: string;
  addressLine4: string;
  landmark: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
};
type RawDetails = { designation: string; website: string; linkedin: string; address: string };

// Words that only show up in a job title, on top of ROLE_RE.
const DESIGNATION_RE = /\b(vice president|vp|avp|svp|evp|gm|agm|dgm|chairman|chairperson|secretary|treasurer|trustee|principal|professor|lecturer|co-?ordinator|assistant|supervisor|administrator|agent|broker|planner|counsel|strategist|chief|key accounts?)\b/i;
const PROMO_RE = /\b(powered by|a unit of|a division of|member of|scan|learn more|visit us|follow us)\b/i;
const SOCIAL_RE = /linkedin|facebook|instagram|twitter|youtube|wa\.me|whatsapp/i;
const SITE_TOKEN_RE = /^(?:https?:\/\/)?((?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|co|net|org|io|biz|info|ai|tech|online|store|us|uk))(?:\/\S*)?$/i;
const LINKEDIN_RE = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/(in|company)\/([A-Za-z0-9_%-]+)/i;
// "Head Office:", "Regd. Office -", "Address:" in front of an address line.
const ADDRESS_LABEL_RE = /^(head\s*office|regd\.?\s*office|registered\s*office|corporate\s*office|branch\s*office|works|factory|address|addr?\.?|office)\s*[:\-–]\s*/i;
const PINCODE_RE = /\b([1-9]\d{2})\s?(\d{3})\b/g;

/** A website as the CRM's link fields take it (https://...), or "" when the text is not one. */
function siteOf(text: string): string {
  for (const token of text.replace(EMAIL_RE, " ").split(/[\s|,;]+/)) {
    const m = SITE_TOKEN_RE.exec(token.replace(/^[("'“‘]+|[)"'”’.,:;]+$/g, ""));
    if (!m || SOCIAL_RE.test(m[1]) || FREE_MAIL_RE.test(`@${m[1].replace(/^www\./i, "")}`)) continue;
    return `https://${m[1].toLowerCase()}`;
  }
  return "";
}
function linkedinOf(text: string): string {
  const m = LINKEDIN_RE.exec(text);
  return m ? `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2]}` : "";
}
const tidy = (s: string) => s.replace(/[“”"]/g, "").replace(/\s+/g, " ").replace(/^[^A-Za-z0-9(]+|[^A-Za-z0-9).]+$/g, "").trim();
// OCR noise at either end of a title ("ll Business Process...", "Y/, Senior Vice...", "...Manager - Sales J"):
// one- or two-letter scraps, unless an acronym like IT or HR.
function trimScraps(s: string): string {
  const words = s.split(/\s+/);
  const scrap = (w: string) => LETTERS(w).length <= 2 && !/^[A-Z]{2}$/.test(w.replace(/[^A-Za-z]/g, ""));
  while (words.length && scrap(words[0])) words.shift();
  while (words.length && scrap(words[words.length - 1])) words.pop();
  return tidy(words.join(" "));
}

function readDetails(rawText: string, fields: ScannedCardFields): RawDetails {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim().replace(LEADING_DIVIDER_RE, "").trim()).filter(Boolean);
  const phoneLine = (l: string) => [...l.matchAll(PHONE_RE)].some((m) => m[0].replace(/\D/g, "").length >= 10);
  const contact = (l: string) => /@/.test(l) || /https?:\/\/|www\./i.test(l) || URLISH_RE.test(l) || phoneLine(l) || /^(tel|phone|ph|mobile|mob|cell|m|e|email|fax|website|web|w)\b\s*[:.\-]/i.test(l);
  const companyLetters = LETTERS(fields.company);
  const isCompany = (l: string) => companyLetters.length >= 4 && LETTERS(l).includes(companyLetters) && LETTERS(l).length <= companyLetters.length + 6;
  const first = LETTERS(fields.firstName);
  const last = LETTERS(fields.lastName.split(/\s+/).pop() ?? "");
  const nameIndex = first ? lines.findIndex((l) => LETTERS(l).includes(first) && (!last || LETTERS(l).includes(last))) : -1;

  // Designation: a job-title line, the nearest one below the name (above it only if there is none below).
  const titles = lines
    .map((l, index) => ({ index, text: index === nameIndex ? tidy(l.replace(new RegExp(`^.*?${escapeRe(fields.lastName.split(/\s+/).pop() || fields.firstName)}`, "i"), "")) : l }))
    .filter(({ text }) => text && (ROLE_RE.test(text) || DESIGNATION_RE.test(text)) && !contact(text) && !ADDRESS_RE.test(text) && !PROMO_RE.test(text) && !LEGAL_RE.test(text)
      && !isCompany(text) && text.length <= 70 && (text.match(/\d/g)?.length ?? 0) <= 2);
  const below = titles.filter((t) => t.index >= nameIndex).sort((a, b) => a.index - b.index)[0];
  const above = titles.filter((t) => t.index < nameIndex).sort((a, b) => b.index - a.index)[0];
  const title = nameIndex < 0 ? titles[0] : below ?? above;
  const designation = title ? trimScraps(softenCaps(title.text)) : "";

  // Address: runs of address-looking lines (a line ending in a comma carries on to the next). The first run with
  // a pincode is the office's; a card that also lists branches prints them after it.
  const blocks: string[][] = [];
  let current: string[] | null = null;
  lines.forEach((raw, index) => {
    const l = raw.replace(ADDRESS_LABEL_RE, "").trim();
    if (!l || index === nameIndex || index === title?.index || contact(l) || isCompany(l)) { current = null; return; }
    const prev = current?.[current.length - 1];
    if (ADDRESS_RE.test(l) || (current && (/,$/.test(prev ?? "") || /,/.test(l)))) {
      if (!current) blocks.push((current = []));
      current.push(l);
      // A pincode ends an address: a card listing several offices prints one after another.
      if (new RegExp(PINCODE_RE.source).test(l)) current = null;
    } else current = null;
  });
  const hasPin = (b: string[]) => new RegExp(PINCODE_RE.source).test(b.join(" "));
  const block = blocks.find(hasPin) ?? blocks.find((b) => b.length >= 2) ?? [];

  return { designation, website: siteOf(rawText), linkedin: linkedinOf(rawText), address: block.join(", ") };
}

const CITY_ALIASES: Record<string, string> = {
  bombay: "Mumbai", "new bombay": "Navi Mumbai", bangalore: "Bengaluru", mysore: "Mysuru", mangalore: "Mangaluru", calcutta: "Kolkata",
  madras: "Chennai", trivandrum: "Thiruvananthapuram", cochin: "Kochi", calicut: "Kozhikode", baroda: "Vadodara", poona: "Pune",
  gurgaon: "Gurugram", aurangabad: "Chhatrapati Sambhajinagar", allahabad: "Prayagraj", vizag: "Visakhapatnam", pondicherry: "Puducherry",
  hubli: "Hubballi", belgaum: "Belagavi", trichy: "Tiruchirappalli", panjim: "Panaji",
};
const STATE_ALIASES: Record<string, string> = { orissa: "Odisha", uttaranchal: "Uttarakhand", pondicherry: "Puducherry" };
// India Post's pincode areas — only the ranges that belong to one state.
function stateFromPincode(pin: string): string {
  const p3 = Number(pin.slice(0, 3));
  const p2 = Math.floor(p3 / 10);
  if (p3 === 403) return "Goa";
  if (p3 === 737) return "Sikkim";
  if (p3 === 744) return "Andaman and Nicobar Islands";
  if (p3 === 194) return "Ladakh";
  if (p3 === 396 || p3 === 605) return "";
  if (p3 >= 790 && p3 <= 792) return "Arunachal Pradesh";
  if (p3 >= 793 && p3 <= 794) return "Meghalaya";
  if (p3 === 795) return "Manipur";
  if (p3 === 796) return "Mizoram";
  if (p3 >= 797 && p3 <= 798) return "Nagaland";
  if (p3 === 799) return "Tripura";
  const ranges: [number, number, string][] = [
    [11, 11, "Delhi"], [12, 13, "Haryana"], [14, 15, "Punjab"], [17, 17, "Himachal Pradesh"], [18, 19, "Jammu and Kashmir"],
    [20, 23, "Uttar Pradesh"], [27, 28, "Uttar Pradesh"], [30, 34, "Rajasthan"], [36, 39, "Gujarat"], [40, 44, "Maharashtra"],
    [45, 48, "Madhya Pradesh"], [49, 49, "Chhattisgarh"], [50, 50, "Telangana"], [51, 53, "Andhra Pradesh"], [56, 59, "Karnataka"],
    [60, 64, "Tamil Nadu"], [67, 69, "Kerala"], [70, 73, "West Bengal"], [75, 77, "Odisha"], [78, 78, "Assam"], [80, 80, "Bihar"],
    [82, 83, "Jharkhand"], [84, 85, "Bihar"],
  ];
  return ranges.find(([from, to]) => p2 >= from && p2 <= to)?.[2] ?? "";
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (s: string) => new RegExp(`(^|[^a-z])${escapeRe(s)}(?![a-z])`, "i");

/** One address line → the CRM's address fields. City and state come from the CRM's own lists, as its dropdowns need. */
function splitAddress(address: string): Omit<ScannedCardDetails, "designation" | "website" | "linkedin"> {
  const empty = { addressLine1: "", addressLine2: "", addressLine3: "", addressLine4: "", landmark: "", city: "", state: "", pincode: "", country: "" };
  if (!address.trim()) return empty;
  const pins = [...address.matchAll(PINCODE_RE)];
  const pincode = pins.length ? pins[pins.length - 1][1] + pins[pins.length - 1][2] : "";

  // State: named on the card, else from the pincode. City: one of that state's cities (longest name first, so
  // "Navi Mumbai" before "Mumbai").
  const states = Object.keys(INDIA_CITIES_BY_STATE).sort((a, b) => b.length - a.length);
  let state = states.find((s) => wordRe(s).test(address)) ?? Object.entries(STATE_ALIASES).find(([alias]) => wordRe(alias).test(address))?.[1] ?? "";
  if (!state && pincode) state = stateFromPincode(pincode);
  const cityNames = (state ? INDIA_CITIES_BY_STATE[state] ?? [] : Object.values(INDIA_CITIES_BY_STATE).flat()).slice().sort((a, b) => b.length - a.length);
  // `cityPattern` finds the city's name in the text, to take it out of the street address below. OCR sometimes
  // splits a name ("Mum bai"), so a long enough one is also looked for with spaces between its letters.
  let city = cityNames.find((c) => wordRe(c).test(address)) ?? "";
  let cityPattern = escapeRe(city);
  if (!city) {
    city = cityNames.find((c) => c.length >= 6 && LETTERS(address).includes(LETTERS(c))) ?? "";
    cityPattern = LETTERS(city).split("").join("\\s?");
  }
  if (!city) {
    const alias = Object.keys(CITY_ALIASES).sort((a, b) => b.length - a.length).find((a) => wordRe(a).test(address) && (!state || (INDIA_CITIES_BY_STATE[state] ?? []).includes(CITY_ALIASES[a])));
    if (alias) { city = CITY_ALIASES[alias]; cityPattern = escapeRe(alias); }
  }
  if (city && !state) state = Object.keys(INDIA_CITIES_BY_STATE).find((s) => INDIA_CITIES_BY_STATE[s].includes(city)) ?? "";
  const country = state || pincode || /\bindia\b/i.test(address) ? "India" : "";

  // What is left is the street address, split on its commas.
  let rest = address.replace(/\bpin\s*(?:code)?\s*[:.\-–]?\s*/gi, " ").replace(PINCODE_RE, " ").replace(/\bindia\b\.?/gi, " ");
  const statePatterns = [state, ...Object.keys(STATE_ALIASES).filter((a) => STATE_ALIASES[a] === state)].filter(Boolean).map(escapeRe);
  for (const pattern of [cityPattern, ...statePatterns].filter(Boolean))
    rest = rest.replace(new RegExp(`(^|[^a-z])${pattern}(?![a-z])`, "gi"), "$1 ");
  rest = rest.replace(/(^|[\s,(-])(MH|GJ|KA|TN|UP|MP|DL|HR|PB|RJ|WB|TS|AP|KL|GA)(?=$|[\s,.)-])/g, "$1 ");
  const parts = rest.split(/[,\n]+/).map(tidy).filter((p) => LETTERS(p).length >= 2 || /\d/.test(p));

  const LANDMARK_RE = /^(opp\.?|opposite|near|nr\.?|behind|b\/h|adjoining|adj\.?|next to|beside|above|below)(\s|$)/i;
  const STREET_RE = /\b(road|rd|marg|street|st|lane|ln|highway|hwy|path|cross)\b\.?/i;
  const BUILDING_RE = /\b(office|floor|flr|unit|shop|flat|plot|building|bldg|tower|wing|chambers?|complex|estate|house|bhavan|bhawan|apartments?|apts?|society|park|plaza|mall|centre|center|corporate|heights|residency|arcade|square|point|hub|block|gala|premises|no)\b|\d/i;
  const ROOM_RE = /\b(office|floor|flr|unit|shop|flat|building|bldg|tower|wing)\b/i;
  let landmark = "";
  const building: string[] = [];
  const street: string[] = [];
  const other: string[] = [];
  for (const p of parts) {
    if (!landmark && LANDMARK_RE.test(p)) landmark = p;
    else if (STREET_RE.test(p) && !ROOM_RE.test(p)) street.push(p);
    // A bare house number ("211", "A-702") is followed by its building's name.
    else if (!street.length && !other.length && (!building.length || BUILDING_RE.test(p) || /^[A-Za-z]?[-\/]?\d[\w\/-]*$/.test(building[building.length - 1]))) building.push(p);
    else other.push(p);
  }
  const cap = (s: string) => s.slice(0, 200);
  return {
    addressLine1: cap(building.join(", ")),
    addressLine2: cap(street.join(", ")),
    addressLine3: cap(other[0] ?? ""),
    addressLine4: cap(other.slice(1).join(", ")),
    landmark: cap(landmark),
    city,
    state,
    pincode,
    country,
  };
}

/** The rules' reading of the card, with Gemini's where it read the card too (it reads the layout better). */
function cardDetails(ocrText: string, fields: ScannedCardFields, gemini: GeminiCard | null): ScannedCardDetails {
  const rules = ocrText.trim() ? readDetails(ocrText, fields) : { designation: "", website: "", linkedin: "", address: "" };
  const ocrLetters = LETTERS(ocrText);
  // A web address of Gemini's is kept when the OCR text has it too, or the OCR found none.
  const backed = (geminiValue: string, rulesValue: string) => !!geminiValue && (!rulesValue || ocrLetters.includes(LETTERS(geminiValue.replace(/^https:\/\/(www\.)?/, ""))));
  const geminiSite = gemini ? siteOf(gemini.website) : "";
  const geminiLinkedin = gemini ? linkedinOf(gemini.linkedin) : "";
  return {
    designation: trimScraps(softenCaps(gemini?.designation || rules.designation)).slice(0, 120),
    website: backed(geminiSite, rules.website) ? geminiSite : rules.website,
    linkedin: backed(geminiLinkedin, rules.linkedin) ? geminiLinkedin : rules.linkedin,
    ...splitAddress(gemini?.address || rules.address),
  };
}

// Past this much text, or below this confidence, a card is "busy" enough that tesseract tends to mangle
// it (merged columns, misread digits in long number strings, etc.) — worth a sharper second pass.
const BUSY_TEXT_LENGTH = 350;
const BUSY_LINE_COUNT = 14;
const LOW_CONFIDENCE = 65;

// A reading this weak (near-empty, or just a couple of OCR-garbled words) means the image was probably fed
// in sideways or upside down — worth burning the extra time/cost to try the other three rotations too.
const ROTATION_SCORE_THRESHOLD = 8;

// Rough "does this look like readable English, not noise" score — used only to pick the best of several
// rotation attempts of the SAME image, never to judge OCR quality in absolute terms. A real email or phone
// match is the strongest possible signal (that shape essentially never appears by accident in garbled text),
// so it's weighted far above a plain word count.
// An all-consonant or repeated-letter run ("SNR", "RRR") is how OCR noise usually looks once misread glyphs
// happen to land on real letters — requiring a vowel and rejecting a single repeated letter filters most of
// that out without needing an actual dictionary.
function looksLikeWord(w: string): boolean {
  return /[aeiouAEIOU]/.test(w) && !/^(.)\1+$/.test(w);
}

function scoreOcrText(text: string): number {
  if (!text.trim()) return 0;
  const words = (text.match(/[A-Za-z]{3,}/g) ?? []).filter(looksLikeWord).length;
  const hasEmail = /[a-zA-Z0-9.+_-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(text) ? 25 : 0;
  const hasPhone = /\+?\d[\d\s().-]{7,}\d/.test(text) ? 15 : 0;
  const garbage = (text.match(/[^\sA-Za-z0-9@.,+()\-:/&'’]/g) ?? []).length;
  return words + hasEmail + hasPhone - garbage * 0.5;
}

function dataUrlToBuffer(dataUrl: string): Buffer {
  const base64 = dataUrl.includes(",") ? dataUrl.slice(dataUrl.indexOf(",") + 1) : dataUrl;
  return Buffer.from(base64, "base64");
}

function bufferToDataUrl(buf: Buffer, mime: "image/png" | "image/jpeg"): string {
  return `data:${mime};base64,${buf.toString("base64")}`;
}

// Shared first step for both engines: auto-orient from EXIF, upscale a small/blurry photo for more pixels
// per character, cap an oversized one (so a rotation-search retry isn't 4x the work on a huge original), and
// flatten the card's own background colour/foil print into plain contrast (grayscale + normalize + sharpen)
// so a stylised gold-on-green or embossed-metallic font reads as cleanly as a plain black-on-white card.
// Returns the pipeline un-encoded — callers finish it with whatever format/compression fits their engine.
async function enhancedPipeline(dataUrl: string, maxWidth: number): Promise<ReturnType<typeof sharp>> {
  const oriented = sharp(dataUrlToBuffer(dataUrl)).rotate();
  const meta = await oriented.metadata();
  const width = meta.width ?? 0;
  const scaled = width && width < 1600 ? oriented.resize({ width: Math.round(width * 2), kernel: "lanczos3" }) : width > maxWidth ? oriented.resize({ width: maxWidth }) : oriented;
  return scaled.grayscale().normalize().sharpen({ sigma: 1.2 });
}

// Local tesseract has no upload-size limit, so this stays lossless PNG at a size generous enough for small
// print, capped only to keep a 4x rotation-search retry from getting too slow on a huge original.
async function enhanceForTesseract(dataUrl: string): Promise<Buffer> {
  return (await enhancedPipeline(dataUrl, 2200)).png().toBuffer();
}

// OCR.space's free tier (what OCR_SPACE_API_KEY normally is, per the sign-up link above) caps uploads at
// ~1MB — a sharpened grayscale image saved as lossless PNG blows past that easily (a 2200px-wide one ran to
// 7+MB in testing), so this path re-encodes as a compressed JPEG at a size tuned to stay safely under it.
async function enhanceForOcrSpace(dataUrl: string): Promise<Buffer> {
  return (await enhancedPipeline(dataUrl, 1600)).jpeg({ quality: 80 }).toBuffer();
}

async function rotateBuffer(buf: Buffer, deg: 90 | 180 | 270, format: "png" | "jpeg" = "png"): Promise<Buffer> {
  const rotated = sharp(buf).rotate(deg);
  return format === "jpeg" ? rotated.jpeg({ quality: 80 }).toBuffer() : rotated.png().toBuffer();
}

async function ocrSpaceText(apiKey: string, dataUrl: string, timeoutMs = 20_000): Promise<string> {
  const form = new FormData();
  form.set("apikey", apiKey);
  form.set("base64Image", dataUrl);
  form.set("language", "eng");
  form.set("OCREngine", "2");
  form.set("scale", "true");
  // Without an explicit timeout, a slow or unresponsive OCR.space call hangs the whole request until
  // Vercel's own function timeout kills it — which looks to the user like the scan is stuck on "Reading…"
  // forever instead of falling back to the tesseract reading already in hand.
  const r = await fetch("https://api.ocr.space/parse/image", { method: "POST", body: form, signal: AbortSignal.timeout(timeoutMs) });
  const j = (await r.json()) as OcrSpaceResult;
  if (j.IsErroredOnProcessing) throw new Error([j.ErrorMessage].flat().filter(Boolean).join(" ") || "OCR failed.");
  return j.ParsedResults?.[0]?.ParsedText ?? "";
}

// Tries the image as given, and only pays for the other three rotations if that first reading looks weak.
async function bestRotationOcrSpace(buf: Buffer, apiKey: string): Promise<string> {
  const base = await withTimeout(ocrSpaceText(apiKey, bufferToDataUrl(buf, "image/jpeg"), 20_000), 20_000, "reading the card image");
  let bestText = base;
  let bestScore = scoreOcrText(base);
  if (bestScore >= ROTATION_SCORE_THRESHOLD) return bestText;
  const attempts = await Promise.all(
    ([90, 180, 270] as const).map(async (deg) => {
      try {
        const rotated = await rotateBuffer(buf, deg, "jpeg");
        return await ocrSpaceText(apiKey, bufferToDataUrl(rotated, "image/jpeg"), 15_000);
      } catch {
        return ""; // a single failed rotation attempt shouldn't lose the reading already in hand
      }
    }),
  );
  for (const text of attempts) {
    const score = scoreOcrText(text);
    if (score > bestScore) {
      bestText = text;
      bestScore = score;
    }
  }
  return bestText;
}

// Same idea for the local tesseract path, reusing the one worker already started for this request. Unlike
// OCR.space, tesseract reports its own confidence per reading, which is a far more reliable "is this the
// right way up" signal than counting words in the output (garbled noise can easily look word-shaped) — so
// rotation here is picked by confidence, with LOW_CONFIDENCE as the bar for "good enough, stop looking".
async function bestRotationTesseract(worker: Worker, buf: Buffer): Promise<{ text: string; confidence: number }> {
  const base = await withTimeout(worker.recognize(bufferToDataUrl(buf, "image/png")), 45_000, "reading the card image");
  let best = { text: base.data.text, confidence: base.data.confidence ?? 0 };
  if (process.env.CARD_OCR_DEBUG) console.error(`[0deg] conf=${best.confidence}\n${best.text}\n---`);
  if (best.confidence >= LOW_CONFIDENCE) return best;
  for (const deg of [90, 180, 270] as const) {
    const rotated = await rotateBuffer(buf, deg);
    const { data } = await withTimeout(worker.recognize(bufferToDataUrl(rotated, "image/png")), 45_000, "reading the card image");
    const confidence = data.confidence ?? 0;
    if (process.env.CARD_OCR_DEBUG) console.error(`[${deg}deg] conf=${confidence}\n${data.text}\n---`);
    if (confidence > best.confidence) best = { text: data.text, confidence };
  }
  return best;
}

// Neither tesseract.js's worker setup nor its recognize() call accept an abort signal, so a stuck step
// (e.g. the self-fetch of our own /tessdata file hanging on a cold/misconfigured deployment) would otherwise
// leave the request pending until Vercel's platform-level limit kills the function outright — which drops the
// connection with no response at all, so the caller just shows "Reading…" forever with no way to tell why.
// Racing each step against this gives the caller an actual error message instead, naming which step stalled.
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
    const enhanced = await Promise.all(images.map(enhanceForOcrSpace));
    return (await Promise.all(enhanced.map((buf) => bestRotationOcrSpace(buf, apiKey)))).join("\n").trim();
  }

  // Local dev: a normal Node process, not Vercel's sandboxed runtime, so tesseract.js's worker thread works
  // fine here — read the trained-data file straight off disk (no network round-trip to worry about locally).
  const enhanced = await Promise.all(images.map(enhanceForTesseract));
  const langPath = path.join(process.cwd(), "public", "tessdata");
  const worker = await withTimeout(createWorker("eng", 1, { langPath, gzip: false, cachePath: "/tmp" }), 20_000, "setting up the OCR engine");
  try {
    const texts: string[] = [];
    let confidenceSum = 0;
    for (const buf of enhanced) {
      const { text, confidence } = await bestRotationTesseract(worker, buf);
      texts.push(text);
      confidenceSum += confidence;
    }
    let text = texts.join("\n").trim();
    const confidence = confidenceSum / images.length;
    const lineCount = text.split(/\r?\n/).filter((l) => l.trim()).length;
    const looksBusy = !text || text.length > BUSY_TEXT_LENGTH || lineCount > BUSY_LINE_COUNT || confidence < LOW_CONFIDENCE;

    if (looksBusy && apiKey) {
      try {
        const forSpace = await Promise.all(images.map(enhanceForOcrSpace));
        const sharper = (await Promise.all(forSpace.map((buf) => bestRotationOcrSpace(buf, apiKey)))).join("\n").trim();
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

/** images are data URLs (data:<mime>;base64,<...>) — one per card side, front first. */
// Two values for the same field, e.g. "+918850414439" and "+918350414439": a one- or two-character
// difference is the same number or email misread by one side.
function closeEnough(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 2) return false;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length] <= 2;
}

// Gemini understands the layout, so its name and company win. A phone or email of Gemini's is kept only when
// the OCR text backs it up (printed there, a near-identical misread, or OCR found none): a completely different
// value that appears nowhere in the OCR text could be made up, so the OCR's own value stays instead.
function mergeWithGemini(rules: ScannedCardFields | null, gemini: ScannedCardFields, ocrText: string): ScannedCardFields {
  const ocrDigits = ocrText.replace(/\D/g, "");
  const ocrLower = ocrText.toLowerCase().replace(/\s/g, "");
  const last10 = (p: string) => p.replace(/\D/g, "").slice(-10);
  const phone = !gemini.phone ? rules?.phone ?? ""
    : !rules?.phone || ocrDigits.includes(last10(gemini.phone)) || closeEnough(last10(gemini.phone), last10(rules.phone)) ? gemini.phone
    : rules.phone;
  const email = !gemini.email ? rules?.email ?? ""
    : !rules?.email || ocrLower.includes(gemini.email) || closeEnough(gemini.email, rules.email) ? gemini.email
    : rules.email;
  const named = !!gemini.firstName;
  return {
    firstName: named ? gemini.firstName : rules?.firstName ?? "",
    lastName: named ? gemini.lastName : rules?.lastName ?? "",
    company: gemini.company || rules?.company || "",
    phone,
    email,
  };
}

// The scan routes allow 60 s. Gemini gets up to 15 s, so it is only tried while there is time left for it.
const GEMINI_DEADLINE_MS = 40_000;

/** images are data URLs (data:<mime>;base64,<...>) — one per card side, front first. */
export async function scanVisitingCardImages(images: string[]): Promise<{ ok: true; fields: ScannedCardFields; details: ScannedCardDetails } | { ok: false; message: string }> {
  if (!images.length) return { ok: false, message: "Upload at least one side of the card." };
  const started = Date.now();
  let text = "";
  let ocrError = "";
  try {
    text = await recognizeImages(images);
  } catch (err) {
    ocrError = err instanceof Error ? err.message : "Could not read the card.";
  }
  const rules = text.trim() ? parseCard(text) : null;
  let fields = rules?.fields ?? null;
  let gemini: GeminiCard | null = null;
  // A second opinion only for cards the rules are unsure of (or could not read): the free Gemini quota is small.
  if ((!rules || !rules.confident) && Date.now() - started < GEMINI_DEADLINE_MS) {
    gemini = await readCardWithGemini(images);
    if (gemini) fields = mergeWithGemini(fields, gemini, text);
  }
  if (!fields) return { ok: false, message: ocrError || "Could not read any text off the card." };
  if (!fields.firstName && !fields.email && !fields.phone && !fields.company) return { ok: false, message: ocrError || "Could not read any details from the card." };
  return { ok: true, fields, details: cardDetails(text, fields, gemini) };
}
