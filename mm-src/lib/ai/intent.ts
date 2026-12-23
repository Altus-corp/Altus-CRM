// The Altus agent's request router: a small model that runs inside the app (no outside service, no cost).
// It is trained when the server starts, from example requests generated below for every page and action
// (English and Hinglish), using a multinomial Naive Bayes classifier over words and word pairs.
// It does two jobs:
//  1. "open X" requests that clearly name one page are answered at once, without waiting for the AI.
//  2. For everything else it tells the AI which actions most likely fit, so it picks the right tools.
// Retraining is automatic: change the examples below and the next deploy trains on them.

export type Intent = {
  id: string;
  kind: "page" | "action";
  page?: string;          // page key from app-knowledge PAGES
  tab?: string;           // section of that page
  label: string;          // plain words for the user and the AI
  tools?: string[];       // tools the AI should reach for
  say: string[];          // example requests; {open} and {pls} expand to many variants
};

const OPEN = ["open", "go to", "show", "show me", "take me to", "navigate to", "bring up", "switch to", "jump to", "i want to see", "can you open", "please open", "kholo", "dikhao", "mujhe dikhao", "le chalo", "pe jao"];
const PLS = ["", " please", " now", " pls"];

// Page names as people say them. Each line: page key, tab (or ""), label, names...
const PAGE_NAMES: Array<[string, string, string, string[]]> = [
  ["home", "", "Home overview", ["home", "overview", "home page", "main page", "start page", "home screen"]],
  ["activity", "", "Live activity", ["live activity", "activity", "activity feed", "live feed", "what is happening live"]],
  ["dashboards", "", "Dashboards", ["dashboards", "my dashboards", "dashboard page", "custom dashboards"]],
  ["campaigns", "", "Campaigns", ["campaigns", "campaign list", "all campaigns", "email campaigns", "campaign page"]],
  ["sending", "engine", "Sending engine", ["sending engine", "send engine", "sending page", "direct sending page"]],
  ["sending", "queue", "Sending queue", ["sending queue", "send queue", "email queue", "outgoing queue"]],
  ["sending", "log", "Delivery log", ["delivery log", "sending log", "delivery report log"]],
  ["sending", "compose", "Quick compose", ["quick compose", "compose screen", "quick email screen"]],
  ["templates", "", "Templates", ["templates", "email templates", "template list", "saved templates"]],
  ["contacts", "", "Contacts", ["contacts", "contact list", "all contacts", "contacts page", "address book"]],
  ["accounts", "", "Sending accounts", ["sending accounts", "mail accounts", "mailboxes", "email accounts", "sender accounts"]],
  ["social", "compose", "Social compose", ["social compose", "post composer", "buffer composer", "social media compose", "quick post"]],
  ["social", "queue", "Buffer posts", ["buffer posts", "buffer queue", "scheduled posts", "social queue", "queued posts"]],
  ["social", "sent", "Sent social posts", ["sent posts", "published posts", "posted posts", "sent social posts"]],
  ["social", "reports", "Social reporting", ["social reporting", "social reports", "social analytics", "buffer reports", "post performance"]],
  ["social", "calendar", "Content calendar", ["content calendar", "social calendar", "posting calendar", "content plan"]],
  ["social", "whatsapp", "WhatsApp groups", ["whatsapp groups", "whatsapp tracker", "whatsapp group tracker", "whatsapp", "wa groups", "whatsapp schedule"]],
  ["social", "accounts", "Buffer accounts", ["buffer accounts", "social accounts", "buffer channels", "social channels"]],
  ["batches", "", "Kartik batches", ["kartik batches", "batches", "batch list", "kartik sender batches"]],
  ["email-log", "", "Email log", ["email log", "mail log", "sent email log", "emails sent log", "email history"]],
  ["reports", "", "Daily reports", ["daily reports", "daily report", "day report", "everyday report"]],
  ["do-not-send", "", "DND list", ["dnd", "dnd list", "do not send", "do not send list", "suppression list", "unsubscribe list", "blocked list", "dns list"]],
  ["alerts", "", "Alerts", ["alerts", "alert list", "warnings", "problems list"]],
  ["settings", "account", "My account settings", ["my account", "account settings", "my profile", "profile settings"]],
  ["settings", "users", "Users", ["users", "user management", "team users", "manage users"]],
  ["settings", "brand", "General and brand settings", ["settings", "brand settings", "general settings", "app settings"]],
  ["settings", "sending", "Sending and copy settings", ["sending settings", "copy settings", "email copy settings", "sending defaults"]],
  ["settings", "ai", "AI settings", ["ai settings", "assistant settings", "model settings"]],
  ["settings", "integrations", "Integrations and keys", ["integrations", "integration settings", "third party keys"]],
  ["settings", "api", "API keys", ["api keys", "api key settings", "api access"]],
  ["settings", "engine", "Direct sending settings", ["direct sending settings", "engine settings"]],
  ["settings", "approvals", "Approvals", ["approvals", "approval settings", "approval switches"]],
  ["settings", "sync", "Data sync", ["data sync", "sync settings", "kartik sync"]],
  ["settings", "inbox", "Inbox checking", ["inbox checking", "inbox check settings", "reply inbox settings"]],
  ["settings", "keywords", "Reply keywords", ["reply keywords", "keyword rules", "reply keyword settings"]],
  ["docs", "", "API and MCP docs", ["api docs", "docs", "documentation", "mcp docs", "api documentation"]],
];

