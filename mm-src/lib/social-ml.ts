import { getConfig } from "@mm/lib/config";
import type { Database } from "@mm/lib/db";
import { getIntegration } from "@mm/lib/integrations";
import { classify, getKeywords } from "@mm/lib/reply-keywords";
import { ensureSocialCalendars } from "@mm/lib/social-calendars";

const IST = "Asia/Kolkata";

async function callConfiguredAiJson(db: Database, system: string, user: string): Promise<{ provider: string; data: Record<string, unknown> } | null> {
  const cfg = await getConfig(db);
  const all = {
    openai: [cfg.ai_openai_url, cfg.ai_openai_model],
    deepseek: [cfg.ai_deepseek_url, cfg.ai_deepseek_model],
    groq: [cfg.ai_groq_url, cfg.ai_groq_model],
  } as Record<string, [string, string]>;
  const order = cfg.ai_provider === "auto" ? ["openai", "deepseek", "groq"] : [cfg.ai_provider];
  for (const name of order) {
    const key = all[name] && (await getIntegration(db, name));
    if (!key) continue;
    const [url, model] = all[name];
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${key.trim()}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          model,
          temperature: 0.25,
          response_format: { type: "json_object" },
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
        }),
      });
      if (!r.ok) continue;
      const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
      const raw = j.choices?.[0]?.message?.content ?? "";
      const parsed = JSON.parse(raw.replace(/^```(json)?|```$/g, "").trim()) as Record<string, unknown>;
      return { provider: name, data: parsed };
    } catch {
      continue;
    }
  }
  return null;
}

export async function suggestContentIdeas(db: Database) {
  await ensureSocialCalendars(db);
  const banks = await db.query<{ bank: string; title: string | null; content: string | null; notes: string | null; status: string | null }>(
    "select bank, title, content, notes, status from content_idea_banks order by updated_at desc limit 60",
  );
  const posted = await db.query<{ post_date: string | null; content_type: string | null; topic: string | null; brief_context: string | null; status: string }>(
    "select post_date::text, content_type, topic, brief_context, status from content_calendar_items where not is_archive order by post_date desc nulls last limit 40",
  );
  const guides = await db.query<{ content_type: string; caption_tips: string | null; design_notes: string | null }>(
    "select content_type, caption_tips, design_notes from content_type_guides limit 20",
  );

  const ai = await callConfiguredAiJson(
    db,
    `You are a content planning assistant for Altus OS / Productivity Shastra. Suggest 4 concrete next content ideas based ONLY on the provided idea banks, hooks, content type guides, and what has already been posted (avoid repeating recent topics). Never invent metrics. Return JSON: {"suggestions":[{"title":string,"content_type":string,"brief_context":string,"hook":string,"reason":string}]}.`,
    JSON.stringify({ idea_banks: banks.slice(0, 30), recent_posts: posted.slice(0, 20), guides }),
  );

  if (ai && Array.isArray(ai.data.suggestions)) {
    return { provider: ai.provider, suggestions: ai.data.suggestions.slice(0, 6), note: "Suggestions only — confirm to add as an Idea." };
  }

  // Deterministic fallback from idea banks (never dummy data)
  const postedTopics = new Set(posted.map((p) => (p.topic ?? p.brief_context ?? "").toLowerCase().slice(0, 40)).filter(Boolean));
  const hooks = banks.filter((b) => b.bank === "hook_steps");
  const candidates = banks.filter((b) => b.bank !== "hook_steps" && b.title && !postedTopics.has(b.title.toLowerCase().slice(0, 40)));
  const suggestions = candidates.slice(0, 4).map((b, i) => ({
    title: b.title ?? "Untitled idea",
    content_type: b.bank === "reel_video" ? "Reel / Video" : "Carousel",
    brief_context: b.content ?? b.notes ?? "",
    hook: hooks[i]?.title ?? hooks[0]?.title ?? "",
    reason: `From ${b.bank.replace("_", " ")} bank; not yet in recent posts.`,
  }));
  return { provider: "rules", suggestions, note: suggestions.length ? "Suggestions from your idea banks — confirm to add as an Idea." : "Import the Content Calendar sheet or add items to your idea banks to generate suggestions." };
}

