import { setSetting, getSetting } from "@mm/lib/app";
import { getConfig } from "@mm/lib/config";
import type { Database, Sql } from "@mm/lib/db";
import { excelSerialToIsoDate, parseXlsxBuffer, type XlsxWorkbook } from "@mm/lib/xlsx";

const ensured = new WeakSet<object>();

export async function ensureSocialCalendars(db: Sql): Promise<void> {
  if (ensured.has(db)) return;
  await db.query(`
    create table if not exists content_calendar_items (
      id uuid primary key default gen_random_uuid(),
      external_key text unique,
      source_tab text not null default 'app',
      is_archive boolean not null default false,
      post_date date,
      status text not null default 'Idea',
      objective text,
      content_type text,
      topic text,
      brief_context text,
      design_brief text,
      drive_link text,
      approval_status text,
      platforms_posted_on text[] not null default '{}',
      facebook_status text,
      instagram_status text,
      linkedin_status text,
      post_links jsonb not null default '{}'::jsonb,
      email_note text,
      whatsapp_note text,
      newsletter_note text,
      remarks text,
      raw jsonb not null default '{}'::jsonb,
      buffer_post_id text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `);
  await db.query("create index if not exists content_calendar_items_date_idx on content_calendar_items (is_archive, post_date)");
  await db.query(`
    create table if not exists content_idea_banks (
      id uuid primary key default gen_random_uuid(),
      external_key text unique,
      bank text not null check (bank in ('reel_video', 'hook_steps', 'carousel_ideas')),
      title text,
      content text,
      notes text,
      status text,
      raw jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `);
  await db.query("create index if not exists content_idea_banks_bank_idx on content_idea_banks (bank)");
  await db.query(`
    create table if not exists content_type_guides (
      id uuid primary key default gen_random_uuid(),
      external_key text unique,
      content_type text not null,
      required_fields text,
      caption_tips text,
      design_notes text,
      raw jsonb not null default '{}'::jsonb,
      updated_at timestamptz not null default now()
    )
  `);
  await db.query(`
    create table if not exists whatsapp_groups (
      id uuid primary key default gen_random_uuid(),
      external_key text unique,
      serial_no text,
      name text not null,
      whatsapp_link text,
      week1_day text,
      week2_day text,
      week3_day text,
      week4_day text,
      rules text,
      is_removed boolean not null default false,
      admin_only boolean not null default false,
      notes text,
      raw jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `);
  await db.query(`
    create table if not exists whatsapp_group_weeks (
      id bigserial primary key,
      group_id uuid not null references whatsapp_groups(id) on delete cascade,
      week_label text not null,
      week_date date,
      status text not null default '',
      notes text,
      updated_at timestamptz not null default now(),
      unique (group_id, week_label)
    )
  `);
  await db.query("create index if not exists whatsapp_group_weeks_date_idx on whatsapp_group_weeks (week_date, group_id)");
  // When a mark was put on a cell in the app (sheet imports leave it empty).
  await db.query("alter table whatsapp_group_weeks add column if not exists marked_at timestamptz");
  ensured.add(db);
}

const MONTHS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function parseFlexDate(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^\d{4,5}(\.\d+)?$/.test(s)) return excelSerialToIsoDate(s);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const named = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})$/.exec(s);
  if (named) {
    const m = MONTHS[named[2].slice(0, 3).toLowerCase()];
    if (m) return `${named[3]}-${m}-${named[1].padStart(2, "0")}`;
  }
  const mdy = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (mdy) {
    const m = MONTHS[mdy[1].slice(0, 3).toLowerCase()];
    if (m) return `${mdy[3]}-${m}-${mdy[2].padStart(2, "0")}`;
  }
  return null;
}

export function formatWeekLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return `${d} ${MONTH_NAMES[(m ?? 1) - 1]} ${y}`;
}

const normHeader = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const cell = (row: string[], idx: number): string | null => {
  if (idx < 0 || idx >= row.length) return null;
  const v = (row[idx] ?? "").trim();
  return v || null;
};