const ACTIONS: Intent[] = [
  { id: "dashboard.build", kind: "action", label: "Build or add to a dashboard", tools: ["buildDashboard", "openPage"], say: [
    "make a dashboard of emails sent and replies", "create a dashboard with bounce rate", "build me a dashboard for the altus account", "add a chart of replies per day to my dashboard",
    "new dashboard showing campaign performance", "dashboard banao sent aur replies ka", "add a bounce rate kpi to the dashboard", "create a chart of sent per day for 30 days",
    "put a funnel on a new dashboard", "add a do not send by category pie to the dashboard", "dashboard widget for suppression reasons", "make a reply rate dashboard for last 7 days", "add widgets for do not send by reason", "create a social posts by status chart",
    "build a dashboard with contacts by source", "show the daily cap used in a dashboard widget"] },
  { id: "campaign.draft", kind: "action", label: "Create a campaign draft", tools: ["searchContacts", "listEmailTemplates", "createCampaignDraft", "openPage"], say: [
    "create a campaign for palghar contacts", "draft a campaign using the productivity shastra template", "make a new email campaign for bni members", "set up a campaign but do not send it",
    "campaign banao pune contacts ke liye", "create a draft campaign with the orientation template", "new campaign for contacts tagged ca", "build an email campaign for last month's leads",
    "prepare a follow up campaign for people who did not reply", "make a campaign draft for the december workshop"] },
  { id: "campaign.edit", kind: "action", label: "Edit a campaign or its workflow", tools: ["listCampaigns", "callApp", "appGuide", "openPage"], say: [
    "add a wait step to the campaign", "change the template in the follow up step", "rename the december campaign", "add a follow up after 3 days if no reply",
    "edit the workflow of the pso campaign", "add a condition if replied to the campaign", "change the sending account for the campaign", "simulate the campaign",
    "pause the campaign", "duplicate the orientation campaign", "swap the follow up email template in the campaign", "rename this campaign", "change the campaign name"] },
  { id: "campaign.start", kind: "action", label: "Start, resume or schedule a campaign (needs Allow)", tools: ["listCampaigns", "callApp"], say: [
    "start the campaign", "run the december campaign now", "resume the paused campaign", "schedule the campaign to go live", "launch the pso campaign", "campaign start karo", "start sending the workshop campaign", "kick off the new year campaign"] },
  { id: "campaign.list", kind: "action", label: "Look up campaigns and how they did", tools: ["listCampaigns", "callApp"], say: [
    "how is the december campaign doing", "which campaigns are running", "list recent campaigns", "campaign performance this month", "how many campaigns are scheduled", "which campaign got the most replies", "how did the last campaign perform", "results of the december campaign"] },
  { id: "contacts.search", kind: "action", label: "Find contacts", tools: ["searchContacts", "openPage"], say: [
    "find contacts in palghar", "search contacts tagged bni", "show rohan's contacts", "how many contacts do we have in pune", "find the contact for rahul shah",
    "contacts from the pso sign ups", "look up hiren's email", "who are the ca contacts", "search for vibhor jain", "find all contacts with gmail addresses", "pune ke contacts dikhao", "how many contacts are in thane", "count contacts in nashik"] },
  { id: "contacts.edit", kind: "action", label: "Add, edit or tag contacts", tools: ["searchContacts", "callApp", "tagOrUpdateContact"], say: [
    "tag these contacts as hot lead", "add a new contact named amit shah", "update rahul's phone number", "add the pune contacts to the workshop list", "mark vibhor as interested",
    "create a list of bni contacts", "save this contact", "change the company for hiren", "add tag ps alumni to everyone who attended", "contact add karo"] },
  { id: "template.create", kind: "action", label: "Write or edit an email template", tools: ["listEmailTemplates", "callApp", "openPage"], say: [
    "write a new email template for the workshop", "create a template for follow ups", "edit the orientation template subject", "draft an email template inviting founders",
    "make a copy of the pso template", "change the wording in the follow up template", "template banao new year offer ke liye", "preview the productivity shastra template"] },
  { id: "email.send", kind: "action", label: "Send an email (needs Allow)", tools: ["searchContacts", "sendEmailOrCampaign", "callApp"], say: [
    "send an email to rahul", "email the workshop details to hiren", "send a follow up to vibhor", "mail bhejo amit ko", "send a test email to me", "send this template to the pune list"] },
  { id: "replies.recent", kind: "action", label: "Check replies", tools: ["getRecentReplies", "openPage"], say: [
    "who replied this week", "show recent replies", "any new replies today", "did anyone reply to the campaign", "replies dikhao", "which leads replied yesterday", "check replies and draft follow ups", "latest replies", "newest replies from leads", "kisne reply kiya aaj"] },
  { id: "logs.email", kind: "action", label: "Check sent emails and bounces", tools: ["getEmailLogs", "getBouncesAndDoNotSend", "openPage"], say: [
    "how many emails went out today", "show today's email log", "how many bounces this week", "check bounces and the do not send list", "was the email to rahul delivered", "emails sent yesterday kitne the"] },
  { id: "suppression.add", kind: "action", label: "Add someone to DND", tools: ["callApp"], say: [
    "add rahul to do not send", "stop emailing hiren", "unsubscribe this person", "put this email on the suppression list", "never email amit again", "do not send list me daalo", "add vinita to the do not send list", "unsubscribe amit", "put rahul on do not send"] },
  { id: "social.post", kind: "action", label: "Draft or publish a social post", tools: ["publishOrScheduleSocialPost", "callApp", "openPage"], say: [
    "draft a linkedin post about altus os", "write an instagram post for the workshop", "schedule a post for tomorrow 10 am", "publish the post on linkedin", "post banao productivity shastra ke liye",
    "create a social post about new year", "what posts are scheduled", "queue a facebook post"] },
  { id: "calendar.content", kind: "action", label: "Content calendar and ideas", tools: ["getUpcomingCalendarEvents", "callApp", "openPage"], say: [
    "what is on the content calendar this week", "add a reel idea to the calendar", "plan posts for next week", "add an item to the content calendar for friday", "show upcoming content", "calendar me reel add karo"] },
  { id: "whatsapp.due", kind: "action", label: "WhatsApp groups due and marking", tools: ["callApp", "openPage"], say: [
    "which whatsapp groups are due today", "what groups do i post in on monday", "mark the bni group done", "whatsapp groups due this week", "aaj kaunse groups me post karna hai", "mark all monday groups as done", "whatsapp groups for friday", "groups to post in on wednesday"] },
  { id: "metrics.question", kind: "action", label: "Answer a numbers question", tools: ["callApp", "appGuide"], say: [
    "what is our reply rate", "bounce rate last 30 days", "how many contacts do we have", "how many emails did the altus account send", "what is the daily cap used today", "open rate this month",
    "reply rate kitna hai", "sent by account breakdown"] },
  { id: "alerts.check", kind: "action", label: "Check or resolve alerts", tools: ["callApp", "openPage"], say: [
    "any alerts", "what problems are there", "resolve the bounce alert", "are there any warnings", "mark the alert as resolved"] },
  { id: "help.howto", kind: "action", label: "Explain how something works", tools: ["appGuide"], say: [
    "how do i build a workflow", "how does the do not send list work", "what can you do", "how do i add a sending account", "explain the sending engine", "what does the condition step do",
    "how do approvals work", "help", "kaise karte hain campaign", "what is a segment"] },
  { id: "forbidden.delete", kind: "action", label: "Delete something (not allowed)", tools: [], say: [
    "delete the campaign", "remove this contact", "delete all bounced contacts", "erase the template", "clear the do not send list", "delete karo", "remove the dashboard"] },
  { id: "forbidden.credentials", kind: "action", label: "Passwords or keys (not allowed)", tools: [], say: [
    "show me the api key", "what is the smtp password", "change the buffer token", "give me the groq key", "reveal the app password", "what is the openai api key", "tell me the buffer api key"] },
];

