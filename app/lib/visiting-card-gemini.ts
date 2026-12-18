// Reads a visiting card with Gemini (Google's vision model), as a second opinion for the cards the OCR rules
// in visiting-card.ts are not sure about: an ALL CAPS name with no email to back it, a logo-only company, a
// busy two-sided layout. Called only for those, so the free tier's small daily quota goes to the hard cards.
//
// Settings: GEMINI_API_KEY (Google AI Studio). GEMINI_CARD_MODEL optionally picks the model; the default is
// the current stable Flash model. With no key, or when the quota is used up, or on any error, this returns
// null and the caller keeps the OCR result — scanning never depends on Gemini being available.
//
// Privacy: on Google's free tier, what is sent may be used to improve Google's products and may be read by
// reviewers. The card photos are sent only for cards the rules could not read confidently. Approved by the
// team on 2026-12-18.
import type { ScannedCardFields } from "./visiting-card";

/** The basic fields, plus the extra ones as Gemini printed them (the address is split up by the caller). */
export type GeminiCard = ScannedCardFields & { designation: string; website: string; linkedin: string; address: string };

const DEFAULT_MODEL = "gemini-3.8-flash";
const TIMEOUT_MS = 15_000;

const PROMPT = `You read business (visiting) cards. The images are the front and, if given, the back of ONE card.
Return the card holder's details as JSON. Rules:
- Use only text printed on the card. Never guess or invent. Use "" for anything not printed.
- firstName / lastName: the person's name only (no title like Dr., Mr., CA). Keep middle names or initials in lastName.
  Write it in normal capitals ("Vivek Kedia", not "VIVEK KEDIA").
- company: the organisation's own name as printed, with its legal suffix if shown (Pvt. Ltd., LLP, Limited).
  Not a tagline, not a job title, not a "Powered by ..." line, not a website.
- phone: the holder's own mobile number. Prefer one labelled M, Mob or Mobile, or a +91 mobile, over an office
  landline (Tel, Phone, Office). Digits only with a leading + and country code when printed, e.g. +919812345678.
- email: the holder's own email. Prefer a personal one over info@, sales@ or other shared mailboxes.
- designation: the holder's job title as printed ("Senior Vice President - Bancassurance", "Partner"). Not a tagline
  or a list of the company's services.
- website: the company's website as printed (e.g. www.example.com). Not a social media link.
- linkedin: a LinkedIn profile or company link if printed, else "".
- address: the holder's office address as printed, on one line with commas between its parts, including the
  pincode, city and state if printed. If the card lists several offices, the main or head office only.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    firstName: { type: "STRING" },
    lastName: { type: "STRING" },
    company: { type: "STRING" },
    phone: { type: "STRING" },
    email: { type: "STRING" },
    designation: { type: "STRING" },
    website: { type: "STRING" },
    linkedin: { type: "STRING" },
    address: { type: "STRING" },
  },
  required: ["firstName", "lastName", "company", "phone", "email", "designation", "website", "linkedin", "address"],
};

type GeminiReply = { candidates?: { content?: { parts?: { text?: string }[] } }[]; error?: { message?: string; status?: string } };

const clean = (value: unknown, max = 80) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** One card (1-2 data URLs, front first) → its fields, or null when Gemini is not configured or fails. */
export async function readCardWithGemini(images: string[]): Promise<GeminiCard | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || !images.length) return null;
  const model = process.env.GEMINI_CARD_MODEL?.trim() || DEFAULT_MODEL;

  const parts: ({ text: string } | { inline_data: { mime_type: string; data: string } })[] = [{ text: PROMPT }];
  for (const image of images) {
    const match = /^data:(image\/[a-z+.-]+);base64,([\s\S]+)$/.exec(image);
    if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
  }
  if (parts.length === 1) return null;

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      // The key goes in a header, not the URL, so it never ends up in request logs.
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: SCHEMA },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const reply = (await response.json().catch(() => ({}))) as GeminiReply;
    if (!response.ok) {
      // 429 = the free daily/minute quota is used up. Logged without any card content.
      console.warn(`Visiting card: Gemini unavailable (${response.status} ${reply.error?.status ?? ""}); using the OCR result.`);
      return null;
    }
    const text = reply.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    const data = JSON.parse(text) as Record<string, unknown>;
    const email = clean(data.email).toLowerCase().replace(/\s/g, "");
    const phone = clean(data.phone).replace(/[^\d+]/g, "");
    return {
      firstName: clean(data.firstName, 40),
      lastName: clean(data.lastName, 60),
      company: clean(data.company, 120),
      // Shape checks: a value that does not look like a phone or an email is dropped rather than trusted.
      phone: /^\+?\d{10,13}$/.test(phone) ? phone : "",
      email: /^[a-z0-9.+_-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) ? email : "",
      designation: clean(data.designation, 120),
      website: clean(data.website, 200),
      linkedin: clean(data.linkedin, 200),
      address: clean(data.address, 400),
    };
  } catch (error) {
    console.warn(`Visiting card: Gemini call failed (${error instanceof Error ? error.name : "error"}); using the OCR result.`);
    return null;
  }
}
