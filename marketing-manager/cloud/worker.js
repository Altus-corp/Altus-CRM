// Marketing Manager (hosted) on Cloudflare Workers + D1. Private app (own login) with public tracking routes.
const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));
const ALLOWED = ["productivityshastra.com", "altuscorp.in", "mananvasa.com", "unleashed.in", "businessscaleupshastra.com"];
const FALLBACK = "https://productivityshastra.com/register";
const BOT_UA = /bot|crawl|spider|preview|scanner|safelinks|proofpoint|mimecast|barracuda|headless|curl|python|wget/i;
const TABLES = {
  contacts: ["id", "email", "full_name", "company", "job_title", "city", "industry", "source", "lifecycle_stage", "lead_score", "created_at"],
  sender_accounts: ["id", "key", "name", "email", "status", "daily_cap"],
  campaigns: ["id", "name", "offer", "status", "source", "created_at"],
  messages: ["id", "external_key", "contact_id", "sender_account_id", "campaign_id", "batch_key", "step_no", "subject", "status", "recipient_email", "sent_at"],
  events: ["id", "external_key", "type", "message_id", "contact_id", "sender_account_id", "occurred_at", "likely_bot", "source", "url", "token", "note"],
  suppression: ["email", "reason", "category", "added_at"],
  tokens: ["token", "email", "offer"],
  settings: ["key", "value"],
};
const UPSERT_KEY = { contacts: "email", sender_accounts: "id", campaigns: "id", messages: "external_key", events: "external_key", suppression: "email", tokens: "token", settings: "key" };

const enc = new TextEncoder();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ist = (iso) => { if (!iso) return ""; const d = new Date(iso); if (isNaN(d)) return esc(iso); return new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 16).replace("T", " ") + " IST"; };
const n = (x) => Number(x ?? 0).toLocaleString("en-IN");
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))))).replace(/[+/=]/g, "");
}
function safeEq(a, b) { a = String(a); b = String(b); if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
async function session(req, env) {
  const m = /(?:^|;\s*)mm_s=([^;]+)/.exec(req.headers.get("cookie") || ""); if (!m) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split("."); if (!exp || Number(exp) < Date.now()) return false;
  return safeEq(sig, await hmac(env.SESSION_SECRET, "mm:" + exp));
}
const bearer = (req, env) => { const h = req.headers.get("authorization") || ""; return !!env.INGEST_TOKEN && h.startsWith("Bearer ") && safeEq(h.slice(7), env.INGEST_TOKEN); };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });

