import { guarded } from "@mm/lib/guard";
import { NextResponse } from "next/server";
import type { AgentMessage } from "@mm/lib/ai/providerRouter";
import { database } from "@mm/lib/db";
import { ProviderRouterError, runWithProviderFallback } from "@mm/lib/ai/providerRouter";
import { buildAgentTools, executeConfirmedAction, type PendingConfirmation } from "@mm/lib/ai/tools";
import { buildAppApiTools, executeConfirmedApi } from "@mm/lib/ai/tools/app-api";
import { authorize, privileged, type Caller } from "@mm/lib/api/auth";
import { PAGE_MAP_PROMPT, pageUrl } from "@mm/lib/ai/app-knowledge";
import { instantPage, routerHint } from "@mm/lib/ai/intent";

export const maxDuration = 60;

// Online (Vercel) copy. Admins can add, edit and update through the assistant; others can only look things up.
const HOSTED = (process.env.MM_HOSTED ?? "1") === "1";
const READ_TOOLS = new Set([
  "getRecentReplies", "getEmailLogs", "getBouncesAndDoNotSend", "getUpcomingCalendarEvents", "getScheduledPosts",
  "getWhatsAppConversationHistory", "searchContacts", "listEmailTemplates", "listCampaigns", "listAppActions", "callApp", "openPage", "appGuide",
]);
// Online, contact changes must go through the API so they are queued for Kartik.
const HOSTED_SKIP = new Set(["tagOrUpdateContact"]);
const ACCESS_NOTE = `
Full access (no delete, no credentials):
- Use listAppActions to find an action and callApp to run it. You can read, add, edit and update contacts, tags, lists, segments, templates, campaigns (drafts and edits), workflows, do-not-send entries, alerts, dashboards, social posts, the content calendar, idea banks, type guides and WhatsApp groups.
- You have NO delete access. If asked to delete or remove something, say you can't delete and offer an edit instead (for example archive a campaign, or change a status).
- You never see or change passwords, API keys, tokens, sending-account credentials or approval switches. If asked, say those are changed in Settings by the user.
- Anything that sends email, publishes a post, starts or resumes a campaign, or switches sending on returns an Allow card. Tell the user it is waiting for their Allow. Never say it was sent until the card's result says so.
- Pass on any note a tool returns (for example "came from the Google Sheet" or "saved in the online copy only").`;
const NAV_NOTE = `
Getting around the app:
- You can open any page for the user with openPage. Pages: ${PAGE_MAP_PROMPT}.
- When the user asks to go somewhere, see something, or after you create or change something they will want to look at, open that page. Look up an id first when the page needs one.
- Use appGuide before a task you are unsure of (how a feature works, which action to use, which fields it takes). Do not guess endpoints or fields.
- For dashboards use buildDashboard: it checks every metric and widget type, lays the widgets out and opens the dashboard.`;
const HOSTED_NOTE = `
You are running in the ONLINE copy of Marketing Manager. Contact edits are passed back to Kartik. Other changes stay in the online copy only, so say so briefly when you make one.`;
const READONLY_NOTE = `
This user can only look things up through you online. If they ask for a change, say an admin needs to make it.`;

function istNowLabel() {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace("T", " ") + " IST";
}

type PageContext = { pathname?: string; search?: string; pageLabel?: string };

function buildSystemPrompt(pageContext: PageContext | undefined, canWrite: boolean, hint = "") {
  const ctxLine = pageContext?.pathname
    ? `\nCurrent user page: ${pageContext.pathname}${pageContext.search ? pageContext.search : ""}${pageContext.pageLabel ? ` (${pageContext.pageLabel})` : ""}.\nWhen the user's request relates to this page (e.g., Contacts, Campaigns, Templates, Social, WhatsApp, Sending, Email log, Do-not-send), inspect and act on this page's data first before looking elsewhere.`
    : "";
  return `You are the Marketing Manager Execution Agent for Altus OS (used by Rohan & Manan at Altus Corp).
Current time: ${istNowLabel()} (Asia/Kolkata).${ctxLine}

You manage 4 modules:
1. Email Marketing (contacts & tags, templates, draft campaigns, replies, email logs, bounces, do-not-send list, drafts, gated sends)
2. Social Media (Buffer drafts, Content Calendar, scheduled posts)
3. WhatsApp (PSO flyer groups schedule, rules, weekly history, gated messages)
4. Calendar & Follow-ups (Content Calendar events, tasks, rescheduling)

Strict rules:
- Always check existing contacts, templates, events, or do-not-send status before creating duplicates or drafting emails.
- When asked to create a campaign without sending (e.g. "do not send it, just create the campaign"), use searchContacts (filter by tag/city/query), listEmailTemplates (find the template), and createCampaignDraft — do NOT queue sendEmailOrCampaign. Include the returned campaign URL (e.g. /campaigns/<id>) so the user can open it directly.
- Tier A tools (reads, searchContacts, listEmailTemplates, listCampaigns, createCampaignDraft, drafts, calendar events, contact tags) execute immediately.
- Tier B tools (sendEmailOrCampaign, publishOrScheduleSocialPost, sendWhatsAppMessage) NEVER send immediately — they return a PENDING_CONFIRMATION card for the user to approve.
- Never fabricate send confirmations or metrics. If a tool returns an error or empty result, state it honestly.
- When drafting emails, never include a price, and include: "If this isn't relevant, just reply "no" and I won't reach out again."
- Summarize every action taken clearly and concisely in plain language.${NAV_NOTE}${canWrite ? ACCESS_NOTE : READONLY_NOTE}${HOSTED ? HOSTED_NOTE : ""}${hint}`;
}

