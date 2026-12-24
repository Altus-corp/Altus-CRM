import { guarded } from "@mm/lib/guard";
import { NextResponse } from "next/server";
import { database } from "@mm/lib/db";
import { getIntegration } from "@mm/lib/integrations";

export const maxDuration = 30;

async function handlePost(req: Request) {
  try {
    const db = database();
    const groqKey = await getIntegration(db, "groq");
    if (!groqKey) {
      return NextResponse.json({ error: "GROQ_API_KEY is not configured for audio transcription." }, { status: 409 });
    }
    const form = await req.formData();
    const audio = form.get("audio");
    if (!(audio instanceof File)) {
      return NextResponse.json({ error: "Send a multipart form field named 'audio'." }, { status: 400 });
    }
    const out = new FormData();
    out.append("file", audio, audio.name || "voice.webm");
    out.append("model", "whisper-large-v3-turbo");
    out.append("response_format", "json");

    const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${groqKey.trim()}` },
      body: out,
      signal: AbortSignal.timeout(25_000),
    });
    const j = (await r.json()) as { text?: string; error?: { message?: string } };
    if (!r.ok) {
      return NextResponse.json({ error: j.error?.message || `Groq Whisper HTTP ${r.status}` }, { status: r.status });
    }
    return NextResponse.json({ text: (j.text ?? "").trim() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Transcription failed" }, { status: 500 });
  }
}

export const POST = guarded(handlePost);
