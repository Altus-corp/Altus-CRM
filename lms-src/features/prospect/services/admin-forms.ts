import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import { audit } from "@lms/lib/server/audit";
import { scopeOf, type Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem } from "@lms/lib/server/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@lms/lib/shared/errors";
import { QUESTION_TARGETS, QUESTION_TYPES, type FormQuestion } from "../domain/feedback";

/**
 * Z4 feedback form builder. Seen with "content_rules" view, changed with edit. Each save
 * bumps the version; answers already given keep the snapshot of the form they answered,
 * and question ids stay stable so pages already open can still submit.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function access(actor: Actor): "view" | "edit" {
  const s = scopeOf(actor, "content_rules");
  if (s === "edit") return "edit";
  if (s === "view") return "view";
  throw new ForbiddenError();
}

const OPTION_TYPES = new Set(["single", "multiple", "dropdown", "button"]);

export const questionSchema = z.object({
  id: z.uuid().optional(),
  type: z.enum(QUESTION_TYPES),
  prompt: z.string().trim().min(2, "Write the question.").max(300),
  options: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  mapsTo: z.enum(QUESTION_TARGETS),
  temperatureMap: z.record(z.string().max(100), z.enum(["hot", "warm", "cold"])).default({}),
  required: z.boolean().default(false),
});

export const formSchema = z.object({
  name: z.string().trim().min(2, "Name the form.").max(80),
  showOnEnd: z.boolean(),
  showAfterHalf: z.boolean(),
  showBeforeStart: z.boolean(),
  questions: z.array(questionSchema).min(1, "Add at least one question.").max(20),
});
export type FormInput = z.output<typeof formSchema>;

/** Rules a schema can't express: options where needed, maps that fit the type. */
export function checkForm(input: FormInput): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const add = (k: string, m: string) => (errors[k] ??= []).push(m);
  input.questions.forEach((q, i) => {
    const k = `questions.${i}`;
    if (OPTION_TYPES.has(q.type) && q.options.length === 0) add(k, "Add at least one choice.");
    if (new Set(q.options).size !== q.options.length) add(k, "Choices must be different.");
    if (q.mapsTo === "feedback_score" && q.type !== "rating")
      add(k, "A feedback score needs a 0–10 rating question.");
    if (q.mapsTo === "lead_needs" && q.type !== "multiple" && q.type !== "single")
      add(k, "Needs come from a choice question.");
    if (q.mapsTo === "priority_task" && q.type !== "button" && q.type !== "single")
      add(k, "A call request is a button or a yes/no choice.");
    for (const opt of Object.keys(q.temperatureMap)) {
      if (!q.options.includes(opt))
        add(k, `“${opt}” in the temperature map isn't one of the choices.`);
    }
  });
  if (!input.showOnEnd && !input.showAfterHalf && !input.showBeforeStart) {
    add("show", "Choose at least one moment to show the form.");
  }
  return errors;
}

export async function listForms(actor: Actor) {
  const mode = access(actor);
  const r = await withSystem((tx) =>
    sql<{
      id: string;
      name: string;
      version: number;
      updated_at: Date;
      questions: string;
      videos: string;
      responses: string;
    }>`
      select f.id, f.name, f.version, f.updated_at,
        (select count(*) from lms.feedback_questions q where q.form_id = f.id) as questions,
        (select count(*) from lms.demo_videos d where d.feedback_form_id = f.id) as videos,
        (select count(*) from lms.feedback_responses r where r.form_id = f.id) as responses
      from lms.feedback_forms f order by f.name`.execute(tx),
  );
  return {
    canEdit: mode === "edit",
    forms: r.rows.map((f) => ({
      id: f.id,
      name: f.name,
      version: f.version,
      updatedAt: new Date(f.updated_at).toISOString(),
      questions: Number(f.questions),
      videos: Number(f.videos),
      responses: Number(f.responses),
    })),
  };
}

