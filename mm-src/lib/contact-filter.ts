// Shared contact filter builder (contacts list, bulk actions, segments, campaign audiences).
export type Cond = { field: string; op?: string; value?: string; value2?: string; key?: string };
export type ContactFilter = { q?: string; match?: "all" | "any"; conds?: Cond[] };

export const filterFields = [
  { field: "source", label: "Source", ops: ["is", "is_not", "empty"] },
  { field: "list", label: "List", ops: ["in", "not_in"] },
  { field: "tag", label: "Tag", ops: ["has", "not_has"] },
  { field: "campaign", label: "Campaign", ops: ["emailed_in", "not_emailed_in"] },
  { field: "account", label: "Emailed by account", ops: ["is", "is_not"] },
  { field: "status", label: "Status", ops: ["is", "is_not"], values: ["replied", "bounced", "suppressed", "never_sent", "emailed"] },
  { field: "sent_count", label: "Emails sent", ops: ["gt", "lt", "eq"] },
  { field: "last_email", label: "Last email date", ops: ["after", "before", "between", "never"] },
  { field: "company", label: "Company", ops: ["contains", "is", "empty"] },
  { field: "city", label: "City", ops: ["contains", "is", "empty"] },
  { field: "industry", label: "Category / industry", ops: ["contains", "is", "empty"] },
  { field: "job_title", label: "Job title", ops: ["contains", "is", "empty"] },
  { field: "attribute", label: "Attribute", ops: ["is", "is_not", "contains", "gt", "lt", "after", "before", "is_true", "is_false", "exists", "empty"] },
];

const NONE = "__none__";
export function filterWhere(f: ContactFilter | null | undefined, v: unknown[]): string {
  if (!f) return "true";
  const p = (x: unknown) => { v.push(x); return `$${v.length}`; };
  const parts: string[] = [];
  if (f.q?.trim()) { const k = p("%" + f.q.trim() + "%"); parts.push(`(c.email ilike ${k} or c.full_name ilike ${k} or c.first_name ilike ${k} or c.last_name ilike ${k} or exists(select 1 from companies q where q.id=c.company_id and q.name ilike ${k}))`); }
  const conds: string[] = [];
  for (const c of f.conds ?? []) {
    const val = c.value ?? ""; const op = c.op ?? "is"; let s = "";
    const text = (col: string) => op === "empty" ? `coalesce(${col},'')=''` : op === "contains" ? `${col} ilike ${p("%" + val + "%")}` : `lower(coalesce(${col},''))=lower(${p(val)})`;
    switch (c.field) {
      case "source": s = op === "empty" || val === NONE ? "c.source is null" : `c.source=${p(val)}`; if (op === "is_not") s = `not (${s})`; break;
      case "list": s = `c.id in (select contact_id from list_members where list_id=${p(val)}::uuid)`; if (op === "not_in") s = `not ${s}`; break;
      case "tag": s = `exists(select 1 from contact_tags ct join tags t on t.id=ct.tag_id where ct.contact_id=c.id and lower(t.name)=lower(${p(val)}))`; if (op === "not_has") s = `not ${s}`; break;
      case "campaign": s = `exists(select 1 from messages m join enrollments en on en.id=m.enrollment_id where m.contact_id=c.id and m.status='sent' and en.campaign_id=${p(val)}::uuid)`; if (op === "not_emailed_in") s = `not ${s}`; break;
      case "account": s = `exists(select 1 from messages m join sender_accounts a on a.id=m.sender_account_id where m.contact_id=c.id and m.status='sent' and a.key=${p(val)})`; if (op === "is_not") s = `not ${s}`; break;
      case "status": {
        const m: Record<string, string> = {
          replied: "exists(select 1 from events e where e.contact_id=c.id and e.type='reply')",
          bounced: "exists(select 1 from events e where e.contact_id=c.id and e.type='bounce')",
          suppressed: "exists(select 1 from suppression s where s.email=c.email)",
          never_sent: "not exists(select 1 from messages m where m.contact_id=c.id and m.status='sent')",
          emailed: "exists(select 1 from messages m where m.contact_id=c.id and m.status='sent')",
        };
        s = m[val] ?? "true"; if (op === "is_not") s = `not ${s}`; break;
      }
      case "sent_count": { const n = Number(val) || 0; const o = op === "gt" ? ">" : op === "lt" ? "<" : "="; s = `(select count(*) from messages m where m.contact_id=c.id and m.status='sent') ${o} ${p(n)}`; break; }
      case "last_email": {
        const last = "(select max(m.sent_at) from messages m where m.contact_id=c.id and m.status='sent')";
        if (op === "never") s = `${last} is null`;
        else if (op === "after") s = `${last} >= ${p(val)}::date`;
        else if (op === "before") s = `${last} < ${p(val)}::date`;
        else s = `${last} >= ${p(val)}::date and ${last} < (${p(c.value2 || val)}::date + 1)`;
        break;
      }
      case "company": s = op === "empty" ? "c.company_id is null" : `exists(select 1 from companies q where q.id=c.company_id and ${text("q.name")})`; break;
      case "city": s = text("c.city"); break;
      case "industry": s = text("c.industry"); break;
      case "job_title": s = text("c.job_title"); break;
      case "attribute": {
        const k = p(c.key ?? ""); const a = `(c.custom->>${k})`;
        s = op === "exists" ? `c.custom ? ${k}` : op === "empty" ? `coalesce(${a},'')=''`
          : op === "contains" ? `${a} ilike ${p("%" + val + "%")}`
          : op === "gt" ? `(case when ${a} ~ '^-?[0-9.]+$' then ${a}::numeric end) > ${p(Number(val) || 0)}`
          : op === "lt" ? `(case when ${a} ~ '^-?[0-9.]+$' then ${a}::numeric end) < ${p(Number(val) || 0)}`
          : op === "after" ? `${a} >= ${p(val)}` : op === "before" ? `${a} < ${p(val)}`
          : op === "is_true" ? `lower(coalesce(${a},'')) in ('true','yes','1')` : op === "is_false" ? `lower(coalesce(${a},'false')) in ('false','no','0','')`
          : op === "is_not" ? `lower(coalesce(${a},''))<>lower(${p(val)})` : `lower(coalesce(${a},''))=lower(${p(val)})`;
        break;
      }
      default: continue;
    }
    conds.push(`(${s})`);
  }
  if (conds.length) parts.push("(" + conds.join(f.match === "any" ? " or " : " and ") + ")");
  return parts.length ? parts.join(" and ") : "true";
}

export function parseFilter(raw: unknown): ContactFilter | null {
  if (!raw) return null;
  try { const f = typeof raw === "string" ? JSON.parse(raw) : raw; return f && typeof f === "object" ? f as ContactFilter : null; } catch { return null; }
}
