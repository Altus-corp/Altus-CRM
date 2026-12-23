// LMS learning (phase 3) — what the "My learning" screens (A1–A4) receive. Only what an Ambassador may
// see: no target dates, delay days or FAQ scores (unless the rules let him see his own score), and the
// right answers of a FAQ never reach the browser before he submits.
import type { Tone } from "@/app/lib/crm2/config";
import type { FaqKind } from "./content-types";

/** watched = watched and FAQ done (in the Watched tab) · faq = watched, FAQ still to answer ·
 * in_progress = started · up_next = in Up next, not started · locked = waiting for an earlier video ·
 * pending = later on the path. */
export type MyVideoState = "watched" | "faq" | "in_progress" | "up_next" | "locked" | "pending";

export type MyVideo = {
  id: string; sr: number; subject: { name: string; tone: Tone } | null; title: string; description: string; tags: string[];
  thumbnailUrl: string | null; durationSec: number | null; idealDay: number; idealDate: string;
  /** faqOpen: the FAQ can be taken now (watched, not yet passed, attempts left) — no score is revealed. */
  faqCount: number; faqDone: boolean; faqOpen: boolean; pct: number; furthestSec: number; watchedAt: string | null;
  state: MyVideoState; inUpNext: boolean; playable: boolean; lockedBy: number | null; rewatch: boolean;
};

export type MyRules = { watchPct: number; upNext: number; sequential: boolean; maxSpeed: number; showOwnScore: boolean };

export type MyPath = {
  firstName: string; joinedAt: string; dayNo: number; videos: MyVideo[]; rules: MyRules;
  /** An in-app reminder from his Sales Executive he has not closed yet (phase 6). */
  reminder: { id: string; from: string; message: string; at: string } | null;
};

export type PlayerData = {
  video: MyVideo & { videoUrl: string; version: number }; total: number; resumeAt: number; note: string;
  watermark: string; next: MyVideo[]; rules: MyRules;
};

export type FaqForm = {
  videoId: string; title: string; sr: number; pct: number; attemptNo: number; retakes: number; attemptsLeft: number; passedBefore: boolean;
  questions: { id: string; kind: FaqKind; question: string; options: { id: string; text: string }[] }[];
};

export type FaqResult = {
  passed: boolean; scorePct: number | null; attemptsLeft: number; coaching: boolean; next: { id: string; title: string; sr: number } | null;
  results: { id: string; right: boolean; correctIds: string[]; pickedIds: string[]; explanation: string }[];
};

export type Heartbeat = { furthestSec: number; pct: number; watchedAt: string | null; justWatched: boolean };
