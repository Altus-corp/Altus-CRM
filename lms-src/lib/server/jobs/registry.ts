import "server-only";
import type { Logger } from "pino";
import type { z } from "zod";

export type JobContext = {
  jobId: string;
  /** 1 on the first attempt. */
  attempt: number;
  now: Date;
  log: Logger;
};

export type JobDefinition<P> = {
  type: string;
  payload: z.ZodType<P>;
  run: (payload: P, ctx: JobContext) => Promise<void>;
};

/** Throw from a job to stop retrying (bad input, a rule that will never pass). */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

const registry = new Map<string, JobDefinition<unknown>>();

export function registerJob<P>(definition: JobDefinition<P>): void {
  registry.set(definition.type, definition as unknown as JobDefinition<unknown>);
}

export function getJobDefinition(type: string): JobDefinition<unknown> | undefined {
  return registry.get(type);
}

/** Tests only. */
export function unregisterJob(type: string): void {
  registry.delete(type);
}