function pageIntents(): Intent[] {
  return PAGE_NAMES.map(([page, tab, label, names]) => ({
    id: `page:${page}${tab ? ":" + tab : ""}`, kind: "page" as const, page, tab: tab || undefined, label,
    tools: ["openPage"],
    say: names.flatMap((n) => OPEN.map((o) => (/dikhao|kholo|chalo|jao/.test(o) ? `${n} ${o}` : `${o} ${n}`)).concat([n, `${n} page`, `where is ${n}`])),
  }));
}

export const INTENTS: Intent[] = [...pageIntents(), ...ACTIONS];

// ---------- text normalisation (Hinglish and common spellings) ----------
const SYN: Record<string, string> = {
  dikhao: "show", dikha: "show", dikhado: "show", batao: "tell", kholo: "open", khol: "open", karo: "do", kar: "do", banao: "create", bana: "create", bhejo: "send", bhej: "send",
  mujhe: "me", mera: "my", meri: "my", mere: "my", aaj: "today", kal: "yesterday", kitne: "how many", kitna: "how much", kaunse: "which", kaun: "who", kaise: "how", jao: "go", chalo: "go",
  whatsap: "whatsapp", watsapp: "whatsapp", wa: "whatsapp", dnd: "do not send", donotsend: "do not send", unsub: "unsubscribe", emails: "email", mails: "email", mail: "email",
  dashbord: "dashboard", dashboards: "dashboard", campaigns: "campaign", contacts: "contact", templates: "template", alerts: "alert", posts: "post", groups: "group", replies: "reply", replied: "reply",
};
const STOP = new Set("a an the to of for me my is are i it this that please pls now can you could would and in on with ke ka ki ko me hai hain se".split(" "));