export async function suggestWhatsAppDue(db: Database) {
  await ensureSocialCalendars(db);
  const groups = await db.query<{
    id: string; serial_no: string | null; name: string; week1_day: string | null; week2_day: string | null;
    week3_day: string | null; week4_day: string | null; rules: string | null; is_removed: boolean; admin_only: boolean;
  }>("select id, serial_no, name, week1_day, week2_day, week3_day, week4_day, rules, is_removed, admin_only from whatsapp_groups order by serial_no, name");

  const weeks = await db.query<{ group_id: string; week_label: string; week_date: string | null; status: string }>(
    "select group_id, week_label, week_date::text, status from whatsapp_group_weeks order by week_date desc nulls last",
  );

  const nowIst = new Date(Date.now() + 330 * 60000);
  const dayOfMonth = nowIst.getUTCDate();
  const weekOfMonth = Math.min(4, Math.ceil(dayOfMonth / 7));
  const todayIso = nowIst.toISOString().slice(0, 10);

  const byGroup = new Map<string, typeof weeks>();
  for (const w of weeks) {
    const arr = byGroup.get(w.group_id) ?? [];
    arr.push(w);
    byGroup.set(w.group_id, arr);
  }

  const dueGroups: { id: string; name: string; expected_day: string; rules: string | null; latest_status: string }[] = [];
  const missedGroups: { id: string; name: string; missed_weeks: string[]; rules: string | null }[] = [];

  for (const g of groups) {
    const gw = byGroup.get(g.id) ?? [];
    const missed = gw.filter((w) => /\bmissed\b/i.test(w.status)).map((w) => w.week_label);
    if (missed.length) missedGroups.push({ id: g.id, name: g.name, missed_weeks: missed.slice(0, 6), rules: g.rules });
    if (g.is_removed || g.admin_only) continue;

    const pattern = [g.week1_day, g.week2_day, g.week3_day, g.week4_day][weekOfMonth - 1] || g.week1_day || "";
    const curWeek = gw.find((w) => w.week_date && w.week_date <= todayIso) ?? gw[0];
    const curStatus = curWeek?.status ?? "";
    const alreadyDone = /\b(done|na|removed)\b/i.test(curStatus);
    if (!alreadyDone && (pattern || g.rules)) {
      dueGroups.push({
        id: g.id,
        name: g.name,
        expected_day: pattern || (g.rules ?? "Check rules"),
        rules: g.rules,
        latest_status: curStatus || "Pending",
      });
    }
  }

  return {
    provider: "rules",
    current_week: `Week ${weekOfMonth} (${todayIso} IST)`,
    due_groups: dueGroups,
    missed_groups: missedGroups,
    note: "Suggestions only — nothing is posted to WhatsApp.",
  };
}

