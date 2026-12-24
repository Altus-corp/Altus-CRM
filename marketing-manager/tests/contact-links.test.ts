import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../lib/db.ts";
import { getLinkedContacts, isBounceSender, syncContactLinksFromDetections } from "../lib/contact-links.ts";

test("isBounceSender identifies bounce and daemon addresses", () => {
  assert.equal(isBounceSender("mailer-daemon@googlemail.com"), true);
  assert.equal(isBounceSender("Postmaster@altuscorp.in"), true);
  assert.equal(isBounceSender("no-reply@example.com"), true);
  assert.equal(isBounceSender("kirtiwagh77@gmail.com"), false);
  assert.equal(isBounceSender("kirti@baelsys.com"), false);
});

test("syncContactLinksFromDetections links reply-from addresses and ignores bounces", async () => {
  const db = openDatabase({ embedded: "memory://" });
  await db.migrate();
  await db.query(`
    create table if not exists inbox_detections (
      id bigserial primary key,
      kind text not null,
      target_email citext,
      from_email citext,
      external_key text
    )
  `);
  const [c1] = await db.query<{ id: string }>("insert into contacts(email) values ('kirti@baelsys.com') returning id");
  const [c2] = await db.query<{ id: string }>("insert into contacts(email) values ('kirtiwagh77@gmail.com') returning id");
  const [c3] = await db.query<{ id: string }>("insert into contacts(email) values ('mailer-daemon@googlemail.com') returning id");
  await db.query("insert into inbox_detections(external_key, kind, target_email, from_email) values ('t-reply-1', 'reply', 'kirti@baelsys.com', 'kirtiwagh77@gmail.com')");
  await db.query("insert into inbox_detections(external_key, kind, target_email, from_email) values ('t-bounce-1', 'bounce', 'kirti@baelsys.com', 'mailer-daemon@googlemail.com')");

  const added = await syncContactLinksFromDetections(db);
  assert.equal(added, 1);

  const linkedToGmail = await getLinkedContacts(db, c2.id);
  assert.equal(linkedToGmail.length, 1);
  assert.equal(linkedToGmail[0].email, "kirti@baelsys.com");

  const linkedToBaelsys = await getLinkedContacts(db, c1.id);
  assert.equal(linkedToBaelsys.length, 1);
  assert.equal(linkedToBaelsys[0].email, "kirtiwagh77@gmail.com");

  const linkedToBounce = await getLinkedContacts(db, c3.id);
  assert.equal(linkedToBounce.length, 0);

  await db.close();
});
