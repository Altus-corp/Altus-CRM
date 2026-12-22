// Reply intent keywords — ported from Marketing-Manager lib/reply-keywords.ts (seeded there from real replies).
// Used to label a reply (interested / not interested / question …) on the dashboard. Pure.
export type Phrase = { text: string; hits: number };
export type Intent = { intent: string; label?: string; phrases: Phrase[] };

export const KEYWORD_SEED: Intent[] = [
  { intent: "interested", phrases: [{ text: "interested in a demo", hits: 1 }, { text: "i am interested", hits: 1 }, { text: "let's connect", hits: 1 }, { text: "will join the meet", hits: 1 }, { text: "sure", hits: 1 }, { text: "sounds good", hits: 0 }, { text: "yes", hits: 0 }] },
  { intent: "demo", phrases: [{ text: "demo", hits: 3 }, { text: "short demo", hits: 1 }, { text: "show me", hits: 0 }] },
  { intent: "call_back", phrases: [{ text: "please call", hits: 1 }, { text: "call on", hits: 1 }, { text: "call me", hits: 0 }, { text: "connect over zoom", hits: 1 }, { text: "1-2-1", hits: 1 }, { text: "join the meet", hits: 1 }, { text: "reschedule the meeting", hits: 1 }, { text: "what time", hits: 0 }] },
  { intent: "send_details", phrases: [{ text: "send details", hits: 0 }, { text: "share details", hits: 0 }, { text: "more details", hits: 0 }, { text: "doesn't mention whether", hits: 1 }, { text: "brochure", hits: 0 }, { text: "pricing", hits: 0 }] },
  { intent: "not_interested", phrases: [{ text: "not interested", hits: 1 }, { text: "no, thank you", hits: 1 }, { text: "no thank you", hits: 0 }, { text: "not going to make any change", hits: 1 }, { text: "already are working on", hits: 1 }, { text: "not into", hits: 1 }] },
  { intent: "unsubscribe_no", phrases: [{ text: "^no", hits: 11 }, { text: "remove our email", hits: 1 }, { text: "remove me", hits: 0 }, { text: "unsubscribe", hits: 0 }, { text: "stop emailing", hits: 0 }, { text: "don't contact", hits: 0 }] },
  { intent: "out_of_office", phrases: [{ text: "on leave", hits: 1 }, { text: "out of office", hits: 0 }, { text: "limited access", hits: 1 }, { text: "not well", hits: 1 }, { text: "admitted in hospital", hits: 1 }, { text: "on vacation", hits: 0 }] },
  { intent: "auto_reply", phrases: [{ text: "email not received", hits: 0 }, { text: "waitlisted", hits: 1 }, { text: "boxbe", hits: 1 }, { text: "auto-reply", hits: 0 }, { text: "automatic reply", hits: 0 }, { text: "do not reply", hits: 0 }] },
];

/** "^word" = reply starts with that word; otherwise a substring match. */
export function matchPhrase(phrase: string, text: string) {
  const t = text.toLowerCase();
  if (phrase.startsWith("^")) return new RegExp("^\\s*" + phrase.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(t);
  return t.includes(phrase);
}
export function classify(text: string, lib: Intent[] = KEYWORD_SEED) {
  return lib.filter((i) => i.phrases.some((p) => matchPhrase(p.text, text))).map((i) => i.intent);
}

/** email_replies.classification from the intents (and whether it was an opt-out / auto-reply). */
export function replyClass(intents: string[], kind: "reply" | "opt_out" | "auto_reply"): "interested" | "not_interested" | "opt_out" | "question" | "out_of_office" | "auto_reply" | "other" {
  if (kind === "opt_out") return "opt_out";
  if (kind === "auto_reply") return intents.includes("out_of_office") ? "out_of_office" : "auto_reply";
  if (intents.includes("unsubscribe_no")) return "opt_out";
  if (intents.includes("not_interested")) return "not_interested";
  if (intents.some((i) => ["interested", "demo", "call_back"].includes(i))) return "interested";
  if (intents.includes("send_details")) return "question";
  if (intents.includes("out_of_office")) return "out_of_office";
  return "other";
}
