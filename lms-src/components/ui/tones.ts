/**
 * The seven status tones (01 §2.1). Class strings are written out in full so Tailwind
 * can find them. Every tone always appears with text, never as colour alone.
 */
export type Tone = "ok" | "warn" | "bad" | "info" | "new" | "pend" | "neutral";

export const TONES: readonly Tone[] = ["ok", "warn", "bad", "info", "new", "pend", "neutral"];

export const toneSurface: Record<Tone, string> = {
  ok: "bg-ok-bg border-ok-line text-ok-ink",
  warn: "bg-warn-bg border-warn-line text-warn-ink",
  bad: "bg-bad-bg border-bad-line text-bad-ink",
  info: "bg-info-bg border-info-line text-info-ink",
  new: "bg-new-bg border-new-line text-new-ink",
  pend: "bg-pend-bg border-pend-line text-pend-ink",
  neutral: "bg-neutral-bg border-neutral-line text-neutral-ink",
};

export const toneDot: Record<Tone, string> = {
  ok: "bg-ok-dot",
  warn: "bg-warn-dot",
  bad: "bg-bad-dot",
  info: "bg-info-dot",
  new: "bg-new-dot",
  pend: "bg-pend-dot",
  neutral: "bg-neutral-dot",
};
