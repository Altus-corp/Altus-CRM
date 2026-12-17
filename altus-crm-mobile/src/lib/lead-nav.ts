// The list a lead was opened from, so the lead screen can step to the previous / next one like the web.
let current: string[] = [];

export const rememberList = (assignmentIds: string[]) => {
  current = assignmentIds;
};

/** null when the lead wasn't opened from a list (e.g. from the Call Log). */
export function neighbours(assignmentId: string) {
  const at = current.indexOf(assignmentId);
  if (at < 0 || current.length < 2) return null;
  return { previous: current[(at - 1 + current.length) % current.length], next: current[(at + 1) % current.length], position: `${at + 1}/${current.length}` };
}