export async function classifyRepliesMl(db: Database, customText?: string) {
  if (customText && customText.trim()) {
    const ai = await callConfiguredAiJson(
      db,
      `Classify this email reply into one of: interested, not_interested, opt_out, question. Return JSON: {"classification":string,"confidence":string,"reason":string}.`,
      customText.trim().slice(0, 1500),
    );
    if (ai && ai.data.classification) {
      return { provider: ai.provider, items: [{ text: customText.trim(), ...ai.data }], note: "Suggestion only — review before taking action." };
    }
    const kw = await getKeywords(db);
    const hits = classify(customText, kw);
    const mapped = hits.some((h) => h.includes("opt_out") || h.includes("no")) ? "opt_out"
      : hits.some((h) => h.includes("not_interested")) ? "not_interested"
        : hits.some((h) => h.includes("question")) ? "question" : "interested";
    return { provider: "keywords", items: [{ text: customText.trim(), classification: mapped, confidence: hits.length ? "medium" : "low", reason: hits.join(", ") || "keyword fallback" }], note: "Suggestion only — review before taking action." };
  }

  const [hasInbox] = await db.query<{ t: string | null }>("select to_regclass('public.inbox_detections')::text t");
  let rows: { id: string; email: string; subject: string | null; snippet: string | null; received_at: string }[] = [];
  if (hasInbox?.t) {
    rows = await db.query(
      `select id::text, coalesce(from_email::text, target_email::text, '') email, subject, coalesce(snippet, remarks) snippet, received_at::text
       from inbox_detections where kind='reply' order by received_at desc limit 15`,
    );
  }
  if (!rows.length) {
    rows = await db.query(
      `select e.id::text, coalesce(c.email::text, '') email, e.meta->>'subject' subject, coalesce(e.meta->>'snippet', e.meta->>'reason', '') snippet, e.occurred_at::text received_at
       from events e left join contacts c on c.id=e.contact_id where e.type='reply' order by e.occurred_at desc limit 15`,
    );
  }
  if (!rows.length) return { provider: "none", items: [], note: "No replies found to classify." };

  const ai = await callConfiguredAiJson(
    db,
    `Classify each email reply into one of: interested, not_interested, opt_out, question. Return JSON: {"items":[{"id":string,"classification":string,"reason":string}]}.`,
    JSON.stringify(rows.map((r) => ({ id: r.id, email: r.email, subject: r.subject, snippet: r.snippet }))),
  );

  const kw = await getKeywords(db);
  const aiMap = new Map<string, { classification: string; reason: string }>();
  if (ai && Array.isArray(ai.data.items)) {
    for (const x of ai.data.items as { id?: string; classification?: string; reason?: string }[]) {
      if (x.id && x.classification) aiMap.set(String(x.id), { classification: x.classification, reason: x.reason ?? "" });
    }
  }

  const items = rows.map((r) => {
    const hit = aiMap.get(r.id);
    if (hit) return { ...r, classification: hit.classification, reason: hit.reason };
    const hits = classify(`${r.subject ?? ""} ${r.snippet ?? ""}`, kw);
    const cls = hits.some((h) => h.includes("opt_out") || h.includes("no")) ? "opt_out"
      : hits.some((h) => h.includes("not_interested")) ? "not_interested"
        : hits.some((h) => h.includes("question")) ? "question" : "interested";
    return { ...r, classification: cls, reason: hits.join(", ") || "keyword match" };
  });

  return { provider: ai ? ai.provider : "keywords", items, note: "Suggestions only — contacts are not suppressed or modified." };
}

export async function suggestBestSendTime(db: Database) {
  const byHour = await db.query<{ hr: number; opens: number }>(
    `select extract(hour from occurred_at at time zone '${IST}')::int hr, count(*)::int opens
     from events where type='open' and not coalesce(likely_bot, false)
     group by 1 order by 2 desc, 1 limit 24`,
  );
  const byDow = await db.query<{ dow: number; opens: number }>(
    `select extract(isodow from occurred_at at time zone '${IST}')::int dow, count(*)::int opens
     from events where type='open' and not coalesce(likely_bot, false)
     group by 1 order by 2 desc, 1`,
  );
  const totalOpens = byHour.reduce((a, b) => a + b.opens, 0);
  if (!totalOpens) {
    return { provider: "stats", total_human_opens: 0, best_window_ist: null, by_hour: [], by_day: [], note: "No human open events recorded yet to compute best send time." };
  }
  const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const topHour = byHour[0];
  const topDay = byDow[0];
  const fmtHr = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const bestWindow = `${DAYS[topDay.dow]} around ${fmtHr(topHour.hr)}–${fmtHr((topHour.hr + 1) % 24)} IST`;

  const ai = await callConfiguredAiJson(
    db,
    `Given human email open counts by IST hour and ISO weekday (1=Mon..7=Sun), summarize the best send window in 2 concise sentences. Return JSON: {"summary":string}.`,
    JSON.stringify({ total_human_opens: totalOpens, by_hour_ist: byHour.slice(0, 8), by_day: byDow.map((d) => ({ day: DAYS[d.dow], opens: d.opens })) }),
  );

  return {
    provider: ai ? ai.provider : "stats",
    total_human_opens: totalOpens,
    best_window_ist: bestWindow,
    summary: ai?.data?.summary ? String(ai.data.summary) : `Peak human opens occur on ${DAYS[topDay.dow]} (${topDay.opens} opens) and between ${fmtHr(topHour.hr)} and ${fmtHr((topHour.hr + 1) % 24)} IST (${topHour.opens} opens).`,
    by_hour: byHour.slice(0, 6),
    by_day: byDow.map((d) => ({ day: DAYS[d.dow], opens: d.opens })),
    note: "Suggestion only — send windows are not changed automatically.",
  };
}
