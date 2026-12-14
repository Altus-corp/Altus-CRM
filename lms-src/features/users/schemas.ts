import { z } from "zod";
import { ROLES } from "@lms/features/authorization/domain/permissions";
import { isDateKey } from "@lms/lib/shared/dates";
import { normaliseEmail, toE164 } from "@lms/lib/shared/phone";

/** Shared by the Admin forms (client) and the API (server). */

export const emailField = z
  .string()
  .trim()
  .max(320)
  .transform((v, ctx) => {
    const email = normaliseEmail(v);
    if (!email) {
      ctx.addIssue({ code: "custom", message: "Enter a valid email address." });
      return z.NEVER;
    }
    return email;
  });

export const mobileField = z
  .string()
  .trim()
  .max(20)
  .transform((v, ctx) => {
    const e164 = toE164(v);
    if (!e164) {
      ctx.addIssue({ code: "custom", message: "Enter a valid mobile number." });
      return z.NEVER;
    }
    return e164;
  });

export const optionalMobile = z
  .string()
  .trim()
  .max(20)
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const e164 = toE164(v);
    if (!e164) {
      ctx.addIssue({ code: "custom", message: "Enter a valid mobile number." });
      return z.NEVER;
    }
    return e164;
  });

export const dateKeyField = z.string().refine(isDateKey, "Use a valid date.");

const role = z.enum(ROLES);

export const createUserSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter the full name.").max(120),
    email: emailField,
    mobile: optionalMobile,
    roles: z.array(role).min(1, "Pick at least one role.").max(4),
    // Ambassador fields (F3.03: the Sales Executive is required)
    salesExecutiveId: z.uuid().optional(),
    joinedOn: dateKeyField.optional(),
    agreementSignedOn: dateKeyField.optional(),
    city: z.string().trim().max(80).optional(),
    region: z.string().trim().max(80).optional(),
    // Sales Executive field: which Manager's team
    teamId: z.uuid().optional(),
    sendInvite: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.roles.includes("ambassador")) {
      if (!v.salesExecutiveId)
        ctx.addIssue({
          code: "custom",
          path: ["salesExecutiveId"],
          message: "Pick the Sales Executive.",
        });
      if (!v.joinedOn)
        ctx.addIssue({ code: "custom", path: ["joinedOn"], message: "Enter the joining date." });
      if (!v.mobile)
        ctx.addIssue({
          code: "custom",
          path: ["mobile"],
          message: "Ambassadors need a mobile number.",
        });
    }
  });
export type CreateUserInput = z.input<typeof createUserSchema>;

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  mobile: optionalMobile,
  roles: z.array(role).min(1).max(4).optional(),
  salesExecutiveId: z.uuid().optional(),
  joinedOn: dateKeyField.optional(),
  agreementSignedOn: dateKeyField.nullable().optional(),
  city: z.string().trim().max(80).optional(),
  region: z.string().trim().max(80).optional(),
  teamId: z.uuid().nullable().optional(),
});

export const suspendSchema = z.object({
  reason: z.string().trim().min(3, "Give a short reason.").max(300),
});

export const teamSchema = z.object({
  name: z.string().trim().min(2).max(80),
  managerId: z.uuid(),
});

export const profileSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your name.").max(120),
  mobile: optionalMobile,
});

export const passwordSchema = z
  .object({
    password: z
      .string()
      .min(10, "Use at least 10 characters.")
      .max(72)
      .regex(/[A-Za-z]/, "Include a letter.")
      .regex(/\d/, "Include a number."),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    path: ["confirm"],
    message: "The passwords don't match.",
  });

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, "Enter your password.").max(200),
});

export const forgotSchema = z.object({ email: emailField });