// ---------- tracking (public) ----------
async function track(env, type, token, url, req) {
  token = String(token || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  if (!token) return;
  const now = new Date().toISOString();
  const ua = (req.headers.get("user-agent") || "").slice(0, 300);
  const t = await env.DB.prepare("select t.email, c.id contact_id from tokens t left join contacts c on c.email = t.email where t.token = ?").bind(token).first();
  let msg = null, last = null;
  if (t?.contact_id) msg = await env.DB.prepare("select id, sender_account_id, sent_at from messages where contact_id = ? and status = 'sent' order by sent_at desc limit 1").bind(t.contact_id).first();
  last = await env.DB.prepare("select occurred_at from events where token = ? and type = ? order by id desc limit 1").bind(token, type).first();
  const notes = [];
  if (!t) notes.push("unknown id");
  if (BOT_UA.test(ua)) notes.push("bot user agent");
  if (type === "open" && msg?.sent_at && (Date.now() - Date.parse(msg.sent_at)) / 1000 < 60) notes.push("open <60s after send");
  if (type === "open" && last && (Date.now() - Date.parse(last.occurred_at)) / 1000 < 2) notes.push("duplicate fetch");
  const bot = notes.some((x) => /bot user agent|after send|duplicate/.test(x)) ? 1 : 0;
  await env.DB.prepare("insert into events (external_key, type, message_id, contact_id, sender_account_id, occurred_at, likely_bot, source, url, token, note) values (?,?,?,?,?,?,?,?,?,?,?)")
    .bind(`cf:${crypto.randomUUID()}`, type, msg?.id ?? null, t?.contact_id ?? null, msg?.sender_account_id ?? null, now, bot, "mm_cloud", url || null, token, notes.join("; ") || null).run();
}
function safeUrl(raw) {
  try { const u = new URL(raw); const h = u.hostname.toLowerCase(); if (!/^https?:$/.test(u.protocol)) return null;
    return ALLOWED.some((a) => h === a || h.endsWith("." + a)) ? u.toString() : null; } catch { return null; }
}

// ---------- ingest (bearer) ----------
async function ingest(env, table, rows) {
  const cols = TABLES[table]; if (!cols) return json({ error: "unknown table" }, 404);
  if (!Array.isArray(rows) || rows.length > 1000) return json({ error: "rows must be an array of at most 1000" }, 400);
  const key = UPSERT_KEY[table]; const upd = cols.filter((c) => c !== key && c !== "id");
  const sql = `insert into ${table} (${cols.join(",")}) values (${cols.map(() => "?").join(",")}) on conflict(${key}) do ${upd.length ? "update set " + upd.map((c) => `${c}=excluded.${c}`).join(",") : "nothing"}`;
  const stmt = env.DB.prepare(sql);
  const res = await env.DB.batch(rows.map((r) => stmt.bind(...cols.map((c) => (r[c] === undefined ? null : typeof r[c] === "boolean" ? (r[c] ? 1 : 0) : r[c])))));
  return json({ ok: true, table, rows: rows.length, written: res.reduce((a, x) => a + (x.meta?.rows_written ?? 0), 0) });
}


// ---------- Kartik feed (bearer): sends, replies, do-not-send, resolved by email / account key ----------
async function feed(env, body) {
  const S = [];
  const contact = env.DB.prepare("insert into contacts (id, email, source, created_at) values (?, lower(?), 'kartik', ?) on conflict(email) do nothing");
  const msg = env.DB.prepare(`insert into messages (external_key, contact_id, sender_account_id, campaign_id, batch_key, step_no, subject, status, recipient_email, sent_at)
    values (?1, (select id from contacts where email = lower(?2)), (select id from sender_accounts where key = ?3), (select campaign_id from messages where batch_key = ?4 and campaign_id is not null limit 1), ?4, ?5, ?6, ?7, lower(?2), ?8)
    on conflict(external_key) do update set status = excluded.status, sent_at = excluded.sent_at`);
  const ev = env.DB.prepare(`insert into events (external_key, type, message_id, contact_id, sender_account_id, occurred_at, source)
    values (?1, ?2, (select id from messages where recipient_email = lower(?3) and status = 'sent' order by sent_at desc limit 1), (select id from contacts where email = lower(?3)),
      (select sender_account_id from messages where recipient_email = lower(?3) and status = 'sent' order by sent_at desc limit 1), ?4, ?5) on conflict(external_key) do nothing`);
  const sup = env.DB.prepare("insert into suppression (email, reason, category, added_at) values (lower(?), ?, ?, ?) on conflict(email) do nothing");
  const now = new Date().toISOString();
  const emails = new Set([...(body.messages || []), ...(body.replies || [])].map((r) => String(r.email || "").toLowerCase()).filter((e) => e.includes("@")));
  for (const e of emails) S.push(contact.bind(crypto.randomUUID(), e, now));
  for (const m of body.messages || []) S.push(msg.bind(String(m.key), String(m.email), m.account ?? null, m.batch ?? null, m.step ?? null, m.subject ?? null, m.status ?? "sent", m.sent ?? null));
  for (const r of body.replies || []) S.push(ev.bind(`reply:${String(r.email).toLowerCase()}:${r.at}`, "reply", String(r.email), r.at, "kartik_push"));
  for (const s of body.suppression || []) S.push(sup.bind(String(s.email), s.reason ?? null, s.category ?? null, s.at ?? now));
  if (S.length > 2000) return json({ error: "too many rows in one push (max 2000)" }, 400);
  const res = S.length ? await env.DB.batch(S) : [];
  return json({ ok: true, statements: S.length, written: res.reduce((a, x) => a + (x.meta?.rows_written ?? 0), 0) });
}

// ---------- pages ----------
const CSS = `:root{--g:#1F6B45;--g2:#E6F0EA;--gold:#C9A227;--cream:#FAF6EC;--ink:#141414;--line:#E7E1D2}*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Inter,sans-serif;background:var(--cream);color:var(--ink)}
header{display:flex;gap:18px;align-items:center;padding:14px 26px;background:var(--ink);color:#fff}header b{color:var(--gold)}header a{color:#fff;text-decoration:none;padding:6px 14px;border-radius:99px}header a.on{background:var(--gold);color:var(--ink)}header .sp{flex:1}
main{max-width:1180px;margin:0 auto;padding:24px}h1{margin:.2em 0 .6em}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px}.card{background:#fff;border:1px solid var(--line);border-radius:18px;padding:16px 18px}.card .k{font-size:13px;color:#6b6457}.card .v{font-size:30px;font-weight:700}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:16px;overflow:hidden;border:1px solid var(--line)}th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);font-size:14px}th{background:var(--g2);color:var(--g)}.pill{display:inline-block;padding:1px 9px;border-radius:99px;background:var(--g2);color:var(--g);font-size:12px}.gold{background:#F6ECC8;color:#7a5d00}
.bar{height:10px;border-radius:99px;background:var(--g2);overflow:hidden}.bar i{display:block;height:100%;background:repeating-linear-gradient(45deg,var(--g),var(--g) 6px,#2d8a5c 6px,#2d8a5c 12px)}section{margin-top:26px}input{padding:9px 12px;border-radius:99px;border:1px solid var(--line);min-width:280px}button{padding:9px 16px;border-radius:99px;border:0;background:var(--ink);color:#fff;cursor:pointer}.muted{color:#6b6457;font-size:13px}`;
function page(title, active, body) {
  const nav = [["/", "Overview"], ["/campaigns", "Campaigns"], ["/contacts", "Contacts"], ["/activity", "Opens & clicks"]].map(([h, l]) => `<a href="${h}" class="${active === h ? "on" : ""}">${l}</a>`).join("");
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Marketing Manager</title><style>${CSS}</style></head><body><header><b>Marketing Manager</b>${nav}<span class="sp"></span><a href="/logout">Log out</a></header><main>${body}</main></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
function loginPage(err) {
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Log in · Marketing Manager</title><style>${CSS}</style></head><body><main style="max-width:420px;margin-top:12vh"><div class="card"><h1>Marketing Manager</h1><p class="muted">Private. Log in with the admin password.</p>${err ? `<p style="color:#b42318">${esc(err)}</p>` : ""}<form method="post" action="/login"><p><input type="password" name="password" placeholder="Password" autofocus required></p><button>Log in</button></form></div></main></body></html>`, { status: err ? 401 : 200, headers: { "content-type": "text/html; charset=utf-8" } });
}
async function overview(env) {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const [f, acc, latest, recent] = await env.DB.batch([
    env.DB.prepare(`select (select count(distinct contact_id) from messages where status='sent' and sent_at>=?1) sent,
      (select count(distinct contact_id) from events where type='bounce' and occurred_at>=?1) bounced,
      (select count(distinct contact_id) from events where type='open' and likely_bot=0 and occurred_at>=?1) opened,
      (select count(distinct contact_id) from events where type='click' and occurred_at>=?1) clicked,
      (select count(distinct contact_id) from events where type='reply' and occurred_at>=?1) replied,
      (select count(*) from messages where status='sent' and sent_at>=?1) emails`).bind(since),
    env.DB.prepare(`select a.name, count(m.id) n from messages m join sender_accounts a on a.id=m.sender_account_id where m.status='sent' and m.sent_at>=? group by a.name order by n desc`).bind(since),
    env.DB.prepare(`select type, max(occurred_at) at, count(*) n from events group by type order by type`),
    env.DB.prepare(`select e.type, e.occurred_at, e.source, c.email, c.full_name, c.company from events e left join contacts c on c.id=e.contact_id where e.type in ('open','click','reply') and e.likely_bot=0 order by e.occurred_at desc limit 15`),
  ]);
  const x = f.results[0]; const max = Math.max(1, ...acc.results.map((r) => r.n));
  const delivered = x.sent - x.bounced;
  return page("Overview", "/", `<h1>Overview</h1><p class="muted">Last 30 days · unique contacts · hosted on Cloudflare (D1)</p>
  <div class="cards">${[["Sent", x.sent], ["Delivered", delivered], ["Opened", x.opened], ["Clicked", x.clicked], ["Replied", x.replied], ["Emails sent", x.emails]].map(([k, v]) => `<div class="card"><div class="k">${k}</div><div class="v">${n(v)}</div></div>`).join("")}</div>
  <section><h2>Emails sent by account</h2><div class="card">${acc.results.map((r) => `<p><b>${esc(r.name)}</b> <span style="float:right">${n(r.n)}</span></p><div class="bar"><i style="width:${(100 * r.n) / max}%"></i></div>`).join("") || "No sends in the last 30 days."}</div></section>
  <section><h2>Latest activity</h2><table><tr><th>When</th><th>Event</th><th>Contact</th><th>Company</th></tr>${recent.results.map((r) => `<tr><td>${ist(r.occurred_at)}</td><td><span class="pill ${r.type === "reply" ? "gold" : ""}">${r.type}</span></td><td>${esc(r.full_name || "")} <span class="muted">${esc(r.email || "")}</span></td><td>${esc(r.company || "")}</td></tr>`).join("")}</table></section>
  <section><h2>Data freshness</h2><table><tr><th>Event type</th><th>Count</th><th>Newest</th></tr>${latest.results.map((r) => `<tr><td>${r.type}</td><td>${n(r.n)}</td><td>${ist(r.at)}</td></tr>`).join("")}</table></section>`);
}
async function campaigns(env) {
  const r = await env.DB.prepare(`select c.name, c.status, c.offer, count(m.id) sent, max(m.sent_at) last from campaigns c left join messages m on m.campaign_id=c.id and m.status='sent' group by c.id order by last desc nulls last, c.name`).all();
  return page("Campaigns", "/campaigns", `<h1>Campaigns</h1><table><tr><th>Campaign</th><th>Status</th><th>Offer</th><th>Emails sent</th><th>Last send</th></tr>${r.results.map((c) => `<tr><td>${esc(c.name)}</td><td><span class="pill">${esc(c.status)}</span></td><td>${esc(c.offer || "")}</td><td>${n(c.sent)}</td><td>${ist(c.last)}</td></tr>`).join("")}</table>`);
}
async function contacts(env, q) {
  q = (q || "").trim().slice(0, 80);
  const r = q ? await env.DB.prepare(`select email, full_name, company, job_title, source from contacts where email like ?1 or full_name like ?1 or company like ?1 order by full_name limit 50`).bind(`%${q}%`).all()
    : await env.DB.prepare(`select email, full_name, company, job_title, source from contacts order by created_at desc limit 50`).all();
  const total = await env.DB.prepare("select count(*) n from contacts").first();
  return page("Contacts", "/contacts", `<h1>Contacts</h1><form><input name="q" value="${esc(q)}" placeholder="Search name, email or company"> <button>Search</button></form><p class="muted">${n(total.n)} contacts · showing ${r.results.length}</p><table><tr><th>Name</th><th>Email</th><th>Company</th><th>Title</th><th>Source</th></tr>${r.results.map((c) => `<tr><td>${esc(c.full_name || "")}</td><td>${esc(c.email)}</td><td>${esc(c.company || "")}</td><td>${esc(c.job_title || "")}</td><td>${esc(c.source || "")}</td></tr>`).join("")}</table>`);
}
async function activity(env) {
  const r = await env.DB.prepare(`select e.type, e.occurred_at, e.likely_bot, e.source, e.url, e.note, c.email, c.full_name from events e left join contacts c on c.id=e.contact_id where e.type in ('open','click') order by e.occurred_at desc limit 100`).all();
  return page("Opens & clicks", "/activity", `<h1>Opens &amp; clicks</h1><p class="muted">Newest 100. Rows marked bot are left out of the Overview numbers.</p><table><tr><th>When</th><th>Event</th><th>Contact</th><th>Source</th><th>Note</th></tr>${r.results.map((e) => `<tr><td>${ist(e.occurred_at)}</td><td><span class="pill">${e.type}</span>${e.likely_bot ? ' <span class="pill gold">bot</span>' : ""}</td><td>${esc(e.full_name || "")} <span class="muted">${esc(e.email || "")}</span></td><td>${esc(e.source || "")}</td><td class="muted">${esc(e.note || "")}</td></tr>`).join("")}</table>`);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url); const p = url.pathname;
    // public: tracking + health
    let m;
    if ((m = /^\/t\/o\/([A-Za-z0-9_-]{1,40})(?:\.gif)?$/.exec(p))) {
      ctx.waitUntil(track(env, "open", m[1], null, req).catch(() => {}));
      return new Response(GIF, { headers: { "content-type": "image/gif", "cache-control": "no-store, max-age=0" } });
    }
    if ((m = /^\/t\/c\/([A-Za-z0-9_-]{1,40})$/.exec(p))) {
      const dest = safeUrl(url.searchParams.get("u") || "");
      ctx.waitUntil(track(env, "click", m[1], dest || "BLOCKED", req).catch(() => {}));
      // beacon=1: logged from a landing page script or the Apps Script forward; no redirect
      if (url.searchParams.get("beacon") === "1") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "cache-control": "no-store" } });
      return Response.redirect(dest || FALLBACK, 302);
    }
    if (p === "/api/health") return json({ ok: true, time: new Date().toISOString() });
    // machine API (bearer token)
    if (p.startsWith("/api/")) {
      if (!bearer(req, env)) return json({ error: "unauthorised" }, 401);
      if ((m = /^\/api\/ingest\/([a-z_]+)$/.exec(p)) && req.method === "POST") return ingest(env, m[1], (await req.json()).rows);
      if (p === "/api/feed" && req.method === "POST") return feed(env, await req.json());
      if (p === "/api/counts") { const out = {}; for (const t of Object.keys(TABLES)) out[t] = (await env.DB.prepare(`select count(*) n from ${t}`).first()).n; return json(out); }
      if (p === "/api/events") { const after = Number(url.searchParams.get("after_id") || 0); const r = await env.DB.prepare("select * from events where source='mm_cloud' and id > ? order by id limit 500").bind(after).all(); return json({ rows: r.results }); }
      return json({ error: "not found" }, 404);
    }
    // login
    if (p === "/login" && req.method === "POST") {
      const f = await req.formData();
      if (!env.ADMIN_PASSWORD || !safeEq(String(f.get("password") || ""), env.ADMIN_PASSWORD)) return loginPage("Wrong password.");
      const exp = String(Date.now() + 7 * 864e5);
      return new Response(null, { status: 303, headers: { location: "/", "set-cookie": `mm_s=${exp}.${await hmac(env.SESSION_SECRET, "mm:" + exp)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800` } });
    }
    if (p === "/logout") return new Response(null, { status: 303, headers: { location: "/login", "set-cookie": "mm_s=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" } });
    if (!(await session(req, env))) return p === "/login" ? loginPage() : Response.redirect(url.origin + "/login", 303);
    if (p === "/") return overview(env);
    if (p === "/campaigns") return campaigns(env);
    if (p === "/contacts") return contacts(env, url.searchParams.get("q"));
    if (p === "/activity") return activity(env);
    return new Response("Not found", { status: 404 });
  },
};