function cleanSerial(v: string | null): string | null {
  if (!v) return null;
  return v.replace(/\.0+$/, "");
}

function parsePlatforms(raw: string | null, fb: string | null, ig: string | null, li: string | null, em: string | null, wa: string | null, nl: string | null): string[] {
  const out = new Set<string>();
  if (raw) {
    if (/all\s*3/i.test(raw)) {
      out.add("Facebook"); out.add("Instagram"); out.add("LinkedIn");
    } else {
      for (const p of raw.split(/[,;/|&]+/)) {
        const t = p.trim();
        if (t && !/week.?off/i.test(t)) out.add(t);
      }
    }
  }
  const active = (v: string | null) => !!v && !/^(no|na|n\/a|-|none|skip|week.?off)$/i.test(v.trim());
  if (active(fb)) out.add("Facebook");
  if (active(ig)) out.add("Instagram");
  if (active(li)) out.add("LinkedIn");
  if (active(em)) out.add("Email");
  if (active(wa)) out.add("WhatsApp");
  if (active(nl)) out.add("Newsletter");
  return [...out];
}

function inferStatus(fields: (string | null)[], approval: string | null, platforms: string[], links: Record<string, string>): string {
  if (fields.some((f) => f && /week.?off/i.test(f))) return "Week-Off";
  for (const s of fields) {
    if (!s) continue;
    if (/posted|done|live|published/i.test(s)) return "Posted";
    if (/sched/i.test(s)) return "Scheduled";
    if (/approv/i.test(s)) return "Approval";
    if (/design|wip|progress|edit/i.test(s)) return "Designing";
  }
  if (Object.values(links).some(Boolean)) return "Posted";
  if (approval && /approved/i.test(approval)) return "Approval";
  if (approval && /pending|review/i.test(approval)) return "Approval";
  if (platforms.length) return "Posted";
  return "Idea";
}

function ideaTitleFromText(text: string | null, fallback = "Untitled idea"): string {
  const s = (text ?? "").trim();
  if (!s) return fallback;
  const lines = s.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, "").trim()).filter(Boolean);
  if (!lines.length) return fallback;
  const joined = lines[0].endsWith(":") && lines[1] ? `${lines[0]} ${lines[1]}` : lines[0];
  return joined.slice(0, 140);
}

