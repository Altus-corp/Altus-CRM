// "Ask AI" in the CRM's New email window: rewrites or drafts the message in Manan sir's style.
// Uses Claude when ANTHROPIC_API_KEY is set; otherwise answers { ok: false } and the window says so.
// It only returns text for the person to read and edit; it never sends anything.
import { requireUser } from "@/app/lib/auth";

const MODEL = process.env.CRM2_AI_MODEL || "claude-sonnet-5-5";

export async function POST(request: Request) {
  await requireUser();
  const body = (await request.json().catch(() => null)) as { instruction?: string; subject?: string; draft?: string; lead?: { name?: string; company?: string; industry?: string; product?: string } } | null;
  if (!body) return Response.json({ ok: false, error: "Bad request" }, { status: 400 });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return Response.json({ ok: false, error: "AI isn't set up for the CRM yet." });
  const system = `You write emails for Altus Corp (Manan Vasa's team, Mumbai) to business owners. Rules from Manan sir:
- Lead with what is in it for the reader: why attend, what they walk away with. Plain, warm, specific. Indian business English.
- Never end with "by Altus Corp". Sign off as the sender's team.
- For the 3.5 hour Productivity Shastra session, end with the bold promise: "Double your Business without Investing any more Time or Money or without taking any more Stress or Risk".
- Keep links to one at most (links push mail to spam). No prices, no spammy words (free!!!, guarantee, act now), no ALL CAPS, no emojis.
- Short paragraphs, under 180 words unless asked. Return JSON only: {"subject": "...", "body": "..."} with the body as plain text.`;
  const msg = `Lead: ${JSON.stringify(body.lead ?? {}).slice(0, 600)}\nCurrent subject: ${(body.subject ?? "").slice(0, 200)}\nCurrent draft:\n${(body.draft ?? "").slice(0, 6000)}\n\nWhat to do: ${(body.instruction || "Improve this email.").slice(0, 600)}`;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1200, system, messages: [{ role: "user", content: msg }] }),
    });
    if (!r.ok) return Response.json({ ok: false, error: `AI answered ${r.status}` });
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    const text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
    const m = text.match(/\{[\s\S]*\}/);
    const out = m ? JSON.parse(m[0]) as { subject?: string; body?: string } : { body: text };
    return Response.json({ ok: true, subject: String(out.subject ?? "").slice(0, 200), body: String(out.body ?? "").slice(0, 8000) });
  } catch {
    return Response.json({ ok: false, error: "AI unavailable right now." });
  }
}
