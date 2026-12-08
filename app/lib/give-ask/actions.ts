// Pure business rules for Give & Ask. No React, no storage: each function takes a Db and returns a new one.
// When a backend is added, these rules move to server actions; the UI keeps the same call shapes.
import type { Db, Draft, Introducer, IntroducerInput } from "./types";
import { EMAIL_RE, digits, fullName, now, uid } from "./utils";
import type { BulkKind } from "./types";
import type { BulkRecord } from "./bulk";

export const EMPTY_DB: Db = { introducers: [], leads: [] };
const clone = (db: Db): Db => structuredClone(db);

const hasAny = (d: Draft) => !!(d.fn || d.ln || d.co);
const trimDraft = (d: Draft): Draft => ({ fn: d.fn.trim(), ln: d.ln.trim(), co: d.co.trim() });

function syncLeadsFor(db: Db, i: Introducer) {
  db.leads.forEach((l) => {
    if (l.introducerId !== i.id) return;
    const g = i.gives.find((x) => x.id === l.giveId);
    if (!g) return;
    Object.assign(l, { fn: g.fn, ln: g.ln, co: g.co, introducerName: fullName(i), introducerCell: i.cell });
  });
}

function setLead(db: Db, i: Introducer, giveId: string, on: boolean) {
  const g = i.gives.find((x) => x.id === giveId);
  if (!g) return;
  g.lead = on;
  if (on) {
    g.leadAt = now();
    if (!db.leads.some((l) => l.giveId === g.id)) {
      db.leads.push({ id: uid(), giveId: g.id, introducerId: i.id, status: "New", createdAt: g.leadAt, fn: g.fn, ln: g.ln, co: g.co, introducerName: fullName(i), introducerCell: i.cell });
    }
    syncLeadsFor(db, i);
  } else {
    db.leads = db.leads.filter((l) => l.giveId !== g.id);
    delete g.leadAt;
  }
}

export type Res = { db: Db; error?: string };

export function saveIntroducer(db0: Db, id: string | null, input: IntroducerInput): Res & { id?: string } {
  const fn = input.fn.trim(), ln = input.ln.trim(), cell = input.cell.trim(), email = input.email.trim();
  const errs: string[] = [];
  if (!fn) errs.push("first name");
  if (!ln) errs.push("last name");
  if (digits(cell).length !== 10) errs.push("a 10-digit cell no.");
  if (errs.length) return { db: db0, error: "Enter " + errs.join(", ") + "." };
  if (email && !EMAIL_RE.test(email)) return { db: db0, error: "Email looks invalid (or leave it blank)." };
  const dup = db0.introducers.find((x) => digits(x.cell) === digits(cell) && x.id !== id);
  if (dup) return { db: db0, error: `Cell no. already belongs to ${fullName(dup)}.` };

  const db = clone(db0);
  let i = id ? db.introducers.find((x) => x.id === id) : undefined;
  if (!i) {
    i = { id: uid(), fn, ln, cell, email, createdAt: now(), gives: [], asks: [] };
    db.introducers.push(i);
  }
  Object.assign(i, { fn, ln, cell, email, updatedAt: now() });
  syncLeadsFor(db, i);
  return { db, id: i.id };
}

export function deleteIntroducer(db0: Db, id: string): Res {
  // CRM leads already created stay in the CRM (business rule 8).
  const db = clone(db0);
  db.introducers = db.introducers.filter((x) => x.id !== id);
  return { db };
}

export function addGive(db0: Db, introId: string, draft: Draft, lead: boolean): Res & { sent?: boolean } {
  const d = trimDraft(draft);
  if (!hasAny(d)) return { db: db0, error: "Enter a first name, last name or company." };
  const db = clone(db0);
  const i = db.introducers.find((x) => x.id === introId);
  if (!i) return { db: db0, error: "Introducer not found." };
  const g = { id: uid(), ...d, lead: false, createdAt: now() };
  i.gives.push(g);
  if (lead) setLead(db, i, g.id, true);
  return { db, sent: lead };
}

export function setGiveLead(db0: Db, introId: string, giveId: string, on: boolean): Res {
  const db = clone(db0);
  const i = db.introducers.find((x) => x.id === introId);
  if (i) setLead(db, i, giveId, on);
  return { db };
}

export function deleteGive(db0: Db, introId: string, giveId: string): Res {
  const db = clone(db0);
  const i = db.introducers.find((x) => x.id === introId);
  if (i) {
    setLead(db, i, giveId, false); // removes its CRM lead
    i.gives = i.gives.filter((x) => x.id !== giveId);
  }
  return { db };
}

export function addAsk(db0: Db, introId: string, draft: Draft): Res {
  const d = trimDraft(draft);
  if (!hasAny(d)) return { db: db0, error: "Enter a first name, last name or company." };
  const db = clone(db0);
  const i = db.introducers.find((x) => x.id === introId);
  if (!i) return { db: db0, error: "Introducer not found." };
  i.asks.push({ id: uid(), ...d, createdAt: now() });
  return { db };
}

export function deleteAsk(db0: Db, introId: string, askId: string): Res {
  const db = clone(db0);
  const i = db.introducers.find((x) => x.id === introId);
  if (i) i.asks = i.asks.filter((x) => x.id !== askId);
  return { db };
}

export function importBulk(db0: Db, kind: BulkKind, records: BulkRecord[]): { db: Db; n: number; leads: number } {
  const db = clone(db0);
  let n = 0, leads = 0;
  records.filter((r) => !r.errs.length).forEach((r) => {
    if (kind === "introducers") {
      db.introducers.push({ id: uid(), fn: r.fn, ln: r.ln, cell: r.cell, email: r.email || "", createdAt: now(), gives: [], asks: [] });
    } else {
      const i = db.introducers.find((x) => x.id === r.introId);
      if (!i) return;
      if (kind === "gives") {
        const g = { id: uid(), fn: r.fn, ln: r.ln, co: r.co, lead: false, createdAt: now() };
        i.gives.push(g);
        if (r.lead) { setLead(db, i, g.id, true); leads++; }
      } else i.asks.push({ id: uid(), fn: r.fn, ln: r.ln, co: r.co, createdAt: now() });
    }
    n++;
  });
  return { db, n, leads };
}
