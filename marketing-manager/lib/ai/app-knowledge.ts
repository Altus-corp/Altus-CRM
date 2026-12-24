// What the Altus agent knows about Marketing Manager: every page it can open, and a searchable guide to how the
// app works. The guide is searched with a small BM25 ranker (no outside service), together with the live API route
// list, so the agent always works from the app as it is deployed.

export type PageDef = { key: string; path: string; title: string; about: string; needsId?: boolean; tabs?: string[]; tabParam?: string; query?: string[] };

export const PAGES: PageDef[] = [
  { key: "home", path: "/", title: "Home / Overview", about: "KPIs, funnel, live activity and data freshness." },
  { key: "activity", path: "/activity", title: "Live activity", about: "Every send, reply, bounce and API event as it happens." },
  { key: "dashboards", path: "/dashboards", title: "Dashboards", about: "Custom drag-and-drop dashboards built from live metrics.", query: ["id"] },
  { key: "campaigns", path: "/campaigns", title: "Campaigns", about: "All campaigns as a list, board or timeline, including Kartik batches." },
  { key: "campaign", path: "/campaigns/:id", title: "One campaign", about: "The workflow builder for one campaign, its simulation and report.", needsId: true, query: ["view"] },
  { key: "sending", path: "/sending", title: "Sending", about: "Direct sending engine, queue, delivery log and quick compose.", tabs: ["engine", "queue", "log", "compose"], tabParam: "tab" },
  { key: "templates", path: "/templates", title: "Templates", about: "Saved email templates." },
  { key: "template", path: "/templates/:id", title: "One template", about: "The template editor: blocks, HTML, merge fields, preview.", needsId: true },
  { key: "contacts", path: "/contacts", title: "Contacts", about: "Search and filter contacts, tags, lists, segments, imports.", query: ["q"] },
  { key: "contact", path: "/contacts/:id", title: "One contact", about: "A contact's details, tags and full timeline.", needsId: true },
  { key: "accounts", path: "/accounts", title: "Sending accounts", about: "Mailboxes and providers used for sending, caps, health." },
  { key: "social", path: "/social", title: "Social", about: "Buffer compose, posts, reporting, content calendar, WhatsApp groups, Buffer accounts.", tabs: ["compose", "queue", "sent", "reports", "calendar", "whatsapp", "accounts"], tabParam: "tab" },
  { key: "batches", path: "/batches", title: "Kartik batches", about: "Batches sent by the Kartik sender." },
  { key: "email-log", path: "/email-log", title: "Email log", about: "Every email sent, searchable." },
  { key: "reports", path: "/reports", title: "Daily reports", about: "Daily send reports.", query: ["day"] },
  { key: "do-not-send", path: "/do-not-send", title: "Do-not-send", about: "Suppression list with reasons and remarks." },
  { key: "alerts", path: "/alerts", title: "Alerts", about: "Problems the app has flagged." },
  { key: "alert", path: "/alerts/:id", title: "One alert", about: "Details of one alert.", needsId: true },
  { key: "settings", path: "/settings", title: "Settings", about: "Users, account, brand, sending and copy, AI, integrations, API keys, approvals, data sync, inbox checking, reply keywords.", tabs: ["users", "account", "brand", "sending", "ai", "integrations", "api", "engine", "approvals", "sync", "inbox", "keywords"], tabParam: "sec" },
  { key: "docs", path: "/docs", title: "API & MCP docs", about: "The REST API and MCP reference." },
];

const ID_RX = /^[A-Za-z0-9_-]{1,64}$/;

