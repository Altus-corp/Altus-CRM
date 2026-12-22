import { inflateRawSync } from "node:zlib";

export type XlsxSheet = { name: string; rows: string[][] };
export type XlsxWorkbook = { sheets: XlsxSheet[] };

function unzipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("Invalid XLSX file (missing EOCD)");

  const total = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.toString("utf8", ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) entries.set(name, raw);
    else if (method === 8) entries.set(name, inflateRawSync(raw));
  }
  return entries;
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}=["']([^"']*)["']`).exec(tag);
  return m ? decodeXml(m[1]) : null;
}

function colIndex(ref: string): number {
  const m = /^([A-Z]+)/.exec(ref);
  if (!m) return 0;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml))) {
    const parts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(m[1]))) parts.push(decodeXml(tm[1]));
    out.push(parts.join(""));
  }
  return out;
}

function parseSheetXml(xml: string, ss: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml))) {
    const row: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[1]))) {
      const attrs = cm[1];
      const inner = cm[2] ?? "";
      if (!inner) continue;
      const ref = attr(attrs, "r") ?? "";
      const t = attr(attrs, "t") ?? "";
      const idx = ref ? colIndex(ref) : row.length;
      let val = "";
      if (t === "inlineStr") {
        const parts: string[] = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(inner))) parts.push(decodeXml(tm[1]));
        val = parts.join("");
      } else {
        const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        const raw = vm ? decodeXml(vm[1]) : "";
        if (t === "s") val = ss[Number(raw)] ?? "";
        else if (t === "b") val = raw === "1" ? "TRUE" : "FALSE";
        else val = raw;
      }
      row[idx] = val;
    }
    const normalized = Array.from(row, (x) => (x ?? "").trim());
    if (normalized.some((x) => x !== "")) rows.push(normalized);
  }
  return rows;
}

export function excelSerialToIsoDate(serial: string): string | null {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 20000 || n > 90000) return null;
  // Excel epoch: 1899-12-30
  const ms = Math.round((n - 25569) * 86400 * 1000);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function parseXlsxBuffer(buf: Buffer): XlsxWorkbook {
  const entries = unzipEntries(buf);
  const wbXml = entries.get("xl/workbook.xml")?.toString("utf8");
  const relsXml = entries.get("xl/_rels/workbook.xml.rels")?.toString("utf8");
  if (!wbXml || !relsXml) throw new Error("Invalid XLSX workbook structure");

  const rels = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*)\/>/g;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(relsXml))) {
    const id = attr(rm[1], "Id");
    const target = attr(rm[1], "Target");
    if (id && target) rels.set(id, target.replace(/^\/+/, ""));
  }

  const ss = parseSharedStrings(entries.get("xl/sharedStrings.xml")?.toString("utf8"));
  const sheets: XlsxSheet[] = [];
  const shRe = /<sheet\b([^>]*)\/>/g;
  let sm: RegExpExecArray | null;
  while ((sm = shRe.exec(wbXml))) {
    const name = attr(sm[1], "name");
    const rid = attr(sm[1], "r:id");
    if (!name || !rid) continue;
    const target = rels.get(rid);
    if (!target) continue;
    const path = target.startsWith("xl/") ? target : `xl/${target}`;
    const xml = entries.get(path)?.toString("utf8");
    if (!xml) continue;
    sheets.push({ name, rows: parseSheetXml(xml, ss) });
  }
  return { sheets };
}
