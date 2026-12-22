// Email Marketing for the mobile app: the same data and the same functions as the web module
// (app/lib/email/*, components/crm2/email), behind the mobile Bearer token. Every read and action still goes
// through requireEmailUser() / requireEmailAdmin() (roles) exactly as on the web. Building a workflow and editing
// a template stay on the web; everything else the app does runs here.
import type { NextRequest } from "next/server";
import { requireMobileUser, type MobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { setAccountStatus, testAccount } from "@/app/lib/email/accounts";
import { getCampaign } from "@/app/lib/email/campaigns";
import { loadDashboard } from "@/app/lib/email/dashboard";
import { runEngine } from "@/app/lib/email/engine";
import { EmailError, requireEmailAdmin, requireEmailUser } from "@/app/lib/email/guard";
import { checkInboxes } from "@/app/lib/email/inbox";
import { campaignAction, campaignProgress } from "@/app/lib/email/lifecycle";
import { htmlToText, templateHtml } from "@/app/lib/email/render";
import { setSendingMode, type SendingMode } from "@/app/lib/email/sending";
import { simulate } from "@/app/lib/email/simulate";
import { loadEmailState } from "@/app/lib/email/state";
import { addSuppression, listSuppression, removeSuppression } from "@/app/lib/email/suppression";
import { getTemplate } from "@/app/lib/email/templates";
import type { CampaignAction } from "@/app/lib/email/types";
import { text } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;
type Body = Record<string, unknown>;

async function signIn(request: NextRequest): Promise<MobileUser | Response> {
  const user = await requireMobileUser(request);
  return user ? markVerifiedMobileUser(user) : mobileError("Session is invalid or expired.", 401);
}

function failed(e: unknown, fallback: string) {
  if (e instanceof EmailError) return mobileError(e.message, e.status);
  console.error("[mobile email]", e);
  return mobileError(fallback, 500);
}

/** ?part=state | campaign&id= | dashboard&days= | suppression | template&id= */
export async function GET(request: NextRequest) {
  const mobile = await signIn(request);
  if (mobile instanceof Response) return mobile;
  const p = request.nextUrl.searchParams;
  try {
    const user = await requireEmailUser(mobile);
    switch (p.get("part")) {
      case "campaign": {
        const id = p.get("id") ?? "";
        const campaign = await getCampaign(user, id);
        const started = ["running", "paused", "completed", "archived"].includes(campaign.status);
        return mobileJson({ campaign, progress: started ? await campaignProgress(user, id) : null });
      }
      case "dashboard": return mobileJson({ dashboard: await loadDashboard(user, Number(p.get("days") ?? 30)) });
      case "suppression": return mobileJson({ entries: await listSuppression() });
      case "template": {
        const t = await getTemplate(user, p.get("id") ?? "");
        return mobileJson({ template: { id: t.id, name: t.name, subject: t.subject, isActive: t.isActive, ownerName: t.ownerName, canEdit: t.canEdit, text: htmlToText(templateHtml(t)) } });
      }
      default: return mobileJson({ state: await loadEmailState(user) });
    }
  } catch (e) {
    return failed(e, "Email Marketing could not be loaded.");
  }
}

/** { action, ... } — the same operations as the web's /api/email/* routes. */
export async function POST(request: NextRequest) {
  const mobile = await signIn(request);
  if (mobile instanceof Response) return mobile;
  const body = (await request.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return mobileError("Invalid request body.");
  const id = text(body.id);
  try {
    switch (text(body.action)) {
      case "campaign": {
        const user = await requireEmailUser(mobile);
        const r = await campaignAction(user, id, text(body.campaignAction) as CampaignAction, text(body.startsAt) || null);
        return mobileJson({ ...r });
      }
      case "simulate": {
        const user = await requireEmailUser(mobile);
        const c = await getCampaign(user, id);
        return mobileJson({ result: await simulate(user, { productId: c.productId, audience: c.audience, workflow: c.workflow, startsAt: c.startsAt }) });
      }
      case "set-mode": {
        const user = await requireEmailAdmin(mobile);
        const mode = await setSendingMode(user, text(body.mode) as SendingMode);
        return mobileJson({ mode, message: `Send switch: ${mode === "off" ? "Off" : mode === "test" ? "Test" : "Live"}.` });
      }
      case "run-engine": {
        await requireEmailAdmin(mobile);
        const r = await runEngine({ trigger: "manual" });
        return mobileJson({ message: r.skipped ?? `${r.mode === "test" ? "Test run" : "Engine run"}: ${r.sent} sent, ${r.held} held, ${r.failed} failed, ${r.stopped} stopped.` });
      }
      case "account-test": {
        await requireEmailAdmin(mobile);
        const r = await testAccount(id);
        return r.ok ? mobileJson({ message: r.message }) : mobileError(r.message);
      }
      case "account-status": {
        await requireEmailAdmin(mobile);
        const status = text(body.status);
        if (status !== "active" && status !== "paused") return mobileError("Unknown status.");
        await setAccountStatus(id, status);
        return mobileJson({ message: status === "active" ? "Mailbox activated." : "Mailbox paused." });
      }
      case "account-inbox": {
        await requireEmailAdmin(mobile);
        const [r] = await checkInboxes({ trigger: "manual", budgetMs: 45000, accountIds: [id] });
        if (!r) return mobileJson({ message: "Nothing to check yet: this mailbox needs a tested password, and something must have been sent first." });
        return r.ok ? mobileJson({ message: `Inbox checked: ${r.scanned} new message(s), ${r.counts.reply ?? 0} repl${(r.counts.reply ?? 0) === 1 ? "y" : "ies"}, ${r.counts.bounce ?? 0} bounce(s), ${r.counts.opt_out ?? 0} opt-out(s).` }) : mobileError(`Inbox check failed: ${r.error ?? r.status}`);
      }
      case "suppression-add": {
        const user = await requireEmailUser(mobile);
        await addSuppression(user, { email: text(body.email), category: text(body.category), remarks: text(body.remarks) });
        return mobileJson({ message: "Added to the do-not-email list." });
      }
      case "suppression-remove": {
        const user = await requireEmailUser(mobile);
        await removeSuppression(user, text(body.email));
        return mobileJson({ message: "Removed — this address can be emailed again." });
      }
      default: return mobileError("Unknown action.");
    }
  } catch (e) {
    return failed(e, "Something went wrong. Try again.");
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
