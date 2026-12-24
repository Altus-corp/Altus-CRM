import { runtime } from "@mm/lib/runtime";
const ENUM_KEYS = new Set(["schedulingType", "mode", "status", "field", "direction"]);

// Build GraphQL input literals (avoids guessing input type names). Enum fields are emitted unquoted.
function lit(value: unknown, key = ""): string {
  if (Array.isArray(value)) return "[" + value.map((v) => lit(v, key)).join(", ") + "]";
  if (value && typeof value === "object") return "{" + Object.entries(value).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}: ${lit(v, k)}`).join(", ") + "}";
  if (typeof value === "string" && ENUM_KEYS.has(key) && /^[A-Za-z_]+$/.test(value)) return value;
  return JSON.stringify(value);
}

export async function bufferQuery<T>(token: string, query: string): Promise<T> {
  const r = await fetch(runtime.buffer_api_url, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }), signal: AbortSignal.timeout(20000),
  });
  if (r.status === 401) throw new Error("Buffer rejected the API key (401). Create a new key in Buffer → Settings → API.");
  const j = await r.json().catch(() => ({})) as { data?: T; errors?: { message: string }[] };
  if (j.errors?.length) throw new Error("Buffer: " + j.errors.map((e) => e.message).join("; "));
  if (!r.ok) throw new Error(`Buffer HTTP ${r.status}`);
  return j.data as T;
}

export async function fetchOrgsAndChannels(token: string) {
  const a = await bufferQuery<{ account: { organizations: { id: string; name: string }[] } }>(token, `query { account { organizations { id name } } }`);
  const orgs = a.account?.organizations ?? [];
  const channels: { id: string; name: string; service: string; organizationId: string; avatar?: string }[] = [];
  for (const org of orgs) {
    const c = await bufferQuery<{ channels: { id: string; name: string; service: string; avatar?: string }[] }>(token,
      `query { channels(input: ${lit({ organizationId: org.id })}) { id name service avatar } }`);
    for (const ch of c.channels ?? []) channels.push({ ...ch, organizationId: org.id });
  }
  return { orgs, channels };
}

export async function createBufferPost(token: string, input: { channelId: string; text: string; mode: string; dueAt?: string | null; media: { url: string; type: "image" | "video" }[] }) {
  const assets = input.media.map((m) => (m.type === "video" ? { video: { url: m.url } } : { image: { url: m.url } }));
  const payload = { text: input.text, channelId: input.channelId, schedulingType: "automatic", mode: input.mode, dueAt: input.dueAt || undefined, assets: assets.length ? assets : undefined };
  const data = await bufferQuery<{ createPost: { post?: { id: string; dueAt?: string }; message?: string } }>(token,
    `mutation { createPost(input: ${lit(payload)}) { ... on PostActionSuccess { post { id dueAt } } ... on MutationError { message } } }`);
  if (!data.createPost?.post) throw new Error(data.createPost?.message ?? "Buffer did not create the post");
  return data.createPost.post;
}

export async function fetchPosts(token: string, organizationId: string, status: "sent" | "scheduled", channelIds?: string[]) {
  const input = { organizationId, filter: { status: [status], channelIds: channelIds?.length ? channelIds : undefined },
    sort: status === "scheduled" ? [{ field: "dueAt", direction: "asc" }] : undefined };
  const fields = status === "sent" ? "metrics { type name value unit } metricsUpdatedAt" : "createdAt";
  const data = await bufferQuery<{ posts: { edges: { node: Record<string, unknown> }[] } }>(token,
    `query { posts(first: 50, input: ${lit(input)}) { edges { node { id text dueAt channelId ${fields} } } } }`);
  return (data.posts?.edges ?? []).map((e) => e.node);
}