export async function importContentCalendarWorkbook(db: Database, wb: XlsxWorkbook, source = "sheet") {
  await ensureSocialCalendars(db);
  const counts: Record<string, number> = {};

  await db.transaction(async (tx) => {
    // Clear prior sheet-imported rows so stale keys from earlier imports never remain; keep app-created rows.
    await tx.query("delete from content_calendar_items where external_key is not null");
    await tx.query("delete from content_idea_banks where external_key is not null");
    await tx.query("delete from content_type_guides where external_key is not null");

    for (const sh of wb.sheets) {
      const name = sh.name.trim();
      const lname = name.toLowerCase();
      if (!sh.rows.length) { counts[name] = 0; continue; }

      if (lname === "mk content bucket") {
        const hIdx = sh.rows.findIndex((r) => r.some((c) => normHeader(c) === "date"));
        if (hIdx < 0) { counts[name] = 0; continue; }
        const h = sh.rows[hIdx].map(normHeader);
        const idx = (k: string, ...alt: string[]) => [k, ...alt].map((x) => h.indexOf(x)).find((i) => i >= 0) ?? -1;
        const iDate = idx("date"), iType = idx("content_type"), iBrief = idx("brief_content_context");
        const iPlat = idx("platforms_posted_on"), iRem = idx("remarks"), iLink = idx("link_to_anyone_platoform", "link_to_anyone_platform", "link");
        let n = 0;
        for (let i = hIdx + 1; i < sh.rows.length; i++) {
          const r = sh.rows[i];
          if ((cell(r, 0)?.toUpperCase() === "YEAR") || (cell(r, iDate)?.toUpperCase() === "DATE")) continue;
          const postDate = parseFlexDate(cell(r, iDate));
          const contentType = cell(r, iType);
          const briefContext = cell(r, iBrief);
          const platRaw = cell(r, iPlat);
          const remarks = cell(r, iRem);
          const link = cell(r, iLink);
          if (!postDate && !contentType && !briefContext && !platRaw && !remarks && !link) continue;
          const postLinks: Record<string, string> = link ? { link } : {};
          const platforms = parsePlatforms(platRaw, null, null, null, null, null, null);
          const status = inferStatus([contentType, briefContext, platRaw, remarks], null, platforms, postLinks);
          await tx.query(
            `insert into content_calendar_items (
               external_key, source_tab, is_archive, post_date, status, content_type, brief_context,
               platforms_posted_on, post_links, remarks, raw, updated_at
             ) values ($1,$2,false,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,now())`,
            [
              `cc:${name}:${i + 1}`, name, postDate, status, contentType, briefContext,
              platforms, JSON.stringify(postLinks), remarks, JSON.stringify({ row: r }),
            ],
          );
          n++;
        }
        counts[name] = n;
      } else if (lname === "content calendar") {
        const hIdx = sh.rows.findIndex((r) => r.some((c) => normHeader(c) === "objective") && r.some((c) => normHeader(c) === "date"));
        if (hIdx < 0) { counts[name] = 0; continue; }
        const h = sh.rows[hIdx].map(normHeader);
        // Main post section (before Email/WhatsApp repeated CONTENT TYPE)
        const iDate = h.indexOf("date");
        const iObj = h.indexOf("objective");
        const iType = h.indexOf("content_type");
        const iTopic = h.indexOf("topic");
        const iBrief = h.findIndex((x) => x.includes("design_brief"));
        const iDrive = h.indexOf("drive_link");
        const iAppr = h.indexOf("approval_status");
        const iFb = h.indexOf("facebook");
        const iIg = h.indexOf("instagram");
        const iLi = h.indexOf("linkedin");
        const iPostLink = h.indexOf("link_of_post");

        // Email / WhatsApp section (second occurrence of content_type)
        const iEwType = h.indexOf("content_type", Math.max(iLi, iType) + 1);
        const iEwTopic = iEwType >= 0 ? h.indexOf("topic", iEwType) : -1;
        const iEwAud = iEwType >= 0 ? h.indexOf("target_audience", iEwType) : -1;
        const iEmail = h.indexOf("email", Math.max(0, iEwType));
        const iWa = h.indexOf("whatsapp", Math.max(0, iEwType));

        // Newsletter section (third occurrence of content_type)
        const iNlType = iEwType >= 0 ? h.indexOf("content_type", iEwType + 1) : -1;
        const iNlTopic = iNlType >= 0 ? h.indexOf("topic", iNlType) : -1;
        const iNlAud = iNlType >= 0 ? h.indexOf("target_audience", iNlType) : -1;
        const iNl = iNlType >= 0 ? h.findIndex((x, idx) => idx > iNlType && (x === "newsletter" || x === "email")) : -1;

        let n = 0;
        for (let i = hIdx + 1; i < sh.rows.length; i++) {
          const r = sh.rows[i];
          // Skip repeated header rows inside the sheet
          if (cell(r, iDate)?.toUpperCase() === "DATE" || cell(r, iObj)?.toUpperCase() === "OBJECTIVE" || cell(r, 0)?.toUpperCase() === "YEAR") continue;
          const postDate = parseFlexDate(cell(r, iDate));
          const objective = cell(r, iObj);
          const contentType = cell(r, iType);
          const topic = cell(r, iTopic);
          const designBrief = cell(r, iBrief);
          const driveLink = cell(r, iDrive);
          const approvalStatus = cell(r, iAppr);
          const fb = cell(r, iFb);
          const ig = cell(r, iIg);
          const li = cell(r, iLi);
          const link = cell(r, iPostLink);
          const ewParts = [cell(r, iEwType), cell(r, iEwTopic), cell(r, iEwAud)].filter(Boolean);
          const emailVal = cell(r, iEmail);
          const waVal = cell(r, iWa);
          const emailNote = [emailVal, ...ewParts].filter(Boolean).join(" · ") || null;
          const whatsappNote = waVal;
          const nlParts = [cell(r, iNl), cell(r, iNlType), cell(r, iNlTopic), cell(r, iNlAud)].filter(Boolean);
          const newsletterNote = nlParts.join(" · ") || null;

          if (!postDate && !objective && !contentType && !topic && !designBrief) continue;
          const postLinks: Record<string, string> = link && !/week.?off/i.test(link) ? { link } : {};
          const platforms = parsePlatforms(null, fb, ig, li, emailVal, waVal, cell(r, iNl));
          const status = inferStatus([objective, contentType, topic, fb, ig, li, approvalStatus], approvalStatus, platforms, postLinks);

          await tx.query(
            `insert into content_calendar_items (
               external_key, source_tab, is_archive, post_date, status, objective, content_type, topic,
               design_brief, drive_link, approval_status, platforms_posted_on,
               facebook_status, instagram_status, linkedin_status, post_links,
               email_note, whatsapp_note, newsletter_note, raw, updated_at
             ) values ($1,$2,false,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19::jsonb,now())`,
            [
              `cc:${name}:${i + 1}`, name, postDate, status, objective, contentType, topic,
              designBrief, driveLink, approvalStatus, platforms,
              fb, ig, li, JSON.stringify(postLinks), emailNote, whatsappNote, newsletterNote, JSON.stringify({ row: r }),
            ],
          );
          n++;
        }
        counts[name] = n;
      } else if (lname.startsWith("previous content calendar")) {
        const hIdx = sh.rows.findIndex((r) => r.some((c) => normHeader(c) === "date"));
        if (hIdx < 0) { counts[name] = 0; continue; }
        const h = sh.rows[hIdx].map(normHeader);
        const iDate = h.indexOf("date"), iType = h.indexOf("content_type");
        const iFocus = h.findIndex((x) => x.includes("content_focus") || x === "topic");
        const iCta = h.findIndex((x) => x.includes("call_to_action"));
        const iGoal = h.indexOf("engagement_goal");
        const iNotes = h.findIndex((x) => x.includes("supporting_assets"));
        const iUpload = h.indexOf("content_to_upload");
        let n = 0;
        for (let i = hIdx + 1; i < sh.rows.length; i++) {
          const r = sh.rows[i];
          if (cell(r, iDate)?.toUpperCase() === "DATE") continue;
          const postDate = parseFlexDate(cell(r, iDate));
          const contentType = cell(r, iType);
          const topic = cell(r, iFocus);
          const briefContext = cell(r, iCta);
          const objective = cell(r, iGoal);
          const designBrief = cell(r, iNotes);
          const driveLink = cell(r, iUpload);
          if (!postDate && !contentType && !topic) continue;
          await tx.query(
            `insert into content_calendar_items (
               external_key, source_tab, is_archive, post_date, status, objective, content_type, topic,
               brief_context, design_brief, drive_link, raw, updated_at
             ) values ($1,$2,true,$3,'Posted',$4,$5,$6,$7,$8,$9,$10::jsonb,now())`,
            [
              `cc:archive:${i + 1}`, name, postDate, objective, contentType, topic,
              briefContext, designBrief, driveLink, JSON.stringify({ row: r }),
            ],
          );
          n++;
        }
        counts[name] = n;
      } else if (lname.includes("carousel")) {
        const hIdx = sh.rows.findIndex((r) => r.some((c) => normHeader(c) === "idea"));
        const start = hIdx >= 0 ? hIdx + 1 : 0;
        const h = hIdx >= 0 ? sh.rows[hIdx].map(normHeader) : [];
        const iIdea = h.indexOf("idea") >= 0 ? h.indexOf("idea") : 1;
        const iStatus = h.indexOf("status") >= 0 ? h.indexOf("status") : 2;
        const blocks: { header: string; topic: string | null; status: string; lines: string[]; sr: string | null }[] = [];
        let cur: (typeof blocks)[number] | null = null;
        for (let i = start; i < sh.rows.length; i++) {
          const r = sh.rows[i];
          const text = cell(r, iIdea) ?? cell(r, 0);
          if (!text) continue;
          const startMatch = /^#\s*(Carousel\s+\d+[^\r\n]*)/i.exec(text);
          if (startMatch) {
            if (cur) blocks.push(cur);
            const topicMatch = /^##\s*Topic:\s*(.+)$/im.exec(text);
            cur = {
              header: startMatch[1].trim(),
              topic: topicMatch ? topicMatch[1].trim() : null,
              status: cell(r, iStatus) ?? "Idea",
              lines: [text],
              sr: cleanSerial(cell(r, 0)),
            };
          } else if (cur) {
            if (!cur.topic) {
              const topicMatch = /^##\s*Topic:\s*(.+)$/im.exec(text);
              if (topicMatch) cur.topic = topicMatch[1].trim();
            }
            if (text !== "---") cur.lines.push(text);
          }
        }
        if (cur) blocks.push(cur);
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          const title = b.topic ? `${b.header}: ${b.topic}` : b.header;
          await tx.query(
            `insert into content_idea_banks (external_key, bank, title, content, notes, status, raw, updated_at)
             values ($1,'carousel_ideas',$2,$3,$4,$5,$6::jsonb,now())`,
            [`bank:carousel_ideas:${i + 1}`, title.slice(0, 200), b.lines.join("\n\n"), b.sr ? `SR ${b.sr}` : null, b.status, JSON.stringify({ header: b.header, topic: b.topic })],
          );
        }
        counts[name] = blocks.length;
      } else if (lname.includes("reel")) {
        const blocks: { label: string; rows: string[]; concept: string | null }[] = [];
        let cur: (typeof blocks)[number] | null = null;
        const isHeadingRow = (r: string[]) => r.some((c) => /^(time|visual scene|audio \/ text overlay)$/i.test(c.trim()));
        for (let i = 0; i < sh.rows.length; i++) {
          const r = sh.rows[i];
          if (isHeadingRow(r)) continue;
          const c0 = cell(r, 0);
          const rest = r.slice(1).map((x) => x.trim()).filter(Boolean);
          if (c0) {
            if (cur) blocks.push(cur);
            const conceptMatch = /Reel Concept:\s*([^\r\n]+)/i.exec(rest.join("\n"));
            cur = {
              label: c0.replace(/\s+/g, " ").trim(),
              concept: conceptMatch ? conceptMatch[1].trim() : null,
              rows: rest.length ? [rest.join(" — ")] : [],
            };
          } else if (cur && rest.length) {
            cur.rows.push(rest.join(" — "));
          }
        }
        if (cur) blocks.push(cur);
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          const title = (b.concept ? `${b.label} — ${b.concept}` : b.label).slice(0, 200);
          const content = b.rows.join("\n\n") || b.label;
          await tx.query(
            `insert into content_idea_banks (external_key, bank, title, content, notes, status, raw, updated_at)
             values ($1,'reel_video',$2,$3,$4,'Idea',$5::jsonb,now())`,
            [`bank:reel_video:${i + 1}`, title, content, b.label, JSON.stringify({ label: b.label, concept: b.concept })],
          );
        }
        counts[name] = blocks.length;
      } else if (lname.includes("hook")) {
        let n = 0;
        let category = "";
        for (let i = 0; i < sh.rows.length; i++) {
          const r = sh.rows[i];
          const text = r.map((x) => x.trim()).find((x) => x && !/^[\d.]+$/.test(x)) ?? null;
          if (!text) continue;
          if (text.startsWith("#")) { category = text.replace(/^#+\s*/, "").trim(); continue; }
          const numbered = /^\d+\.\s+(.+)$/.exec(text);
          const keycap = /^[1-5]\uFE0F?\u20E3\s+(.+)$/.exec(text);
          if (!numbered && !keycap) continue;
          const cleanTitle = (numbered?.[1] ?? keycap?.[1] ?? text).replace(/\*\*/g, "").trim();
          n++;
          await tx.query(
            `insert into content_idea_banks (external_key, bank, title, content, notes, status, raw, updated_at)
             values ($1,'hook_steps',$2,$3,$4,'Idea',$5::jsonb,now())`,
            [`bank:hook_steps:${n}`, cleanTitle, text, category || null, JSON.stringify({ row: r })],
          );
        }
        counts[name] = n;
      } else if (lname.includes("content type guide") || lname.includes("guide")) {
        const hIdx = sh.rows.findIndex((r) => r.some((c) => normHeader(c) === "content_type"));
        if (hIdx < 0) { counts[name] = 0; continue; }
        const h = sh.rows[hIdx].map(normHeader);
        const iType = h.indexOf("content_type");
        const iReq = h.indexOf("required_columns") >= 0 ? h.indexOf("required_columns") : h.indexOf("required_fields");
        const iOpt = h.indexOf("optional_columns");
        const iCap = h.indexOf("caption_tips");
        const iDes = h.indexOf("design_notes");
        let n = 0;
        for (let i = hIdx + 1; i < sh.rows.length; i++) {
          const r = sh.rows[i];
          const ct = cell(r, iType);
          if (!ct || ct.toUpperCase() === "CONTENT TYPE") continue;
          const req = [cell(r, iReq), cell(r, iOpt) ? `Optional: ${cell(r, iOpt)}` : null].filter(Boolean).join(" | ") || null;
          await tx.query(
            `insert into content_type_guides (external_key, content_type, required_fields, caption_tips, design_notes, raw, updated_at)
             values ($1,$2,$3,$4,$5,$6::jsonb,now())`,
            [`guide:${i + 1}`, ct, req, cell(r, iCap), cell(r, iDes), JSON.stringify({ row: r })],
          );
          n++;
        }
        counts[name] = n;
      }
    }
  });

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  await setSetting(db, "social_calendar_sync", { ok: true, at: new Date().toISOString(), source, counts, total });
  return { counts, total };
}

