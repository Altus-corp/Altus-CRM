"use client";

/**
 * Browser calls to /api/v1 (mutations, ADR-009). Same-origin, JSON, error envelope.
 * Reads for pages happen on the server; this is for commands and small live lookups.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string[]> = {},
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** First message for a field, for inline errors. */
  field(name: string): string | undefined {
    return this.fields[name]?.[0];
  }
}

type Options = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** For ⟳ endpoints: reuse the same key when retrying the same user action. */
  idempotencyKey?: string;
  signal?: AbortSignal;
};

export async function api<T = unknown>(path: string, options: Options = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers,
      credentials: "same-origin",
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(
      0,
      "NETWORK",
      "You seem to be offline. Check your connection and try again.",
    );
  }
  const text = await response.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const envelope = (
      data as {
        error?: {
          code?: string;
          message?: string;
          fields?: Record<string, string[]>;
          requestId?: string;
        };
      } | null
    )?.error;
    if (
      response.status === 401 &&
      typeof window !== "undefined" &&
      !path.startsWith("/api/v1/auth/")
    ) {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load drops every cached render of the old session
      window.location.assign(
        `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
      );
    }
    throw new ApiError(
      response.status,
      envelope?.code ?? "ERROR",
      envelope?.message ?? "Something went wrong. Try again.",
      envelope?.fields ?? {},
      envelope?.requestId,
    );
  }
  return data as T;
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

/** Collect a <form>'s fields into an object (repeated names become arrays). */
export function formValues(form: HTMLFormElement): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  const data = new FormData(form);
  for (const [key, value] of data.entries()) {
    if (typeof value !== "string") continue;
    const existing = out[key];
    if (existing === undefined) out[key] = value;
    else out[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
  }
  return out;
}
