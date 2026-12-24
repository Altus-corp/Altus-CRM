import { requireUser } from "@/app/lib/auth";
import { database } from "@mm/lib/db";
import { getIntegration } from "@mm/lib/integrations";

export const maxDuration = 30;

// Voice to text for the Altus agent (Groq Whisper), for anyone signed in to the CRM.
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(req.url).host) return Response.json({ error: "Cross-site request blocked." }, { status: 403 });
  await requireUser();
  try {
    const groqKey = await getIntegration(database(), "groq");
    if (!groqKey) return Response.json({ error: "GROQ_API_KEY is not configured for audio transcription." }, { status: 409 });
    const form = await req.formData();
    const audio = form.get("audio");
    if (!(audio instanceof File)) return Response.json({ error: "Send a multipart form field named 'audio'." }, { status: 400 });
    if (audio.size > 10 * 1024 * 1024) return Response.json({ error: "That recording is too long." }, { status: 413 });
    const out = new FormData();
    out.append("file", audio, audio.name || "voice.webm");
    out.append("model", "whisper-large-v3-turbo");
    out.append("response_format", "json");
    const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: `Bearer ${groqKey.trim()}` }, body: out, signal: AbortSignal.timeout(25_000),
    });
    const j = (await r.json()) as { text?: string; error?: { message?: string } };
    if (!r.ok) return Response.json({ error: j.error?.message || `Groq Whisper HTTP ${r.status}` }, { status: r.status });
    return Response.json({ text: (j.text ?? "").trim() });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Transcription failed" }, { status: 500 });
  }
}