export async function importWhatsAppGroupsWorkbook(db: Database, wb: XlsxWorkbook, source = "sheet") {
  await ensureSocialCalendars(db);
  const sh = wb.sheets.find((s) => s.name.trim().toLowerCase().includes("whatsapp")) ?? wb.sheets[0];
  if (!sh || !sh.rows.length) {
    await setSetting(db, "whatsapp_groups_sync", { ok: true, at: new Date().toISOString(), source, groups: 0, weeks: 0 });
    return { groups: 0, weeks: 0 };
  }

  // Heading row is the row containing "Whatsapp Group Name"
  const hIdx = sh.rows.findIndex((r) => r.some((c) => /whatsapp\s+group\s+name/i.test(c)));
  if (hIdx < 0) throw new Error("Could not find 'Whatsapp Group Name' heading row in WhatsApp sheet");

  const headers = sh.rows[hIdx];
  const hNorm = headers.map(normHeader);
  const iSn = hNorm.findIndex((x) => x === "s_no" || x === "sr_no" || x === "serial_no");
  const iName = hNorm.findIndex((x) => x.includes("whatsapp_group_name") || x === "group_name");
  const iLink = hNorm.findIndex((x) => x.includes("whatsapp_link") || x === "link");
  const iW1 = hNorm.indexOf("wk1") >= 0 ? hNorm.indexOf("wk1") : hNorm.indexOf("week_1");
  const iW2 = hNorm.indexOf("wk2") >= 0 ? hNorm.indexOf("wk2") : hNorm.indexOf("week_2");
  const iW3 = hNorm.indexOf("wk3") >= 0 ? hNorm.indexOf("wk3") : hNorm.indexOf("week_3");
  const iW4 = hNorm.indexOf("wk4") >= 0 ? hNorm.indexOf("wk4") : hNorm.indexOf("week_4");
  const iRules = hNorm.findIndex((x) => x === "any_rules" || x === "rules");

  // Ignore helper columns (Week 1 concat .. wk4 concat); only pick dated week columns starting after iRules (or any date header)
  const weekCols: { idx: number; label: string; date: string }[] = [];
  const startWeekIdx = Math.max(iRules + 1, iW4 + 1, 0);
  for (let idx = startWeekIdx; idx < headers.length; idx++) {
    const rawH = (headers[idx] ?? "").trim();
    if (/concat/i.test(rawH)) continue;
    const d = parseFlexDate(rawH);
    if (d) weekCols.push({ idx, label: formatWeekLabel(d), date: d });
  }

  let groups = 0;
  let weeks = 0;
  await db.transaction(async (tx) => {
    // Marks made in the app on dates the sheet has no column for (daily marks) would be lost when the sheet's
    // groups are replaced below, so keep them and put them back on the same group afterwards.
    const sheetLabels = weekCols.map((wc) => wc.label);
    const kept = await tx.query<{ external_key: string; name: string; week_label: string; week_date: string | null; status: string; notes: string | null; marked_at: string | null }>(
      `select g.external_key, lower(g.name) as name, w.week_label, w.week_date::text as week_date, w.status, w.notes, w.marked_at
         from whatsapp_group_weeks w join whatsapp_groups g on g.id = w.group_id
        where g.external_key is not null and not (w.week_label = any($1::text[]))`,
      [sheetLabels],
    );
    const keptByKey = new Map<string, typeof kept>();
    const keptByName = new Map<string, typeof kept>();
    for (const k of kept) {
      keptByKey.set(k.external_key, [...(keptByKey.get(k.external_key) ?? []), k]);
      keptByName.set(k.name, [...(keptByName.get(k.name) ?? []), k]);
    }
    const used = new Set<string>();
    await tx.query("delete from whatsapp_groups where external_key is not null");
    for (let i = hIdx + 1; i < sh.rows.length; i++) {
      const r = sh.rows[i];
      const name = cell(r, iName);
      const rawLink = cell(r, iLink);
      const serialNo = cleanSerial(cell(r, iSn));
      if (!name || /whatsapp\s+group\s+name/i.test(name)) continue;
      // Stop at the weekday summary table at the bottom ("Day" / "Count")
      if (name.toLowerCase() === "day" && rawLink?.toLowerCase() === "count") break;
      if (!serialNo && /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|total)$/i.test(name)) break;
      const link = rawLink && /^https?:\/\//i.test(rawLink) ? rawLink : null;
      const w1 = cell(r, iW1);
      const w2 = cell(r, iW2);
      const w3 = cell(r, iW3);
      const w4 = cell(r, iW4);
      const rules = cell(r, iRules);

      const weekVals = weekCols.map((wc) => (r[wc.idx] ?? "").trim());
      const allText = [name, rawLink ?? "", rules ?? "", ...weekVals].join(" ").toLowerCase();
      const isRemoved = /\bremoved\b/.test(allText);
      const adminOnly = /only\s+admins?\s+can\s+send|admin\s+only/.test(allText);
      const notes = [isRemoved ? "Removed" : null, adminOnly ? "Only admins can send" : null].filter(Boolean).join(" · ") || null;
      const extKey = `wa:${serialNo ?? i}:${i}:${name.toLowerCase().slice(0, 60)}`;

      const [g] = await tx.query<{ id: string }>(
        `insert into whatsapp_groups (
           external_key, serial_no, name, whatsapp_link, week1_day, week2_day, week3_day, week4_day,
           rules, is_removed, admin_only, notes, raw, updated_at
         ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,now())
         returning id`,
        [extKey, serialNo, name, link, w1, w2, w3, w4, rules, isRemoved, adminOnly, notes, JSON.stringify({ row: r })],
      );
      groups++;

      const restore = keptByKey.get(extKey) ?? keptByName.get(name.toLowerCase()) ?? [];
      for (const k of restore) {
        const tag = `${k.external_key}|${k.week_label}`;
        if (used.has(tag)) continue;
        used.add(tag);
        await tx.query(
          `insert into whatsapp_group_weeks (group_id, week_label, week_date, status, notes, marked_at, updated_at)
           values ($1,$2,$3,$4,$5,$6,now()) on conflict (group_id, week_label) do nothing`,
          [g.id, k.week_label, k.week_date, k.status, k.notes, k.marked_at],
        );
      }

      for (const wc of weekCols) {
        const status = (r[wc.idx] ?? "").trim();
        await tx.query(
          `insert into whatsapp_group_weeks (group_id, week_label, week_date, status, updated_at)
           values ($1,$2,$3,$4,now())
           on conflict (group_id, week_label) do update set
             week_date = excluded.week_date, status = excluded.status, updated_at = now()`,
          [g.id, wc.label, wc.date, status],
        );
        weeks++;
      }
    }
  });

  await setSetting(db, "whatsapp_groups_sync", { ok: true, at: new Date().toISOString(), source, groups, weeks });
  return { groups, weeks };
}