/** Builds a safe in-app address for a page. Returns an error string when the request doesn't fit the page. */
export function pageUrl(key: string, opts: { id?: string; tab?: string; query?: Record<string, string> } = {}): { url: string; title: string } | { error: string } {
  const p = PAGES.find((x) => x.key === key);
  if (!p) return { error: `Unknown page "${key}". Pages: ${PAGES.map((x) => x.key).join(", ")}` };
  let path = p.path;
  if (p.needsId) {
    if (!opts.id || !ID_RX.test(opts.id)) return { error: `The ${p.title} page needs the item's id. Look it up first (callApp GET), then open it.` };
    path = path.replace(":id", encodeURIComponent(opts.id));
  }
  const qs = new URLSearchParams();
  if (opts.tab) {
    if (!p.tabs?.includes(opts.tab)) return { error: `"${opts.tab}" isn't a section of ${p.title}. Sections: ${(p.tabs ?? []).join(", ") || "none"}` };
    qs.set(p.tabParam!, opts.tab);
  }
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (!p.query?.includes(k)) continue;
    const s = String(v).slice(0, 120);
    if (s) qs.set(k, s);
  }
  const q = qs.toString();
  return { url: path + (q ? "?" + q : ""), title: p.title };
}

export type GuideChunk = { title: string; text: string };

