import { z } from "zod";

/**
 * Z4 feedback forms and F7.08–F7.12: checking a prospect's answers and working out what
 * they mean for the lead. Pure, so every rule is unit-tested.
 */

export const QUESTION_TYPES = [
  "rating",
  "single",
  "multiple",
  "dropdown",
  "text",
  "button",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_TARGETS = [
  "feedback_score",
  "temperature",
  "lead_needs",
  "lead_team_size",
  "task_time_preference",
  "lead_note",
  "priority_task",
] as const;
export type QuestionTarget = (typeof QUESTION_TARGETS)[number];

export const TARGET_LABELS: Record<QuestionTarget, string> = {
  feedback_score: "Feedback score (0–10)",
  temperature: "Temperature",
  lead_needs: "Lead: what they need",
  lead_team_size: "Lead: team size",
  task_time_preference: "Task: best time to call",
  lead_note: "Lead note",
  priority_task: "Priority task (call within 2 h)",
};

export const TYPE_LABELS: Record<QuestionType, string> = {
  rating: "Rating 0–10",
  single: "One choice",
  multiple: "Several choices",
  dropdown: "Dropdown",
  text: "Text",
  button: "Button",
};

export type Temperature = "hot" | "warm" | "cold";

export type FormQuestion = {
  id: string;
  type: QuestionType;
  prompt: string;
  options: string[];
  mapsTo: QuestionTarget;
  temperatureMap: Record<string, Temperature>;
  required: boolean;
};

export type Answer = string | string[] | number | boolean;
export type Answers = Record<string, Answer | undefined>;

export const answersSchema = z.record(
  z.string().max(64),
  z.union([
    z.string().max(1000),
    z.array(z.string().max(200)).max(20),
    z.number().min(0).max(10),
    z.boolean(),
  ]),
);

export type FeedbackOutcome = {
  temperature: Temperature | null;
  feedbackScore: number | null;
  needs: string[];
  teamSize: string | null;
  bestTimeToCall: string | null;
  note: string | null;
  requestedCall: boolean;
  /** Question prompt → readable answer, for the timeline and the snapshot. */
  readable: { prompt: string; answer: string }[];
};

const RANK: Record<Temperature, number> = { cold: 1, warm: 2, hot: 3 };
const hotter = (a: Temperature | null, b: Temperature | null): Temperature | null =>
  !a ? b : !b ? a : RANK[b] > RANK[a] ? b : a;

/** A 0–10 score as a temperature when no question decides it (8+ hot, 5–7 warm). */
export function scoreTemperature(score: number): Temperature {
  return score >= 8 ? "hot" : score >= 5 ? "warm" : "cold";
}

function isEmpty(a: Answer | undefined): boolean {
  return (
    a === undefined ||
    a === false ||
    (typeof a === "string" && a.trim() === "") ||
    (Array.isArray(a) && a.length === 0)
  );
}

/**
 * Checks the answers against the form (unknown options and missing required answers are
 * refused) and works out the lead updates. Answers to unknown questions are ignored.
 */
export function evaluateFeedback(
  questions: FormQuestion[],
  answers: Answers,
):
  | { ok: true; outcome: FeedbackOutcome; clean: Record<string, Answer> }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const clean: Record<string, Answer> = {};
  const out: FeedbackOutcome = {
    temperature: null,
    feedbackScore: null,
    needs: [],
    teamSize: null,
    bestTimeToCall: null,
    note: null,
    requestedCall: false,
    readable: [],
  };
  let mappedTemperature: Temperature | null = null;

  for (const q of questions) {
    const raw = answers[q.id];
    if (isEmpty(raw)) {
      if (q.required && q.type !== "button") errors[q.id] = "Please answer this question.";
      continue;
    }
    let value: Answer;
    switch (q.type) {
      case "rating": {
        const n = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isInteger(n) || n < 0 || n > 10) {
          errors[q.id] = "Choose a number from 0 to 10.";
          continue;
        }
        value = n;
        break;
      }
      case "single":
      case "dropdown": {
        if (typeof raw !== "string" || !q.options.includes(raw)) {
          errors[q.id] = "Choose one of the options.";
          continue;
        }
        value = raw;
        break;
      }
      case "multiple": {
        const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
        if (!list.every((v) => q.options.includes(v))) {
          errors[q.id] = "Choose from the options.";
          continue;
        }
        value = [...new Set(list)];
        break;
      }
      case "text": {
        if (typeof raw !== "string") {
          errors[q.id] = "Write your answer.";
          continue;
        }
        value = raw.trim().slice(0, 1000);
        break;
      }
      case "button": {
        if (raw !== true && !(typeof raw === "string" && q.options.includes(raw))) continue;
        value = true;
        break;
      }
    }
    clean[q.id] = value;
    out.readable.push({
      prompt: q.prompt,
      answer: Array.isArray(value)
        ? value.join(", ")
        : value === true
          ? (q.options[0] ?? "Yes")
          : String(value),
    });

    // Temperature from an option's mapping, whatever the question saves to.
    if (typeof value === "string" && q.temperatureMap[value]) {
      mappedTemperature = hotter(mappedTemperature, q.temperatureMap[value] ?? null);
    }
    switch (q.mapsTo) {
      case "feedback_score":
        if (typeof value === "number") out.feedbackScore = value;
        break;
      case "lead_needs":
        out.needs = [
          ...new Set([...out.needs, ...(Array.isArray(value) ? value : [String(value)])]),
        ];
        break;
      case "lead_team_size":
        out.teamSize = String(value).slice(0, 40);
        break;
      case "task_time_preference":
        out.bestTimeToCall = String(value).slice(0, 60);
        break;
      case "lead_note":
        if (typeof value === "string" && value) out.note = value;
        break;
      case "priority_task":
        out.requestedCall = true;
        break;
      case "temperature":
        break;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };

  // F7.09: a call request is always hot; otherwise mapped answers, then the score.
  out.temperature = out.requestedCall
    ? "hot"
    : (mappedTemperature ??
      (out.feedbackScore !== null ? scoreTemperature(out.feedbackScore) : null));
  return { ok: true, outcome: out, clean };
}
