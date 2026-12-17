import * as SecureStore from 'expo-secure-store';

// The sign-in session, kept in the phone's keystore (encrypted) rather than in the app's plain storage.
// One entry should stay under about 2 KB and a session is larger, so it is stored in parts. New parts go next to the
// old ones and only then is the head switched over, so an app closed halfway still opens with a whole session.

const PART = 1800;
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
type Head = { slot: 'a' | 'b'; count: number };
const partKey = (key: string, slot: string, i: number) => `${key}.${slot}.${i}`;

// Read on every request, so the keystore is only asked once.
const memory = new Map<string, string | null>();
// One at a time: a save never mixes with a sign-out.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = queue.then(work, work);
  queue = done.catch(() => {});
  return done;
}

async function headOf(key: string): Promise<Head | null> {
  const head = /^([ab]):(\d+)$/.exec((await SecureStore.getItemAsync(key, OPTIONS)) ?? '');
  return head && { slot: head[1] as Head['slot'], count: Number(head[2]) };
}
async function removeParts(key: string, head: Head | null) {
  for (let i = 0; head && i < head.count; i++) await SecureStore.deleteItemAsync(partKey(key, head.slot, i), OPTIONS);
}
async function write(key: string, value: string) {
  // Supabase saves JSON, where other letters can be written as \uXXXX: one character is then one byte.
  const plain = value.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const old = await headOf(key);
  const head: Head = { slot: old?.slot === 'a' ? 'b' : 'a', count: Math.ceil(plain.length / PART) };
  for (let i = 0; i < head.count; i++) await SecureStore.setItemAsync(partKey(key, head.slot, i), plain.slice(i * PART, (i + 1) * PART), OPTIONS);
  await SecureStore.setItemAsync(key, `${head.slot}:${head.count}`, OPTIONS);
  // Saved by now; parts left behind are overwritten later.
  await removeParts(key, old).catch(() => {});
}
async function read(key: string): Promise<string | null> {
  const head = await headOf(key);
  if (!head) return null;
  const parts: string[] = [];
  for (let i = 0; i < head.count; i++) {
    const part = await SecureStore.getItemAsync(partKey(key, head.slot, i), OPTIONS);
    if (part == null) return null;
    parts.push(part);
  }
  return parts.join('');
}

/** The session an earlier version of the app left in plain storage: moved over, so nobody has to sign in again. */
async function moveOld(key: string): Promise<string | null> {
  const old = localStorage.getItem(key);
  if (!old) return null;
  try {
    await write(key, old);
    localStorage.removeItem(key);
  } catch {
    // Still in its old place for the next start.
  }
  return old;
}

export const sessionStorage = {
  getItem: (key: string) =>
    inTurn(async () => {
      const known = memory.get(key);
      if (known !== undefined) return known;
      let value: string | null;
      try {
        // The keystore can be busy for a moment right after the phone starts.
        value = await read(key).catch(() => read(key));
      } catch {
        // Not remembered, so the next request asks the keystore again.
        return null;
      }
      value ??= await moveOld(key);
      memory.set(key, value);
      return value;
    }),
  setItem: (key: string, value: string) =>
    inTurn(async () => {
      memory.set(key, value);
      try {
        await write(key, value);
      } catch {
        // The keystore refused: signed in until the app is closed, and never saved unprotected.
      }
      localStorage.removeItem(key);
    }),
  removeItem: (key: string) =>
    inTurn(async () => {
      memory.set(key, null);
      localStorage.removeItem(key);
      try {
        const head = await headOf(key);
        // The head goes first: without it the parts are no session.
        await SecureStore.deleteItemAsync(key, OPTIONS);
        await removeParts(key, head);
      } catch {
        // Nothing more can be done here.
      }
    }),
};
