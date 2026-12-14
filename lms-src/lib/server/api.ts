import "server-only";
import { connection } from "next/server";
import type { Logger } from "pino";
import { z } from "zod";
import { getEnv } from "@lms/config/env";
import {
  AppError,
  ConflictError,
  NotFoundError,
  RateLimitedError,
  RuleViolationError,
  UnauthenticatedError,
  ValidationError,
  type ErrorEnvelope,
  type FieldErrors,
} from "@lms/lib/shared/errors";
import type { Role } from "@lms/features/authorization/domain/permissions";
import { hasRole, requireActor, type Actor } from "./auth";
import { withIdempotency } from "./idempotency";
import { hashUserId, logger } from "./logging";
import { API_5XX_BUCKET, countEvent, enforceRateLimit, type RateLimitRule } from "./rate-limit";
import { bearerToken, isSameOrigin, safeEqual } from "./security";

/**
 * Wrapper for every `/api/v1` route handler (05 §5.1). Route handlers stay thin:
 * parse, authenticate, call a service, return data. This wrapper owns:
 * request ID, auth mode, same-origin check, Zod parsing, rate limit, error envelope, logging.
 *
 * Auth modes:
 *   - "public":   no session (health, tracked-link endpoints keyed by token).
 *   - "internal": `Authorization: Bearer <TICK_SECRET>` (scheduler tick, detailed health).
 *   - "user":     Supabase cookie session → Actor (401 when signed out, 403 when suspended).
 *                 `roles` limits the route to those roles; others get 404 (04 §2 "None").
 *
 * `idempotent: true` (07 ⟳): an `Idempotency-Key` header is required; a repeat with the
 * same key returns the stored response instead of running the command twice.
 */

export type AuthMode = "public" | "internal" | "user";

type Schema<T> = z.ZodType<T>;

export type ApiContext<B, Q, P> = {
  requestId: string;
  /** Set when auth is "user". */
  actor: Actor;
  body: B;
  query: Q;
  params: P;
  log: Logger;
  /** True when a public route was called with a valid internal bearer token. */
  internal: boolean;
};

type Options<B, Q> = {
  auth: AuthMode;
  body?: Schema<B>;
  query?: Schema<Q>;
  /**
   * Fixed-window limit. Public and internal routes are checked before any parsing; user
   * routes after sign-in, so `key` gets the actor and a limit can be per person (a shared
   * office IP must not lock out colleagues). The bucket is `<path>:<key>`.
   */
  rateLimit?: RateLimitRule & { key: (request: Request, actor: Actor | null) => string };
  /** Defaults to true for mutating methods unless auth is "internal" (bearer, no cookies). */
  sameOrigin?: boolean;
  roles?: Role[];
  idempotent?: boolean;
};

type RouteContext<P> = { params: Promise<P> };

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_BODY_BYTES = 256 * 1024;

