// Bulk upload: templates and row validation (pure, no UI).
import type { BulkKind, Db } from "./types";
import { EMAIL_RE, digits, fullName } from "./utils";

export const TEMPLATES: Record<BulkKind, string[]> = {
  introducers: ["First name", "Last name", "Cell no", "Email"],
  gives: ["Introducer cell no", "First name", "Last name", "Company", "Transfer to lead (Y/N)"],
  asks: ["Introducer cell no", "First name", "Last name", "Company"],
};

export const KIND_INFO: Record<BulkKind, { label: string; hint: string }> = {
  introducers: { label: "Introducers", hint: "First name, Last name, Cell no., Email (optional)" },
  gives: { label: "Gives", hint: "Introducer cell no., First name, Last name, Company, Transfer to lead (Y/N)" },
  asks: { label: "Asks", hint: "Introducer cell no., First name, Last name, Company" },
};

export type BulkRecord = {
  raw: string[];
  errs: string[];
  fn: string;
  ln: string;
  cell: string;
  email: string;
  co: string;
  lead: boolean;
  introId?: string;
  introName?: string;
};

export function validateBulk(kind: BulkKind, rows: string[][], db: Db): BulkRecord[] {
  const byCell = new Map(db.introducers.map((i) => [digits(i.cell), i]));
  const seen = new Set<string>();
  return rows.map((raw) => {
    const rec: BulkRecord = { raw, errs: [], fn: "", ln: "", cell: "", email: "", co: "", lead: false };
    if (kind === "introducers") {
      const [fn = "", ln = "", cell = "", email = ""] = raw;
      Object.assign(rec, { fn, ln, cell, email });
      if (!fn) rec.errs.push("first name missing");
      if (!ln) rec.errs.push("last name missing");
      const d = digits(cell);
      if (d.length !== 10) rec.errs.push("cell no. must be 10 digits");
      else if (byCell.has(d)) rec.errs.push("cell no. already exists");
      else if (seen.has(d)) rec.errs.push("duplicate in file");
      if (d.length === 10) seen.add(d);
      if (email && !EMAIL_RE.test(email)) rec.errs.push("invalid email");
    } else {
      const [cell = "", fn = "", ln = "", co = "", lead = ""] = raw;
      Object.assign(rec, { cell, fn, ln, co, lead: kind === "gives" && /^(y|yes|1|true)$/i.test(lead) });
      const intro = byCell.get(digits(cell));
      if (!intro) rec.errs.push("no introducer with this cell no.");
      else { rec.introId = intro.id; rec.introName = fullName(intro); }
      if (!fn && !ln && !co) rec.errs.push("needs a name or company");
    }
    return rec;
  });
}