export async function getForm(actor: Actor, id: string) {
  const mode = access(actor);
  if (!UUID.test(id)) throw new NotFoundError();
  return withSystem(async (tx) => {
    const f = await tx
      .selectFrom("feedback_forms")
      .select([
        "id",
        "name",
        "version",
        "show_on_end",
        "show_after_half",
        "show_before_start",
        "updated_at",
      ])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!f) throw new NotFoundError("Form not found.");
    const qs = await tx
      .selectFrom("feedback_questions")
      .select(["id", "type", "prompt", "options", "maps_to", "temperature_map", "required"])
      .where("form_id", "=", id)
      .orderBy("position")
      .execute();
    const videos = await tx
      .selectFrom("demo_videos")
      .select(["code", "title"])
      .where("feedback_form_id", "=", id)
      .orderBy("code")
      .execute();
    return {
      canEdit: mode === "edit",
      id: f.id,
      name: f.name,
      version: f.version,
      showOnEnd: f.show_on_end,
      showAfterHalf: f.show_after_half,
      showBeforeStart: f.show_before_start,
      updatedAt: new Date(f.updated_at).toISOString(),
      videos: videos.map((v) => `${v.code} ${v.title}`),
      questions: qs.map((q): FormQuestion => ({
        id: q.id,
        type: q.type,
        prompt: q.prompt,
        options: (q.options as string[]) ?? [],
        mapsTo: q.maps_to,
        temperatureMap: (q.temperature_map as FormQuestion["temperatureMap"]) ?? {},
        required: q.required,
      })),
    };
  });
}

export type FormDetail = Awaited<ReturnType<typeof getForm>>;

export async function saveForm(
  actor: Actor,
  id: string | null,
  input: FormInput,
  requestId: string,
) {
  if (access(actor) !== "edit") throw new ForbiddenError();
  if (id !== null && !UUID.test(id)) throw new NotFoundError();
  const errors = checkForm(input);
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return withSystem(async (tx) => {
    let formId = id;
    if (formId) {
      const r = await tx
        .updateTable("feedback_forms")
        .set((eb) => ({
          name: input.name,
          show_on_end: input.showOnEnd,
          show_after_half: input.showAfterHalf,
          show_before_start: input.showBeforeStart,
          version: eb("version", "+", 1),
        }))
        .where("id", "=", formId)
        .returning("id")
        .executeTakeFirst();
      if (!r) throw new NotFoundError("Form not found.");
    } else {
      const r = await tx
        .insertInto("feedback_forms")
        .values({
          name: input.name,
          show_on_end: input.showOnEnd,
          show_after_half: input.showAfterHalf,
          show_before_start: input.showBeforeStart,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      formId = r.id;
    }
    const existing = new Set(
      (
        await tx
          .selectFrom("feedback_questions")
          .select("id")
          .where("form_id", "=", formId)
          .execute()
      ).map((q) => q.id),
    );
    const kept = new Set<string>();
    for (const [i, q] of input.questions.entries()) {
      const values = {
        type: q.type,
        prompt: q.prompt,
        options: jsonb(OPTION_TYPES.has(q.type) ? q.options : []),
        maps_to: q.mapsTo,
        temperature_map: jsonb(q.temperatureMap),
        required: q.required,
        position: i + 1,
      };
      if (q.id && existing.has(q.id)) {
        kept.add(q.id);
        await tx.updateTable("feedback_questions").set(values).where("id", "=", q.id).execute();
      } else {
        await tx
          .insertInto("feedback_questions")
          .values({ ...values, form_id: formId })
          .execute();
      }
    }
    const removed = [...existing].filter((q) => !kept.has(q));
    if (removed.length)
      await tx.deleteFrom("feedback_questions").where("id", "in", removed).execute();
    await audit(tx, {
      actor,
      action: id ? "feedback_form.update" : "feedback_form.create",
      entityType: "feedback_form",
      entityId: formId,
      after: input,
      requestId,
    });
    return { id: formId };
  });
}
