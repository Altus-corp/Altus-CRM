import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { encrypt, ensureKartikAccounts, setSetting } from "../lib/app.ts";
import { saveConfig } from "../lib/config.ts";
import { enrollCampaign, tick } from "../lib/engine.ts";
import { campaignReport } from "../lib/tracking.ts";

process.env.MM_ENCRYPTION_KEY ||= randomBytes(32).toString("base64");
process.env.MM_MAIL_TRANSPORT = "mock"; // never touches the network

test("engine: gated, enrolls (skips do-not-send), first email + threaded follow-ups, tracking, dedupe, dry run sends nothing", async () => {
  const db = openDatabase({ url: "", embedded: "memory://" });
  await db.migrate(); await ensureKartikAccounts(db);
  const [acc] = await db.query<{ id: string }>(`insert into sender_accounts(key,email,display_name,kind,daily_cap,status,min_gap_seconds,smtp_host,smtp_port,smtp_security,secret_ciphertext)
    values ('e1','me@example.com','Me','smtp',10,'active',0,'smtp.example.com',465,'ssl',$1) returning id`, [encrypt("x")]);
  const [list] = await db.query<{ id: string }>("insert into lists(name,kind) values ('L','static') returning id");
  for (const e of ["a@example.com", "b@example.com", "sup@example.com"]) {
    const [c] = await db.query<{ id: string }>("insert into contacts(email,first_name) values ($1,'Ann') returning id", [e]);
    await db.query("insert into list_members(list_id,contact_id) values ($1,$2)", [list.id, c.id]);
  }
  await db.query("insert into suppression(email,category,remarks,added_at) values ('sup@example.com','manual','test',now())");
  const [t1] = await db.query<{ id: string }>(`insert into email_templates(name,subject,mode,html) values ('T1','Hello {{first_name|there}}','html','<p>Hi {{first_name}} <a href="https://altuscorp.in/demo">demo</a></p>') returning id`);
  const [t2] = await db.query<{ id: string }>("insert into email_templates(name,subject,mode,html) values ('T2','','html','<p>Following up</p>') returning id");
  const wf = { nodes: [
    { id: "t", type: "trigger", data: { listId: list.id } }, { id: "s", type: "send", data: { accountId: acc.id, templateId: t1.id } },
    { id: "w", type: "wait", data: { days: 7 } }, { id: "c", type: "condition", data: { check: "replied" } },
    { id: "f", type: "followup", data: { templateId: t2.id } }, { id: "x", type: "stop", data: {} } ],
    edges: [{ source: "t", target: "s" }, { source: "s", target: "w" }, { source: "w", target: "c" }, { source: "c", target: "x", sourceHandle: "yes" }, { source: "c", target: "f", sourceHandle: "no" }, { source: "f", target: "x" }] };
  const [camp] = await db.query<{ id: string }>("insert into campaigns(name,status,workflow) values ('E','draft',$1::jsonb) returning id", [JSON.stringify(wf)]);

  const en = await enrollCampaign(db, camp.id);
  assert.equal(en.enrolled, 2, "do-not-send contact is not enrolled");
  assert.equal((await tick(db)).skipped, "engine switched off");
  await saveConfig(db, { engine_enabled: true, engine_window_start: "00:00", engine_window_end: "24:00", tracking_base_url: "https://mm.example.com" });
  assert.equal((await tick(db)).skipped, "Send email approval off");
  await setSetting(db, "approvals", { allow_send: true, allow_publish: false, allow_delete: false });
  assert.equal((await tick(db)).processed, 0, "campaign not running");
  await db.query("update campaigns set status='running', live_enabled=true where id=$1", [camp.id]);
  const dry = await tick(db, { dryRun: true });
  assert.equal(dry.would_send, 2);
  assert.equal((await db.query("select 1 from messages where engine_node is not null")).length, 0, "dry run sends nothing");
  assert.equal(((await tick(db))).sent, 2);
  assert.equal(((await tick(db))).processed, 0, "waiting 7 days");
  const [first] = await db.query<{ body_html: string; tracking_token: string; id: number; contact_id: string; sender_account_id: string }>("select id,body_html,tracking_token,contact_id,sender_account_id from messages where engine_node='s' order by id limit 1");
  assert.match(first.body_html, /https:\/\/mm\.example\.com\/api\/track\/open\?t=/);
  assert.match(first.body_html, /\/api\/track\/click\?t=[^"&]+&amp;u=https%3A%2F%2Faltuscorp\.in%2Fdemo/);
  await db.query("insert into events(type,message_id,contact_id,sender_account_id,occurred_at,source) values ('open',$1,$2,$3,now(),'mm_pixel'),('open',$1,$2,$3,now(),'mm_pixel')", [first.id, first.contact_id, first.sender_account_id]);
  const rep = await campaignReport(db, camp.id);
  assert.equal(rep.summary.recipients, 2); assert.equal(rep.summary.unique_opens, 1); assert.equal(rep.summary.total_opens, 2);
  await db.query("update enrollments set next_run_at=now() - interval '1 minute' where campaign_id=$1", [camp.id]);
  const [b] = await db.query<{ id: string }>("select id from contacts where email='b@example.com'");
  await db.query("insert into events(type,contact_id,occurred_at,source) values ('reply',$1,now(),'test')", [b.id]);
  assert.equal(((await tick(db))).sent, 1);
  const msgs = await db.query<{ subject: string; in_reply_to: string | null }>("select subject,in_reply_to from messages where engine_node is not null order by id");
  assert.equal(msgs[0].subject, "Hello Ann");
  assert.equal(msgs[2].subject, "Re: Hello Ann");
  assert.ok(msgs[2].in_reply_to, "follow-up threads to the first email");
  const st = await db.query<{ status: string }>("select status from enrollments where campaign_id=$1", [camp.id]);
  assert.deepEqual(st.map((s) => s.status), ["completed", "completed"]);
  await db.query("update enrollments set status='active', current_node='t', next_run_at=now() where campaign_id=$1", [camp.id]);
  await tick(db);
  const [n] = await db.query<{ n: number }>("select count(*)::int n from messages where engine_node='s' and status='sent'");
  assert.equal(n.n, 2, "never double-sends");
  await db.close();
});

test("tracking never rewrites links to a local/private base URL (recipients could not reach it)", async () => {
  const { instrument, publicBase } = await import("../lib/tracking.ts");
  const html = '<html><body><p><a href="https://example.com/a?x=1&amp;y=2">Go</a></p></body></html>';
  for (const b of ["http://127.0.0.1:3210", "http://localhost:3210", "http://192.168.1.5", "http://10.0.0.2", "not a url"]) {
    assert.equal(publicBase(b), null); assert.equal(instrument(html, b, "tok12345"), html);
  }
  const out = instrument(html, "https://mm.example.com/", "tok12345");
  assert.match(out, /https:\/\/mm\.example\.com\/api\/track\/click\?t=tok12345/); assert.match(out, /api\/track\/open\?t=tok12345/);
});
