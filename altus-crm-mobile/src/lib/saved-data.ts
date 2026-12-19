import type { Store } from './data-context';
import { getItem, removeItem, setItem } from './storage';

// The last loaded CRM data, kept on this phone so the app opens with it at once, also without a connection.
// One copy, for the signed-in person only, and removed when they sign out.
const KEY = 'data';
// Raise when the shape of Store changes: an older copy is then thrown away instead of misread.
// 2: settings carry `people`; an admin's calls, meetings and references say whose they are.
const VERSION = 2;
// Lets the screen draw the new data first; several changes in a row are written once.
const WRITE_DELAY_MS = 500;

let timer: ReturnType<typeof setTimeout> | undefined;
// One thing at a time, so a write that was under way can't land after the sign-out that removes it.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>, otherwise: T): Promise<T> {
  // Not saved, or not readable: the app just loads from the server.
  const run = queue.then(job).catch(() => otherwise);
  queue = run;
  return run;
}

export const readSaved = (userId: string) =>
  inTurn(async () => {
    const text = await getItem(KEY);
    if (!text) return null;
    const saved = JSON.parse(text) as { version: number; store: Store };
    return saved.version === VERSION && saved.store.ownerId === userId ? saved.store : null;
  }, null);

export function saveSoon(store: Store) {
  clearTimeout(timer);
  timer = setTimeout(() => void inTurn(() => setItem(KEY, JSON.stringify({ version: VERSION, store })), undefined), WRITE_DELAY_MS);
}

export function removeSaved() {
  clearTimeout(timer);
  return inTurn(() => removeItem(KEY), undefined);
}
