"use server";
// Server actions of the public demo watch page (/demo/<token>). No login: the token is the key, and
// app/lib/lms/watch.ts finds the one link it belongs to before touching anything. Every action fails
// quietly with a friendly message — a prospect never sees a technical error.
import { headers } from "next/headers";
import type { FbAnswers } from "@/app/lib/lms/feedback-types";
import { optOut, recordOpen, recordProgress, requestRelink, submitFeedback } from "@/app/lib/lms/watch";
import type { FeedbackReply } from "@/app/lib/lms/watch-types";

const SORRY = "Something went wrong. Please try again.";

export async function demoOpen(token: string): Promise<void> {
  try { await recordOpen(String(token ?? ""), (await headers()).get("user-agent") ?? ""); } catch { /* an open that is not logged must never break the page */ }
}

export async function demoProgress(token: string, furthest: number, duration: number): Promise<void> {
  try { await recordProgress(String(token ?? ""), Number(furthest), Number(duration)); } catch { /* the next save catches up */ }
}

export async function demoFeedback(token: string, answers: FbAnswers, callRequested: boolean): Promise<FeedbackReply> {
  try { return await submitFeedback(String(token ?? ""), answers, callRequested === true); } catch { return { ok: false, message: SORRY }; }
}

export async function demoStop(token: string): Promise<{ ok: boolean; message?: string }> {
  try { return await optOut(String(token ?? "")); } catch { return { ok: false, message: SORRY }; }
}

export async function demoRelink(token: string): Promise<{ ok: boolean; message?: string }> {
  try { return await requestRelink(String(token ?? "")); } catch { return { ok: false, message: SORRY }; }
}
