// No request may wait forever: on a weak mobile signal a request can stall without failing, and everything
// queued behind it (list loads, refresh, a save's busy state) would stall with it until the app is closed.

/** Reading data: long enough for a slow connection. */
export const READ_TIMEOUT_MS = 30_000;
/** Saving: longer than the server's own 60 s limit, so a save the server is still working on is never cut off. */
export const WRITE_TIMEOUT_MS = 70_000;

export class RequestTimeoutError extends Error {
  constructor() {
    super('Request timed out.');
    this.name = 'RequestTimeoutError';
  }
}

/** fetch() that gives up after `ms`. Rejects with RequestTimeoutError then, as fetch() would on a network error. */
export async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, ms = READ_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  // A caller's own cancel still works.
  const outer = init.signal;
  if (outer?.aborted) controller.abort();
  else outer?.addEventListener('abort', () => controller.abort());
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    throw timedOut ? new RequestTimeoutError() : error;
  } finally {
    clearTimeout(timer);
  }
}