export const GUIDE: GuideChunk[] = [
  { title: "What Marketing Manager is", text: "Marketing Manager is Altus Corp's private workspace for email campaigns, contacts, templates, social posts (Buffer), the content calendar, WhatsApp groups, dashboards and tracking. It runs online at marketing.altuscorp.in and also on the office PC Kartik. The Kartik sender sends the live email campaigns; this app shows them and lets you design new ones." },
  { title: "Opening pages", text: "Use openPage to take the user to any screen: home, activity, dashboards, campaigns, a campaign by id, sending (tabs engine, queue, log, compose), templates, a template by id, contacts (q= search), a contact by id, accounts, social (tabs compose, queue, sent, reports, calendar, whatsapp, accounts), batches, email-log, reports (day=YYYY-MM-DD), do-not-send, alerts, an alert by id, settings (sections users, account, brand, sending, ai, integrations, api, engine, approvals, sync, inbox, keywords) and docs. Look up the id first when a page needs one. Opening a page never changes data." },
  { title: "Dashboards: building one", text: "Use buildDashboard to make a new dashboard or add widgets to an existing one. Each widget has a type, a title, a metric and optional filters: days (look-back window), account (sending account key such as altus, unleashed, ps, bss) and campaign (campaign id). The grid is 12 columns; widgets are placed automatically. Themes: forest, gold, ink. After building, the user is taken to the dashboard. Existing widgets are never removed." },
  { title: "Dashboards: widget types", text: "kpi shows one number (metrics of kind number). bar shows series or categories. line and area show series over days. pie shows categories. table and list show rows or categories. funnel shows the sent to opened to clicked to replied funnel. progress shows daily cap used per account." },
  { title: "Dashboards: metrics", text: "Number metrics: sent_total, bounces_total, replies_total, opens_total, clicks_total, bounce_rate, reply_rate, suppression_total, contacts_total. Series by day: sent_by_day, bounces_by_day, replies_by_day. Categories: sent_by_account, sent_by_step, suppression_by_category, contacts_by_source, campaigns_by_status, social_by_status. Funnel: funnel. Progress: cap_today. Rows: campaign_table, recent_replies, recent_bounces. GET metrics lists them all and GET metrics/<id>?days=30&account=altus runs one." },
  { title: "Campaigns and workflows", text: "A campaign has a workflow of nodes and edges. Node types: trigger (Audience: listId, segmentId, filter or source), send (Send email: accountId, templateId), wait (days, or mode until_day with days), condition (check replied, opened, clicked, bounced, reply_intent with intent, or reply_keywords with keywords; outputs yes and no), followup (Re: in the same thread: accountId, templateId), social (Buffer post: channelIds), stop. Edges link source to target; a condition edge uses sourceHandle yes or no. Save with PUT campaigns/<id>/workflow {nodes, edges}. You can add or edit steps but never remove a step or link. Simulate with POST campaigns/<id>/simulate (dry run, nothing is sent). Starting, resuming or scheduling a campaign needs the user's Allow." },
  { title: "Creating a campaign draft", text: "To create a campaign without sending: find the audience with searchContacts or contacts endpoints, find the template with listEmailTemplates, then createCampaignDraft. Give the user the campaign link and offer to open it with openPage campaign id." },
  { title: "Templates", text: "Templates hold subject, HTML or blocks, and merge fields such as first name. Create with POST templates, edit with PATCH templates/<id>, copy with POST templates/<id>/duplicate, preview with POST templates/<id>/render. Copy rules: never include a price, and include the line about replying no to stop further emails." },
  { title: "Contacts, tags, lists and segments", text: "Contacts can be searched and filtered, tagged, added to lists and grouped in saved segments. Add with POST contacts, edit with PATCH contacts/<id> (tags are added, never removed), bulk tag or add to a list with POST contacts/bulk. Lists: POST lists and POST lists/<id>/members. Segments: POST segments. Online, contact edits are passed back to Kartik; other changes stay in the online copy." },
  { title: "Do-not-send (suppression)", text: "The do-not-send list holds addresses that must never be emailed, with a reason and remarks. Add with POST suppression; edit category or remarks with PATCH suppression/<email>. Entries are never removed by the assistant. Always check do-not-send before drafting or sending to someone." },
  { title: "Sending and approvals", text: "Anything that sends email, publishes a post, starts or resumes a campaign, enrolls an audience, or switches the sending engine on shows the user an Allow card first. Nothing goes out until they press Allow. Sending accounts start paused. The Kartik sender's four accounts are managed on Kartik." },
  { title: "Social, content calendar and WhatsApp", text: "Social posts go through Buffer: draft with POST social/posts, edit with PATCH social/posts/<id>; publishing needs Allow. The content calendar (social/calendar), idea banks, type guides and WhatsApp groups (social/whatsapp-groups, weekly plan at social/whatsapp-groups/<id>/week) can be added to and edited. Items that came from the Google Sheet are replaced on the next sheet refresh, so the same change should be made in the Sheet." },
  { title: "Tracker and reports", text: "The tracker pages show Kartik batches, the email log, daily reports, do-not-send and alerts. Alerts can be resolved with POST alerts/<id>/resolve. Reports for one day open with openPage reports and query day." },
  { title: "What the assistant can't do", text: "No deleting of any kind. No passwords, API keys, tokens, sending-account credentials, raw settings or approval switches. No admin import tools. If asked, say so plainly and offer what you can do instead, such as an edit, an archive status or opening the Settings page for the user." },
  // ---------- Step-by-step routines (recipes). Each one is a plan the assistant follows in order. ----------
  { title: "Routine: build a dashboard", text: "Steps: 1 decide the widgets from the request (a number gets kpi, a trend over days gets line or area, a split gets pie or bar, a list gets table). 2 pick metrics from the metric list; add days, account or campaign filters when the user names them. 3 call buildDashboard once with all widgets (dashboardId to add to an existing one). 4 tell the user what was added; they are taken to the dashboard." },
  { title: "Routine: draft a new campaign", text: "Steps: 1 searchContacts or list segments to find the audience and say how many people it has. 2 listEmailTemplates to pick the template, or create one with POST templates if the user describes a new email. 3 check do-not-send for the audience. 4 createCampaignDraft with name, audience and template. 5 openPage campaign with the new id. Nothing is sent; starting it later needs Allow." },
  { title: "Routine: edit a campaign or its workflow", text: "Steps: 1 listCampaigns to find the id by name. 2 GET campaigns/<id>/workflow to read nodes and edges. 3 change the node fields asked for (template, wait days, condition) or add a new node and link it; never remove a node or edge. 4 PUT campaigns/<id>/workflow with the full nodes and edges. 5 POST campaigns/<id>/simulate for a dry run and report the result. Renaming uses PATCH campaigns/<id> with name." },
  { title: "Routine: start or resume a campaign", text: "Steps: 1 listCampaigns to find it. 2 GET campaigns/<id> and check its status, audience size and template. 3 POST campaigns/<id>/start (or campaigns/<id>/resume); this shows an Allow card and nothing goes out until the user presses Allow. 4 after Allow, report what was started." },
  { title: "Routine: campaign results", text: "Steps: 1 listCampaigns to find it. 2 GET campaigns/<id>/report, or run metrics with campaign=<id>: sent_total, opens_total, clicks_total, replies_total, bounce_rate, reply_rate, or funnel. 3 answer with the numbers and offer a dashboard with buildDashboard." },
  { title: "Routine: find or count contacts", text: "Steps: 1 searchContacts with the name, email, city, tag or source the user gave (q=). 2 give the count and the first few names. 3 if the user wants to see them, openPage contacts with query q." },
  { title: "Routine: edit a contact", text: "Steps: 1 searchContacts to find the contact and its id; if more than one matches, ask which. 2 PATCH contacts/<id> with the changed fields; tags are only added. 3 confirm the change." },
  { title: "Routine: add someone to do-not-send", text: "Steps: 1 find the email address (searchContacts if only a name was given; ask if more than one matches). 2 POST suppression with email, category (opt_out, not_interested, complaint, hard_bounce, soft_bounce_final or manual) and a remark, which is required. 3 confirm; entries are never removed." },
  { title: "Routine: create or change a template", text: "Steps: 1 listEmailTemplates to see what exists. 2 new: POST templates with name, subject and body; change: PATCH templates/<id>. 3 follow the copy rules (no price, include the reply no to stop line). 4 POST templates/<id>/render to preview, then offer openPage template id." },
  { title: "Routine: send one email", text: "Steps: 1 check do-not-send for the address. 2 pick the sending account. 3 find the contact id with searchContacts, then POST contacts/<id>/send with account_id, subject and html or template_id; this shows an Allow card and nothing is sent until the user presses Allow." },
  { title: "Routine: recent replies", text: "Steps: 1 run metric recent_replies (days=7 by default) or GET inbox/replies. 2 list who replied, when and the intent. 3 offer draft follow ups; sending them needs Allow." },
  { title: "Routine: social post", text: "Steps: 1 GET buffer/accounts to pick channels. 2 POST social/posts as a draft with text and channelIds. 3 publishing or scheduling shows an Allow card. 4 openPage social queue." },
  { title: "Routine: WhatsApp groups due", text: "Steps: 1 POST social/ml/whatsapp-due for the groups due this week and the missed ones, or GET social/whatsapp-groups for the full grid. 2 list the groups due and whether each is marked done. 3 marking done uses the WhatsApp tracker; openPage social whatsapp to see it." },
  { title: "Routine: check alerts", text: "Steps: 1 GET alerts. 2 list the open alerts, newest first. 3 resolve one with POST alerts/<id>/resolve only when the user asks." },
];

