import { Pill } from "./Pill";
import type { Tone } from "./tones";

/** R6 rule 3: 0 days green, 1–3 days amber, more than 3 days red. */
export function delayTone(days: number): Tone {
  if (days <= 0) return "ok";
  if (days <= 3) return "warn";
  return "bad";
}

export function DelayBadge({ days }: { days: number }) {
  const value = Math.max(0, Math.floor(days));
  return (
    <Pill tone={delayTone(value)}>
      {value}
      <span aria-hidden="true"> d</span>
      <span className="sr-only">{value === 1 ? " day late" : " days late"}</span>
    </Pill>
  );
}