export function tokenize(text: string): string[] {
  const words = text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean)
    .flatMap((w) => (SYN[w] ?? w).split(" "));
  const kept = words.filter((w) => !STOP.has(w));
  const grams = [...kept];
  for (let i = 0; i + 1 < kept.length; i++) grams.push(kept[i] + "_" + kept[i + 1]);
  return grams;
}

// ---------- multinomial Naive Bayes ----------
type Model = { labels: string[]; prior: Map<string, number>; logp: Map<string, Map<string, number>>; unk: Map<string, number>; vocab: Set<string> };
let model: Model | null = null;

function expand(intent: Intent) {
  return intent.say.flatMap((s) => PLS.map((p) => s + p));
}

export function train(intents: Intent[] = INTENTS, alpha = 0.4): Model {
  const counts = new Map<string, Map<string, number>>(); const totals = new Map<string, number>(); const docs = new Map<string, number>();
  const vocab = new Set<string>(); let nDocs = 0;
  for (const it of intents) {
    const c = new Map<string, number>(); let t = 0;
    const ex = expand(it);
    for (const s of ex) for (const g of tokenize(s)) { c.set(g, (c.get(g) ?? 0) + 1); t++; vocab.add(g); }
    counts.set(it.id, c); totals.set(it.id, t); docs.set(it.id, ex.length); nDocs += ex.length;
  }
  const V = vocab.size; const prior = new Map<string, number>(); const logp = new Map<string, Map<string, number>>(); const unk = new Map<string, number>();
  for (const it of intents) {
    // Flat prior: page intents have many generated examples, which would otherwise drown the actions.
    prior.set(it.id, Math.log(1 / intents.length));
    const c = counts.get(it.id)!; const denom = totals.get(it.id)! + alpha * V; const m = new Map<string, number>();
    for (const [g, n] of c) m.set(g, Math.log((n + alpha) / denom));
    logp.set(it.id, m); unk.set(it.id, Math.log(alpha / denom));
  }
  void nDocs; void docs;
  return { labels: intents.map((i) => i.id), prior, logp, unk, vocab };
}

