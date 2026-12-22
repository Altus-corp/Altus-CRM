
import { createHash, timingSafeEqual } from "node:crypto";

function same(actual: string, expected: string) {
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(actual), digest(expected));
}

export function isIngestAuthorized(authorization: string | null, token?: string): boolean {
  return !!token && !!authorization && authorization.length <= 4096 && same(authorization, `Bearer ${token}`);
}

export function privateJson(data: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "private, no-store");
  return Response.json(data, { ...init, headers });
}
