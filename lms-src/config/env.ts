import { z } from "zod";

/**
 * Server environment contract. The app refuses to start when this does not parse
 * (see src/instrumentation.ts). Error messages name the variable and the problem,
 * never the value, so secrets cannot end up in logs.
 */

const appEnv = z.enum(["local", "test", "staging", "production"]);

const secret = (minLength: number) =>
  z.string().min(minLength, `must be at least ${minLength} characters`);

const base64Key32 = z.string().refine((value) => {
  try {
    return Buffer.from(value, "base64").length === 32;
  } catch {
    return false;
  }
}, "must be 32 random bytes encoded as base64");

export const envSchema = z
  .object({
    APP_ENV: appEnv,
    APP_URL: z.url({ message: "must be an absolute URL such as http://localhost:3000" }),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, "must be a postgres:// connection string"),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: secret(20),
    // Server-only: Auth admin (invites, suspension) and private video storage.
    SUPABASE_SERVICE_ROLE_KEY: secret(20),
    TICK_SECRET: secret(32),
    LMS_ENCRYPTION_KEY: base64Key32,
    IP_HASH_SALT: secret(16),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    ADAPTERS: z.enum(["real", "fake"]).default("real"),
    // INT-01 email (optional): smtp://user:pass@host:port or smtps://…, plus the sender.
    SMTP_URL: z
      .string()
      .regex(/^smtps?:\/\//, "must start with smtp:// or smtps://")
      .optional(),
    EMAIL_FROM: z.string().min(3).optional(),
    // INT-03 Google Meet (optional): OAuth client of the LMS's own Google Cloud project.
    GOOGLE_CLIENT_ID: z.string().min(10).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(10).optional(),
    // INT-02 WhatsApp Business API (optional): Meta Cloud API credentials, set together.
    WHATSAPP_ACCESS_TOKEN: z.string().min(20).optional(),
    WHATSAPP_PHONE_NUMBER_ID: z
      .string()
      .regex(/^\d{6,20}$/, "must be the numeric phone number id")
      .optional(),
    WHATSAPP_APP_SECRET: z.string().min(16).optional(),
    WHATSAPP_VERIFY_TOKEN: z.string().min(16).optional(),
    WHATSAPP_TEMPLATE_LANGUAGE: z.string().min(2).max(10).default("en"),
  })
  .superRefine((env, ctx) => {
    if (env.ADAPTERS === "fake" && env.APP_ENV !== "test") {
      ctx.addIssue({
        code: "custom",
        path: ["ADAPTERS"],
        message: "fake adapters are only allowed when APP_ENV=test",
      });
    }
    if (env.SMTP_URL && !env.EMAIL_FROM) {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_FROM"],
        message: "is required when SMTP_URL is set",
      });
    }
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_CLIENT_SECRET"],
        message: "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together",
      });
    }
    const wa = [
      env.WHATSAPP_ACCESS_TOKEN,
      env.WHATSAPP_PHONE_NUMBER_ID,
      env.WHATSAPP_APP_SECRET,
      env.WHATSAPP_VERIFY_TOKEN,
    ];
    if (wa.some(Boolean) && !wa.every(Boolean)) {
      ctx.addIssue({
        code: "custom",
        path: ["WHATSAPP_ACCESS_TOKEN"],
        message:
          "WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN must be set together",
      });
    }
    if (env.APP_ENV === "production" && !env.APP_URL.startsWith("https://")) {
      ctx.addIssue({ code: "custom", path: ["APP_URL"], message: "must use https in production" });
    }
  });

export type Env = z.infer<typeof envSchema>;
export type AppEnv = z.infer<typeof appEnv>;

export class EnvError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvError";
  }
}

type Source = Record<string, string | undefined>;

/** Pure: parse a source object. Empty strings count as missing. */
export function parseEnv(source: Source): Env {
  const cleaned: Source = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== "") cleaned[key] = value.trim();
  }
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const name = issue.path.join(".") || "(root)";
      const missing = issue.code === "invalid_type" && cleaned[name] === undefined;
      return `${name}: ${missing ? "is required" : issue.message}`;
    });
    throw new EnvError(problems);
  }
  return result.data;
}

let cached: Env | undefined;

/** Validated server environment, parsed once per process. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Test helper: forget the cached environment. */
export function resetEnvCache(): void {
  cached = undefined;
}

/** Environments where developer-only tools (component gallery, seed scripts) are allowed. */
export function isDevTooling(env: Pick<Env, "APP_ENV">): boolean {
  return env.APP_ENV === "local" || env.APP_ENV === "test";
}
