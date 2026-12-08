import type { Db, Introducer } from "./types";
import { now, uid } from "./utils";

/** Demo data from the wireframe (Amit Shah, Neha Kapoor, ...). */
export function seedDb(): Db {
  const mk = (fn: string, ln: string, cell: string, email: string): Introducer => ({ id: uid(), fn, ln, cell, email, createdAt: now(), gives: [], asks: [] });
  const a = mk("Amit", "Shah", "98200 11223", "amit@example.com");
  const n = mk("Neha", "Kapoor", "99300 44556", "");
  const v = mk("Vikram", "Rao", "98190 77889", "");
  const p = mk("Priya", "Desai", "90040 33221", "");
  const g1 = { id: uid(), fn: "Rahul", ln: "Mehta", co: "Mehta Polymers", lead: true, leadAt: now(), createdAt: now() };
  const g2 = { id: uid(), fn: "", ln: "", co: "Sunrise Logistics", lead: false, createdAt: now() };
  a.gives.push(g1, g2);
  a.asks.push({ id: uid(), fn: "", ln: "", co: "CFO in auto components", createdAt: now() });
  n.gives.push({ id: uid(), fn: "Kiran", ln: "Joshi", co: "", lead: false, createdAt: now() });
  v.asks.push({ id: uid(), fn: "Sanjay", ln: "", co: "Rao Exports", createdAt: now() });
  return {
    introducers: [a, n, v, p],
    leads: [{ id: uid(), giveId: g1.id, introducerId: a.id, status: "New", createdAt: g1.leadAt, fn: g1.fn, ln: g1.ln, co: g1.co, introducerName: "Amit Shah", introducerCell: a.cell }],
  };
}
