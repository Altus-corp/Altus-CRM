// The prospect's watch page (phase 5 · C1) — what the page receives. Only what this one prospect may see:
// his first name, the sender's name, the videos sent to him. No prices, no other prospect, no raw lead.
import type { PublicForm } from "./feedback-types";

export type WatchSibling = { token: string; code: string; title: string; current: boolean };
export type WatchData = {
  token: string; expired: boolean; prospectName: string; senderName: string; senderIsAmbassador: boolean;
  code: string; title: string; description: string; videoUrl: string | null; thumbnailUrl: string | null; durationSec: number | null;
  resumeSec: number; siblings: WatchSibling[]; form: PublicForm | null; feedbackDone: boolean; optedOut: boolean;
  callHours: number; relinkRequested: boolean;
};
export type FeedbackReply = { ok: boolean; message?: string; ownerFirst?: string | null; callBy?: string | null; offerStop?: boolean };