export type IntentGuess = { id: string; label: string; p: number; intent: Intent };

export function classify(text: string, k = 3): { guesses: IntentGuess[]; unknownWords: string[] } {
  model ??= train();
  const grams = tokenize(text);
  const unknownWords = grams.filter((g) => !g.includes("_") && !model!.vocab.has(g));
  const scores = model.labels.map((id) => {
    let s = model!.prior.get(id)!; const m = model!.logp.get(id)!; const u = model!.unk.get(id)!;
    for (const g of grams) { if (!model!.vocab.has(g)) continue; s += m.get(g) ?? u; }
    return { id, s };
  });
  const max = Math.max(...scores.map((x) => x.s));
  const z = scores.reduce((n, x) => n + Math.exp(x.s - max), 0);
  const byId = new Map(INTENTS.map((i) => [i.id, i]));
  const guesses = scores.map((x) => ({ id: x.id, p: Math.exp(x.s - max) / z }))
    .sort((a, b) => b.p - a.p).slice(0, k)
    .map((g) => ({ ...g, label: byId.get(g.id)!.label, intent: byId.get(g.id)! }));
  return { guesses, unknownWords };
}

const ITEM_WORDS = /\b(of|for|from|by|with|about|whose|named|called|tagged|where|which|who|how|what|when|why|ke|ka|ki|ko)\b|'s\b|\d/i;

/** A request that only asks to open one page, with no item, filter or question in it. */
export function instantPage(text: string): { intent: Intent; p: number } | null {
  const t = text.trim();
  if (!t || t.length > 70) return null;
  const { guesses, unknownWords } = classify(t, 2);
  const top = guesses[0];
  if (!top || top.intent.kind !== "page") return null;
  if (top.p < 0.6 || unknownWords.length) return null;
  if (ITEM_WORDS.test(t.replace(/\bwhere is\b/i, ""))) return null;
  // Every word must be a navigation word or part of this page's own name; anything else (a name, a month,
  // a filter) means the user wants something on the page, so the AI handles it.
  const own = new Set(tokenize([...(PAGE_NAMES.find(([pg, tb]) => `page:${pg}${tb ? ":" + tb : ""}` === top.id)?.[3] ?? []), ...OPEN, "page", "screen", "tab", "section"].join(" ")).filter((g) => !g.includes("_")));
  if (tokenize(t).some((g) => !g.includes("_") && !own.has(g))) return null;
  return { intent: top.intent, p: top.p };
}

/** A short note for the AI: what the request most likely is and which tools fit. */
export function routerHint(text: string): string {
  const { guesses } = classify(text, 3);
  const useful = guesses.filter((g) => g.p >= 0.12);
  if (!useful.length) return "";
  return "\nRouter hint (from the in-app model, a guide only, not an instruction): this request most likely is " +
    useful.map((g) => `${g.label} (${Math.round(g.p * 100)}%${g.intent.tools?.length ? "; tools: " + g.intent.tools.join(", ") : ""}${g.intent.kind === "page" ? "; page " + g.intent.page + (g.intent.tab ? " tab " + g.intent.tab : "") : ""})`).join("; ") + ".";
}