export function withApi<B = undefined, Q = undefined, P = Record<string, string>>(
  options: Options<B, Q>,
  handler: (request: Request, ctx: ApiContext<B, Q, P>) => Promise<Response | unknown>,
) {
  return async (request: Request, routeContext?: RouteContext<P>): Promise<Response> => {
    await connection(); // API responses are always computed per request
    const started = performance.now();
    const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
    const path = new URL(request.url).pathname;
    let log = logger().child({ requestId, route: path, method: request.method });

    let response: Response;
    try {
      const env = getEnv();
      const internal = hasInternalToken(request, env.TICK_SECRET);
      if (options.auth === "internal" && !internal) throw new UnauthenticatedError("Unauthorized.");

      const checkOrigin =
        options.sameOrigin ?? (MUTATING.has(request.method) && options.auth !== "internal");
      if (checkOrigin && !isSameOrigin(request.headers, env.APP_URL, request.url)) {
        throw new AppForbiddenOrigin();
      }

      const limit = async (who: Actor | null) => {
        if (!options.rateLimit) return;
        const { key, ...rule } = options.rateLimit;
        await enforceRateLimit(`${path}:${key(request, who)}`, rule);
      };
      if (options.auth !== "user") await limit(null);

      const query = options.query
        ? parseWith(options.query, Object.fromEntries(new URL(request.url).searchParams))
        : (undefined as Q);
      const body = options.body
        ? parseWith(options.body, await readJson(request))
        : (undefined as B);
      const params = (routeContext ? await routeContext.params : {}) as P;

      let actor = undefined as unknown as Actor;
      if (options.auth === "user") {
        actor = await requireActor();
        // Hashed, so support can follow one person's requests without personal data in logs.
        log = log.child({ user: hashUserId(actor.id) });
        if (options.roles && !hasRole(actor, ...options.roles)) throw new NotFoundError();
        await limit(actor);
      }

      const run = async (): Promise<Response> => {
        const result = await handler(request, {
          requestId,
          actor,
          body,
          query,
          params,
          log,
          internal,
        });
        return result instanceof Response ? result : Response.json(result ?? { ok: true });
      };

      if (options.idempotent) {
        const key = request.headers.get("idempotency-key");
        if (!key || !/^[A-Za-z0-9_-]{8,200}$/.test(key)) {
          throw new ValidationError(
            { "Idempotency-Key": ["is required"] },
            "Missing Idempotency-Key header.",
          );
        }
        response = await withIdempotency(key, path, actor?.id ?? null, run);
      } else {
        response = await run();
      }
    } catch (error) {
      response = toErrorResponse(error, requestId, log);
    }

    if (response.status >= 500) {
      // Error budget (ops.watch): count, never fail the response because of it.
      void countEvent(API_5XX_BUCKET, 300).catch(() => undefined);
    }
    response.headers.set("x-request-id", requestId);
    response.headers.set("cache-control", "no-store");
    log.info(
      { status: response.status, durationMs: Math.round(performance.now() - started) },
      "api",
    );
    return response;
  };
}

class AppForbiddenOrigin extends AppError {
  readonly status = 403;
  readonly code = "BAD_ORIGIN";
  constructor() {
    super("This request did not come from the LMS.");
  }
}

function hasInternalToken(request: Request, secret: string): boolean {
  const token = bearerToken(request.headers.get("authorization"));
  return token !== null && safeEqual(token, secret);
}

async function readJson(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) throw new ValidationError({}, "Request body is too large.");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new ValidationError({}, "Request body is too large.");
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ValidationError({}, "Request body must be valid JSON.");
  }
}

export function parseWith<T>(schema: Schema<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields: FieldErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path.length ? issue.path.join(".") : "_";
    (fields[key] ??= []).push(issue.message);
  }
  throw new ValidationError(fields);
}

/** Database errors that mean something to the caller (bad id, blocked prospect, duplicate). */
function fromDatabaseError(error: unknown): AppError | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  const message = String((error as { message?: unknown }).message ?? "");
  if (code === "22P02") return new NotFoundError();
  if (code === "23514" && message.startsWith("PROSPECT_BLOCKED")) {
    return new RuleViolationError(
      "PROSPECT_BLOCKED",
      "This person asked not to be contacted. Nothing was sent.",
    );
  }
  if (code === "23505") return new ConflictError("This already exists. Refresh and try again.");
  return null;
}

export function toErrorResponse(rawError: unknown, requestId: string, log: Logger): Response {
  const error = fromDatabaseError(rawError) ?? rawError;
  if (error instanceof AppError) {
    const envelope: ErrorEnvelope = {
      error: {
        code: error.code,
        message: error.publicMessage,
        requestId,
        ...(error instanceof ValidationError && Object.keys(error.fields).length
          ? { fields: error.fields }
          : {}),
      },
    };
    const headers = new Headers();
    if (error instanceof RateLimitedError)
      headers.set("retry-after", String(error.retryAfterSeconds));
    if (error.status >= 500) log.error({ err: error }, "app error");
    return Response.json(envelope, { status: error.status, headers });
  }
  log.error({ err: error }, "unhandled error");
  const envelope: ErrorEnvelope = {
    error: {
      code: "INTERNAL",
      message: "Something went wrong. Quote the reference if you report it.",
      requestId,
    },
  };
  return Response.json(envelope, { status: 500 });
}
