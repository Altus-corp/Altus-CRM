/**
 * Typed application errors (05 §5.2). Services and domain functions throw these;
 * `withApi` maps them to the error envelope `{ error: { code, message, fields?, requestId } }`.
 */

export type FieldErrors = Record<string, string[]>;

export abstract class AppError extends Error {
  abstract readonly status: number;
  abstract readonly code: string;
  /** Message that is safe to show to the user. */
  readonly publicMessage: string;

  constructor(publicMessage: string, options?: { cause?: unknown }) {
    super(publicMessage, options);
    this.publicMessage = publicMessage;
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  readonly status = 400;
  readonly code = "VALIDATION";
  constructor(
    readonly fields: FieldErrors,
    message = "Some fields need attention.",
  ) {
    super(message);
  }
}

export class UnauthenticatedError extends AppError {
  readonly status = 401;
  readonly code = "UNAUTHENTICATED";
  constructor(message = "Please sign in.") {
    super(message);
  }
}

/** The account exists but an Admin suspended it (05 §9). */
export class SuspendedError extends AppError {
  readonly status = 403;
  readonly code = "SUSPENDED";
  constructor(message = "Your account is suspended. Contact your Admin.") {
    super(message);
  }
}

/**
 * Use NotFoundError, not ForbiddenError, when the existence of a record must not leak
 * (for example another team's lead): the caller gets 404 either way (04 §6).
 */
export class ForbiddenError extends AppError {
  readonly status = 403;
  readonly code = "FORBIDDEN";
  constructor(message = "You do not have access to this.") {
    super(message);
  }
}

export class NotFoundError extends AppError {
  readonly status = 404;
  readonly code = "NOT_FOUND";
  constructor(message = "Not found.") {
    super(message);
  }
}

export class ConflictError extends AppError {
  readonly status = 409;
  readonly code = "CONFLICT";
  constructor(message = "This changed while you were working. Reload and try again.") {
    super(message);
  }
}

/** A business rule refused the action, for example PROSPECT_BLOCKED or FAQ_LOCKED. */
export class RuleViolationError extends AppError {
  readonly status = 422;
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class RateLimitedError extends AppError {
  readonly status = 429;
  readonly code = "RATE_LIMITED";
  constructor(
    readonly retryAfterSeconds: number,
    message = "Too many requests. Please wait and try again.",
  ) {
    super(message);
  }
}

export type ErrorEnvelope = {
  error: { code: string; message: string; fields?: FieldErrors; requestId: string };
};
