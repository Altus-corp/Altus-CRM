import { addDays, daysBetween, type DateKey } from "@lms/lib/shared/dates";

/**
 * Plan state for one Ambassador (A1, A2, F4). Pure.
 */

export type PlanItem = {
  assignmentId: string;
  videoId: string;
  srNo: number;
  isRequired: boolean;
  /** Effective lock: the video's own flag, or the path default (AMB-02). */
  sequentialLock: boolean;
  completed: boolean;
};

/**
 * A video is locked if its lock is on and any earlier required video isn't completed.
 */
export function lockedIds(items: readonly PlanItem[]): Set<string> {
  const sorted = [...items].sort((a, b) => a.srNo - b.srNo);
  const locked = new Set<string>();
  let blocked = false;
  for (const item of sorted) {
    if (item.sequentialLock && blocked) locked.add(item.videoId);
    if (item.isRequired && !item.completed) blocked = true;
  }
  return locked;
}

/**
 * AMB-01: completed = watched ≥ threshold and (FAQ not required, or passed — or merely
 * submitted when the "unlock only after pass" setting is off).
 */
export function isCompleted(input: {
  watched: boolean;
  faqRequired: boolean;
  hasQuestions: boolean;
  submitted: boolean;
  passed: boolean;
  unlockAfterPass: boolean;
}): boolean {
  if (!input.watched) return false;
  if (!input.faqRequired || !input.hasQuestions) return true;
  return input.unlockAfterPass ? input.passed : input.submitted;
}

/** "Day N since joining": the joining day is Day 1 (AMB-03). */
export function dayNumber(joinedOn: DateKey, today: DateKey): number {
  return Math.max(1, daysBetween(joinedOn, today) + 1);
}

export function idealDate(joinedOn: DateKey, idealDay: number): DateKey {
  return addDays(joinedOn, idealDay);
}

/** Delay days (06 §9.7, 08 §1). Mirrors lms.delay_days() in SQL. */
export function delayDays(target: DateKey, watchedOn: DateKey | null, today: DateKey): number {
  return Math.max(0, daysBetween(target, watchedOn ?? today));
}

/** Learning stage for M1/Z8 (precedence Complete > Delayed > In progress > Not started). */
export function learningStage(input: {
  required: number;
  completedRequired: number;
  anyProgress: boolean;
  delayed: boolean;
}): "complete" | "delayed" | "in_progress" | "not_started" {
  if (input.required > 0 && input.completedRequired >= input.required) return "complete";
  if (input.delayed) return "delayed";
  if (input.anyProgress || input.completedRequired > 0) return "in_progress";
  return "not_started";
}
