// Reply keyword/intent library (DB: app_settings 'reply_keywords'). Seeded from real replies (27 inbox replies + replied.csv remarks, 30 Nov 2026).
import type { Database } from "@mm/lib/db";
import { getSetting, setSetting } from "@mm/lib/app";

export type Phrase = { text: string; hits: number };
export type Intent = { intent: string; label?: string; phrases: Phrase[] };
export const KEYWORD_SEED: Intent[] = [{"intent": "interested", "phrases": [{"text": "interested in a demo", "hits": 1}, {"text": "i am interested", "hits": 1}, {"text": "let's connect", "hits": 1}, {"text": "will join the meet", "hits": 1}, {"text": "sure", "hits": 1}, {"text": "sounds good", "hits": 0}, {"text": "yes", "hits": 0}]}, {"intent": "demo", "phrases": [{"text": "demo", "hits": 3}, {"text": "short demo", "hits": 1}, {"text": "show me", "hits": 0}]}, {"intent": "call_back", "phrases": [{"text": "please call", "hits": 1}, {"text": "call on", "hits": 1}, {"text": "call me", "hits": 0}, {"text": "connect over zoom", "hits": 1}, {"text": "1-2-1", "hits": 1}, {"text": "join the meet", "hits": 1}, {"text": "reschedule the meeting", "hits": 1}, {"text": "what time", "hits": 0}]}, {"intent": "send_details", "phrases": [{"text": "send details", "hits": 0}, {"text": "share details", "hits": 0}, {"text": "more details", "hits": 0}, {"text": "doesn't mention whether", "hits": 1}, {"text": "brochure", "hits": 0}, {"text": "pricing", "hits": 0}]}, {"intent": "not_interested", "phrases": [{"text": "not interested", "hits": 1}, {"text": "no, thank you", "hits": 1}, {"text": "no thank you", "hits": 0}, {"text": "not going to make any change", "hits": 1}, {"text": "already are working on", "hits": 1}, {"text": "not into", "hits": 1}]}, {"intent": "unsubscribe_no", "phrases": [{"text": "^no", "hits": 11}, {"text": "remove our email", "hits": 1}, {"text": "remove me", "hits": 0}, {"text": "unsubscribe", "hits": 0}, {"text": "stop emailing", "hits": 0}, {"text": "don't contact", "hits": 0}]}, {"intent": "out_of_office", "phrases": [{"text": "on leave", "hits": 1}, {"text": "out of office", "hits": 0}, {"text": "limited access", "hits": 1}, {"text": "not well", "hits": 1}, {"text": "admitted in hospital", "hits": 1}, {"text": "on vacation", "hits": 0}]}, {"intent": "auto_reply", "phrases": [{"text": "email not received", "hits": 0}, {"text": "waitlisted", "hits": 1}, {"text": "boxbe", "hits": 1}, {"text": "auto-reply", "hits": 0}, {"text": "automatic reply", "hits": 0}, {"text": "do not reply", "hits": 0}]}];

export async function getKeywords(db: Database): Promise<Intent[]> {
  const cur = await getSetting<{ intents?: Intent[] } | Record<string, Intent> | null>(db, "reply_keywords", null);
  if (cur && Array.isArray((cur as { intents?: Intent[] }).intents)) return (cur as { intents: Intent[] }).intents;
  const list = cur && Object.keys(cur).length ? Object.values(cur as Record<string, Intent>).filter((x) => x && typeof x === "object" && "intent" in x) : KEYWORD_SEED;
  await setSetting(db, "reply_keywords", { intents: list });
  return list;
}
export async function saveKeywords(db: Database, list: unknown): Promise<Intent[]> {
  if (!Array.isArray(list)) throw new Error("Expected a list of intents");
  const clean: Intent[] = list.map((i) => ({
    intent: String((i as Intent).intent ?? "").trim().toLowerCase().replace(/\s+/g, "_").slice(0, 60),
    label: (i as Intent).label ? String((i as Intent).label).slice(0, 80) : undefined,
    phrases: (Array.isArray((i as Intent).phrases) ? (i as Intent).phrases : []).map((p) => (typeof p === "string" ? { text: p, hits: 0 } : { text: String(p.text ?? ""), hits: Number(p.hits) || 0 }))
      .map((p) => ({ ...p, text: p.text.trim().toLowerCase().slice(0, 120) })).filter((p) => p.text),
  })).filter((i) => i.intent);
  await setSetting(db, "reply_keywords", { intents: clean });
  return clean;
}
/** "^word" = reply starts with that word; otherwise a substring match. */
export function matchPhrase(phrase: string, text: string) {
  const t = text.toLowerCase();
  if (phrase.startsWith("^")) return new RegExp("^\\s*" + phrase.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(t);
  return t.includes(phrase);
}
export function classify(text: string, lib: Intent[]) {
  return lib.filter((i) => i.phrases.some((p) => matchPhrase(p.text, text))).map((i) => i.intent);
}
