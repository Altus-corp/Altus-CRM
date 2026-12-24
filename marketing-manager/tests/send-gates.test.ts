import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { encrypt, ensureKartikAccounts, setSetting } from "../lib/app.ts";
import { sendEmail, SendRefused } from "../lib/send.ts";
import { SendBlocked, checkRecipient, overrideTimeline } from "../lib/send-guard.ts";
import { filterWhere } from "../lib/contact-filter.ts";

process.env.MM_ENCRYPTION_KEY ||= randomBytes(32).toString("base64");
process.env.MM_MAIL_TRANSPORT = "mock"; // never touches the network

test("one-off sends are gated, refused for do-not-send/replied, and logged (mock transport)", async () => {
  const db = openDatabase({ url: "", embedded: "memory://" });
  await db.migrate(); await ensureKartikAccounts(db);
  const [acc] = await db.query<{ id: string }>(`insert into sender_accounts(key,email,display_name,kind,daily_cap,status,smtp_host,smtp_port,smtp_security,username,secret_ciphertext)
    values ('t1','me@example.com','Me','smtp',10,'paused','smtp.example.com',465,'ssl','me@example.com',$1) returning id`, [encrypt("x")]);
  const [brevo] = await db.query<{ id: string }>(`insert into sender_accounts(key,email,kind,daily_cap,status,secret_ciphertext) values ('b1','b@example.com','brevo',10,'paused',$1) returning id`, [encrypt("x")]);
  const mk = async (email: string) => (await db.query<{ id: string }>("insert into contacts(email) values ($1) returning id", [email]))[0].id;
  const ok = await mk("ok@example.com"), sup = await mk("sup@example.com"), rep = await mk("rep@example.com");
  await db.query("insert into suppression(email,category,remarks,added_at) values ('sup@example.com','manual','test',now())");
  await db.query("insert into events(type,contact_id,occurred_at,source) values ('reply',$1,now(),'test')", [rep]);
  const base = { accountId: acc.id, subject: "Hi", html: "<p>Hi</p>", test: false, approve: true };
  const refused = async (p: Promise<unknown>, re: RegExp) => { await assert.rejects(p, (e: unknown) => e instanceof SendRefused && re.test(e.message)); };
  await refused(sendEmail(db, { ...base, contactId: ok, approve: false }), /Confirm/);
  await refused(sendEmail(db, { ...base, contactId: ok }), /allow_send/);
  await setSetting(db, "approvals", { allow_send: true, allow_publish: false, allow_delete: false });
  await refused(sendEmail(db, { ...base, accountId: brevo.id, contactId: ok }), /Brevo/);
  await refused(sendEmail(db, { ...base, contactId: ok }), /Activate this account/);
  await db.query("update sender_accounts set direct_send=true where id=$1", [acc.id]);
  // do-not-send guard: blocked (409 + reasons) unless override, on one-off AND test sends
  const blocked = async (p: Promise<unknown>, kind: string) => { await assert.rejects(p, (e: unknown) => e instanceof SendBlocked && e.status === 409 && e.reasons.some((r) => r.kind === kind)); };
  await blocked(sendEmail(db, { ...base, contactId: sup }), "manual");
  await blocked(sendEmail(db, { ...base, contactId: rep }), "replied");
  await blocked(sendEmail(db, { ...base, test: true, to: "sup@example.com" }), "manual");
  await blocked(sendEmail(db, { ...base, contactId: sup, override: false }), "manual");
  const unsub = await mk("unsub@example.com");
  await db.query("insert into events(type,contact_id,occurred_at,source,meta) values ('reply',$1,now(),'test','{\"snippet\":\"Please unsubscribe me\"}')", [unsub]);
  assert.equal((await checkRecipient(db, "unsub@example.com"))[0].kind, "unsubscribe");
  assert.deepEqual(await checkRecipient(db, "ok@example.com"), []);
  const over = await sendEmail(db, { ...base, contactId: sup, override: true, actor: "Tester (admin)" });
  assert.equal(over.overridden, true);
  const [ol] = await db.query<{ actor: string; outcome: string; recipient_email: string; test: boolean }>("select actor,outcome,recipient_email::text,test from send_overrides");
  assert.deepEqual(ol, { actor: "Tester (admin)", outcome: "sent", recipient_email: "sup@example.com", test: false });
  assert.equal((await db.query("select 1 from suppression where email='sup@example.com'")).length, 1, "override never removes do-not-send");
  assert.equal((await overrideTimeline(db, "sup@example.com"))[0].type, "send_override");
  await db.query("delete from events where contact_id=$1 and type='sent'", [sup]); await db.query("delete from messages where contact_id=$1", [sup]);
  await refused(sendEmail(db, { ...base, test: true, to: "" }), /test address/);
  const r = await sendEmail(db, { ...base, contactId: ok });
  assert.equal(r.to, "ok@example.com");
  const t = await sendEmail(db, { ...base, test: true, to: "rohanchoudhary.altuscorp@gmail.com" });
  assert.equal(t.test, true);
  const logged = await db.query<{ status: string; legacy_list: string; subject: string }>("select status,legacy_list,subject from messages where sender_account_id=$1 order by id", [acc.id]);
  assert.deepEqual(logged.map((m) => m.legacy_list), ["app:one-off", "app:test"]);
  assert.equal(logged[1].subject, "[TEST] Hi");
  const [ev] = await db.query<{ n: number }>("select count(*)::int n from events where contact_id=$1 and type='sent' and source='app'", [ok]);
  assert.equal(ev.n, 1);
  // filter builder
  const v: unknown[] = [];
  const [cnt] = await db.query<{ n: number }>(`select count(*)::int n from contacts c where ${filterWhere({ conds: [{ field: "status", op: "is", value: "suppressed" }] }, v)}`, v);
  assert.equal(cnt.n, 1);
  await db.close();
});
