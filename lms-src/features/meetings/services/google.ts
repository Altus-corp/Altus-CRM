import "server-only";
import { getEnv } from "@lms/config/env";
import { decryptSecret } from "@lms/lib/server/crypto";
import type { Tx } from "@lms/lib/server/db";
import { RuleViolationError } from "@lms/lib/shared/errors";

/**
 * INT-03 Google Meet. Each Sales Executive connects their own Google account (OAuth,
 * offline access); the refresh token is stored encrypted. The LMS creates a Meet space for
 * a call and later reads the conference's transcript through the Meet REST API.
 *
 * Every network call goes through `fetcher`, so tests can stand in for Google.
 */

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/meetings.space.created",
  "https://www.googleapis.com/auth/meetings.space.readonly",
];

export type Fetcher = typeof fetch;

export function redirectUri(): string {
  return new URL("/api/v1/me/google/callback", getEnv().APP_URL).toString();
}

function client() {
  const env = getEnv();
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new RuleViolationError(
      "GOOGLE_NOT_CONFIGURED",
      "Google Meet is not configured. An Admin needs to set up the Google Cloud OAuth client.",
    );
  }
  return { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET };
}

export function authorizationUrl(state: string): string {
  const c = client();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: c.id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  }).toString();
  return url.toString();
}

async function tokenRequest(params: Record<string, string>, fetcher: Fetcher) {
  const c = client();
  const res = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new GoogleError(
      json.error === "invalid_grant" ? "revoked" : "failed",
      `Google sign-in failed: ${json.error_description ?? json.error ?? res.status}`,
    );
  }
  return json;
}

export class GoogleError extends Error {
  constructor(
    readonly kind: "revoked" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "GoogleError";
  }
}

export async function exchangeCode(code: string, fetcher: Fetcher = fetch) {
  const t = await tokenRequest(
    { code, grant_type: "authorization_code", redirect_uri: redirectUri() },
    fetcher,
  );
  return {
    accessToken: t.access_token as string,
    refreshToken: t.refresh_token ?? null,
    scopes: (t.scope ?? "").split(" ").filter(Boolean),
  };
}

/** Access token for a user's stored connection, or null when there is none. */
export async function accessTokenFor(
  tx: Tx,
  userId: string,
  fetcher: Fetcher = fetch,
): Promise<string | null> {
  const conn = await tx
    .selectFrom("integration_connections")
    .select(["id", "refresh_token_enc", "status"])
    .where("user_id", "=", userId)
    .where("provider", "=", "google")
    .executeTakeFirst();
  if (!conn?.refresh_token_enc || conn.status !== "connected") return null;
  try {
    const t = await tokenRequest(
      { refresh_token: decryptSecret(conn.refresh_token_enc), grant_type: "refresh_token" },
      fetcher,
    );
    return t.access_token as string;
  } catch (e) {
    await tx
      .updateTable("integration_connections")
      .set({
        status: e instanceof GoogleError && e.kind === "revoked" ? "revoked" : "error",
        last_error: (e instanceof Error ? e.message : "Token refresh failed").slice(0, 500),
      })
      .where("id", "=", conn.id)
      .execute();
    return null;
  }
}

async function meetApi<T>(
  token: string,
  path: string,
  fetcher: Fetcher,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetcher(`https://meet.googleapis.com/v2/${path}`, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Google Meet ${res.status}: ${json.error?.message ?? "failed"}`);
  return json;
}

export async function createSpace(token: string, fetcher: Fetcher = fetch) {
  const s = await meetApi<{ name?: string; meetingUri?: string }>(token, "spaces", fetcher, {
    method: "POST",
    body: {},
  });
  if (!s.name || !s.meetingUri) throw new Error("Google Meet returned no meeting link");
  return { spaceName: s.name, joinUrl: s.meetingUri };
}

export type FetchedTranscript = {
  text: string;
  startedAt: Date | null;
  endedAt: Date | null;
};

/**
 * The transcript of the latest conference in a space, or null when Google has not finished
 * generating it yet. Lines read "Name: what they said".
 */
export async function fetchTranscript(
  token: string,
  spaceName: string,
  fetcher: Fetcher = fetch,
): Promise<FetchedTranscript | null> {
  const records = await meetApi<{
    conferenceRecords?: { name: string; startTime?: string; endTime?: string }[];
  }>(token, `conferenceRecords?filter=${encodeURIComponent(`space.name="${spaceName}"`)}`, fetcher);
  const record = records.conferenceRecords?.[0];
  if (!record?.endTime) return null;
  const transcripts = await meetApi<{ transcripts?: { name: string; state?: string }[] }>(
    token,
    `${record.name}/transcripts`,
    fetcher,
  );
  const ready = transcripts.transcripts?.find((t) => t.state === "FILE_GENERATED");
  if (!ready) return null;

  const people = await meetApi<{
    participants?: {
      name: string;
      signedinUser?: { displayName?: string };
      anonymousUser?: { displayName?: string };
      phoneUser?: { displayName?: string };
    }[];
  }>(token, `${record.name}/participants?pageSize=100`, fetcher);
  const names = new Map(
    (people.participants ?? []).map((p) => [
      p.name,
      p.signedinUser?.displayName ??
        p.anonymousUser?.displayName ??
        p.phoneUser?.displayName ??
        "Participant",
    ]),
  );

  const lines: string[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 50; page += 1) {
    const q = `pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const entries = await meetApi<{
      transcriptEntries?: { participant?: string; text?: string }[];
      nextPageToken?: string;
    }>(token, `${ready.name}/entries?${q}`, fetcher);
    for (const e of entries.transcriptEntries ?? []) {
      if (e.text) lines.push(`${names.get(e.participant ?? "") ?? "Participant"}: ${e.text}`);
    }
    pageToken = entries.nextPageToken;
    if (!pageToken) break;
  }
  return {
    text: lines.join("\n").slice(0, 500_000),
    startedAt: record.startTime ? new Date(record.startTime) : null,
    endedAt: new Date(record.endTime),
  };
}