async function handlePost(req: Request) {
  try {
    const db = database();
    await db.migrate();
    const body = (await req.json()) as {
      prompt?: string;
      messages?: { role: "user" | "assistant"; content: string }[];
      pageContext?: PageContext;
      confirmAction?: { action: PendingConfirmation["action"]; payload: Record<string, unknown> };
    };

    const caller: Caller | null = await authorize(db, req);
    if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
    const canWrite = !HOSTED || privileged(caller);
    const actor = caller.via === "admin" ? "agent:admin" : `agent:${caller.name}`;

    if (body.confirmAction) {
      if ((body.confirmAction.action as string) === "appApi") {
        const receipt = await executeConfirmedApi(db, caller, body.confirmAction.payload ?? {}, actor);
        return NextResponse.json({ ok: true, receipt });
      }
      if (!canWrite) {
        return NextResponse.json({ error: "Only an admin can approve actions online." }, { status: 403 });
      }
      const receipt = await executeConfirmedAction(db, body.confirmAction.action, body.confirmAction.payload ?? {}, actor);
      return NextResponse.json({ ok: true, receipt });
    }

    const rawMessages: AgentMessage[] = Array.isArray(body.messages) && body.messages.length
      ? body.messages.slice(-12).map((m) => ({ role: m.role, content: String(m.content ?? "").slice(0, 4000) }))
      : body.prompt
        ? [{ role: "user", content: String(body.prompt).trim().slice(0, 2000) }]
        : [];

    if (!rawMessages.length) {
      return NextResponse.json({ error: "Provide a prompt or messages array." }, { status: 400 });
    }

    // Instant route: a plain "open X" request is answered by the in-app model, with no AI call.
    const lastUser = [...rawMessages].reverse().find((m) => m.role === "user");
    const lastText = typeof lastUser?.content === "string" ? lastUser.content : "";
    let hint = "";
    try {
      const fast = lastText ? instantPage(lastText) : null;
      if (fast?.intent.page) {
        const r = pageUrl(fast.intent.page, { tab: fast.intent.tab });
        if ("url" in r) {
          return NextResponse.json({
            answer: `Opening ${fast.intent.label}.`,
            providerUsed: "router",
            modelUsed: "in-app router",
            fallbackTriggered: false,
            actions: [`openPage: ${r.title}`],
            pendingConfirmations: [],
            navigate: r.url,
          });
        }
      }
      hint = lastText ? routerHint(lastText) : "";
    } catch {
      hint = ""; // the router is only a shortcut; the AI handles the request without it
    }

    const collector = { actions: [] as string[], pending: [] as PendingConfirmation[], navigate: null as string | null };
    const allTools = { ...buildAgentTools(db, collector), ...buildAppApiTools(db, caller, collector) };
    const tools = Object.fromEntries(Object.entries(allTools).filter(([name]) =>
      canWrite ? !(HOSTED && HOSTED_SKIP.has(name)) : READ_TOOLS.has(name))) as typeof allTools;

    const { result, providerUsed, modelUsed, fallbackTriggered } = await runWithProviderFallback({
      db,
      system: buildSystemPrompt(body.pageContext, canWrite, hint),
      messages: rawMessages,
      tools,
      maxSteps: 12,
    });

    const stepText = (result.steps ?? []).map((s) => s.text?.trim()).filter(Boolean).join("\n\n");
    let answer = result.text?.trim() || stepText;
    if (!answer) {
      if (collector.pending.length) {
        answer = "Please review and allow or deny the pending action below.";
      } else if (collector.actions.length) {
        const lastResults = (result.steps ?? [])
          .flatMap((s) => (s as { toolResults?: Array<{ output?: unknown }> }).toolResults ?? [])
          .map((tr) => tr?.output)
          .filter(Boolean);
        const summary = collector.actions.join(" · ");
        answer = lastResults.length
          ? `${summary}\n\n${JSON.stringify(lastResults[lastResults.length - 1], null, 2).slice(0, 900)}`
          : summary;
      } else {
        answer = "I couldn't find enough information to answer that. Could you clarify or rephrase?";
      }
    }

    return NextResponse.json({
      answer,
      providerUsed,
      modelUsed,
      fallbackTriggered,
      actions: [...new Set(collector.actions)],
      pendingConfirmations: collector.pending,
      navigate: collector.navigate,
    });
  } catch (err) {
    if (err instanceof ProviderRouterError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : "Agent execution failed" }, { status: 500 });
  }
}

export const POST = guarded(handlePost);
