/**
 * FAQ attempts (A4, F4.08–F4.11). Pure.
 * Correct answers live only in the attempt snapshot on the server; the learner gets
 * questions without them, and grading happens here, server-side.
 */

export type FaqType = "single" | "multiple" | "true_false";

export type SnapshotQuestion = {
  id: string;
  type: FaqType;
  prompt: string;
  explanation: string;
  options: { id: string; label: string; correct: boolean }[];
};

/** What the learner may see before submitting. */
export type PublicQuestion = {
  id: string;
  type: FaqType;
  prompt: string;
  options: { id: string; label: string }[];
};

export function toPublicQuestions(snapshot: SnapshotQuestion[]): PublicQuestion[] {
  return snapshot.map((q) => ({
    id: q.id,
    type: q.type,
    prompt: q.prompt,
    options: q.options.map((o) => ({ id: o.id, label: o.label })),
  }));
}

/** Deterministic shuffle (seeded by the attempt), so a reload shows the same order. */
export function shuffle<T>(items: readonly T[], seed: string): T[] {
  const out = [...items];
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 1_000_000) / 1_000_000;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export type GradedQuestion = {
  questionId: string;
  prompt: string;
  selected: string[];
  correctOptionIds: string[];
  isCorrect: boolean;
  explanation: string;
};

export type Grade = { scorePercent: number; passed: boolean; questions: GradedQuestion[] };

/**
 * A question is right only when the selected set equals the correct set exactly
 * (no partial credit for "multiple"). Score = floor(right ÷ total × 100).
 */
export function gradeAttempt(
  snapshot: SnapshotQuestion[],
  answers: Record<string, string[]>,
  passPercent: number,
): Grade {
  const questions = snapshot.map((q) => {
    const valid = new Set(q.options.map((o) => o.id));
    const selected = [...new Set((answers[q.id] ?? []).filter((id) => valid.has(id)))];
    const correctOptionIds = q.options.filter((o) => o.correct).map((o) => o.id);
    const isCorrect =
      selected.length === correctOptionIds.length &&
      correctOptionIds.every((id) => selected.includes(id));
    return {
      questionId: q.id,
      prompt: q.prompt,
      selected,
      correctOptionIds,
      isCorrect,
      explanation: q.explanation,
    };
  });
  const right = questions.filter((q) => q.isCorrect).length;
  const scorePercent = snapshot.length === 0 ? 100 : Math.floor((right / snapshot.length) * 100);
  return { scorePercent, passed: scorePercent >= passPercent, questions };
}

/** Every question answered, with one choice for single/true-false. */
export function missingAnswers(
  snapshot: SnapshotQuestion[],
  answers: Record<string, string[]>,
): string[] {
  return snapshot
    .filter((q) => {
      const a = answers[q.id] ?? [];
      return a.length === 0 || (q.type !== "multiple" && a.length !== 1);
    })
    .map((q) => q.id);
}

/** Total attempts allowed: the first one, the retakes, and any staff grants (R7). */
export function attemptsAllowed(retakes: number, grants: number): number {
  return 1 + Math.max(0, retakes) + Math.max(0, grants);
}

/** Builder validation used at publish time (F1.08). */
export function faqProblems(
  questions: { prompt: string; options: { label: string; correct: boolean }[]; type: FaqType }[],
): string[] {
  const problems: string[] = [];
  questions.forEach((q, i) => {
    const n = i + 1;
    if (q.prompt.trim().length < 3) problems.push(`Question ${n} needs a question text.`);
    if (q.options.length < 2) problems.push(`Question ${n} needs at least two options.`);
    const correct = q.options.filter((o) => o.correct).length;
    if (correct === 0) problems.push(`Question ${n} needs a correct answer.`);
    if (q.type !== "multiple" && correct > 1)
      problems.push(`Question ${n} can have only one correct answer.`);
    if (q.options.some((o) => o.label.trim() === ""))
      problems.push(`Question ${n} has an empty option.`);
  });
  return problems;
}