// ---------- BM25 search over the guide and the API route list ----------
const STOP = new Set("a an and are as at be by can do does for from how i in is it me my of on or the to what when where which with you your".split(" "));
const stem = (t: string) => (t.length > 4 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t);
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9_/ -]+/g, " ").split(/[\s/-]+/)
  .flatMap((t) => (t.includes("_") ? [t, ...t.split("_")] : [t]))
  .map(stem).filter((t) => t.length > 1 && !STOP.has(t));

type Doc = { title: string; text: string; toks: string[] };
let cache: { key: string; docs: Doc[]; df: Map<string, number>; avg: number } | null = null;

function index(extra: GuideChunk[]) {
  const key = String(extra.length);
  if (cache && cache.key === key) return cache;
  const docs = [...GUIDE, ...extra].map((d) => ({ ...d, toks: tokens(d.title + " " + d.text) }));
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d.toks)) df.set(t, (df.get(t) ?? 0) + 1);
  const avg = docs.reduce((n, d) => n + d.toks.length, 0) / Math.max(1, docs.length);
  cache = { key, docs, df, avg };
  return cache;
}

/** Ranks guide sections and API routes for a question. `extra` is the live route list. */
export function searchGuide(question: string, extra: GuideChunk[], limit = 6) {
  const { docs, df, avg } = index(extra);
  const q = [...new Set(tokens(question))];
  const N = docs.length, k1 = 1.4, b = 0.75;
  return docs
    .map((d) => {
      let score = 0;
      for (const t of q) {
        const f = d.toks.filter((x) => x === t).length; if (!f) continue;
        const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
        score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.toks.length / avg)));
      }
      return { title: d.title, text: d.text, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, limit)
    .map(({ title, text }) => ({ title, text }));
}

export const PAGE_MAP_PROMPT = PAGES.map((p) => `${p.key} (${p.title}${p.tabs ? "; sections: " + p.tabs.join(", ") : ""}${p.needsId ? "; needs id" : ""})`).join("; ");