export type WhatsAppMarkCell = { group_id: string; week_label: string; week_date: string | null };

/** Put one mark on many tracker cells at once (one statement). Notes on the cells are kept. Returns cells written. */
export async function markWhatsAppCells(db: Database, cells: WhatsAppMarkCell[], status: string): Promise<number> {
  await ensureSocialCalendars(db);
  const seen = new Set<string>();
  const ids: string[] = [], labels: string[] = [], dates: string[] = [];
  for (const c of cells) {
    const k = `${c.group_id}|${c.week_label}`;
    if (seen.has(k)) continue;
    seen.add(k);
    ids.push(c.group_id); labels.push(c.week_label); dates.push(c.week_date ?? "");
  }
  if (!ids.length) return 0;
  const rows = await db.query<{ id: number }>(
    `insert into whatsapp_group_weeks (group_id, week_label, week_date, status, marked_at, updated_at)
     select g.id, c.label, nullif(c.d, '')::date, $4, case when $4 = '' then null else now() end, now()
       from unnest($1::text[], $2::text[], $3::text[]) as c(gid, label, d)
       join whatsapp_groups g on g.id::text = c.gid
     on conflict (group_id, week_label) do update set status = excluded.status, marked_at = excluded.marked_at, updated_at = now()
     returning id::int`,
    [ids, labels, dates, status],
  );
  return rows.length;
}

export async function fetchSheetXlsx(url: string): Promise<XlsxWorkbook> {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(45_000) });
  if (res.status === 401 || res.status === 403) {
    throw new Error("This Google Sheet is private (HTTP " + res.status + "). Upload the exported .xlsx file directly or configure a read-only export URL in Settings.");
  }
  if (!res.ok) throw new Error(`Failed to fetch sheet (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  if (ct.includes("text/html") || buf.subarray(0, 2).toString("utf8") !== "PK") {
    throw new Error("Google returned an HTML page instead of .xlsx. Upload the exported .xlsx file directly.");
  }
  return parseXlsxBuffer(buf);
}

export async function refreshContentCalendarFromSheet(db: Database) {
  const cfg = await getConfig(db);
  const wb = await fetchSheetXlsx(cfg.content_calendar_sheet_url);
  return importContentCalendarWorkbook(db, wb, "google_sheet");
}

export async function refreshWhatsAppGroupsFromSheet(db: Database) {
  const cfg = await getConfig(db);
  const wb = await fetchSheetXlsx(cfg.whatsapp_groups_sheet_url);
  return importWhatsAppGroupsWorkbook(db, wb, "google_sheet");
}

export async function getSocialSyncStatus(db: Database) {
  return {
    calendar: await getSetting(db, "social_calendar_sync", null),
    whatsapp: await getSetting(db, "whatsapp_groups_sync", null),
  };
}
