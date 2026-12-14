import "server-only";
import ExcelJS from "exceljs";

/**
 * Exports (A1 rule 7, R6, 04 §6 layer 4). Callers pass rows from the same service the
 * screen uses, so an export never has more rows or columns than the screen.
 */
export type ExportColumn<T> = { header: string; value: (row: T) => string | number | null };

function csvCell(v: string | number | null): string {
  if (v === null) return "";
  const s = String(v);
  // Neutralise spreadsheet formulas (CSV injection) and quote when needed.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function exportResponse<T>(
  format: "csv" | "xlsx",
  filename: string,
  columns: ExportColumn<T>[],
  rows: T[],
): Promise<Response> {
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "csv") {
    const lines = [
      columns.map((c) => csvCell(c.header)).join(","),
      ...rows.map((r) => columns.map((c) => csvCell(c.value(r))).join(",")),
    ];
    return new Response(`﻿${lines.join("\r\n")}`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}-${stamp}.csv"`,
      },
    });
  }
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(filename.slice(0, 31));
  sheet.columns = columns.map((c) => ({
    header: c.header,
    width: Math.max(10, c.header.length + 4),
  }));
  sheet.getRow(1).font = { bold: true };
  for (const r of rows) sheet.addRow(columns.map((c) => c.value(r)));
  const buffer = await book.xlsx.writeBuffer();
  return new Response(buffer as ArrayBuffer, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${filename}-${stamp}.xlsx"`,
    },
  });
}

/** One table in a multi-table export (Excel sheet, or a titled block in CSV). */
export type ExportSheet = {
  name: string;
  columns: { header: string }[];
  rows: (string | number | null)[][];
};

/** Typed builder: keeps the column/value pairing of `ExportColumn` for each sheet. */
export function sheet<T>(name: string, columns: ExportColumn<T>[], rows: T[]): ExportSheet {
  return {
    name,
    columns: columns.map((c) => ({ header: c.header })),
    rows: rows.map((r) => columns.map((c) => c.value(r))),
  };
}

const safeSheetName = (name: string) => name.replace(/[\/?*[\]:]/g, " ").slice(0, 31);

/** Several tables in one file: one sheet each in Excel, titled blocks in CSV. */
export async function workbookBytes(
  format: "csv" | "xlsx",
  sheets: ExportSheet[],
): Promise<{ body: Uint8Array | string; contentType: string; ext: string }> {
  if (format === "csv") {
    const blocks = sheets.map((s) =>
      [
        csvCell(s.name),
        s.columns.map((c) => csvCell(c.header)).join(","),
        ...s.rows.map((r) => r.map(csvCell).join(",")),
      ].join("\r\n"),
    );
    return {
      body: `﻿${blocks.join("\r\n\r\n")}`,
      contentType: "text/csv; charset=utf-8",
      ext: "csv",
    };
  }
  const book = new ExcelJS.Workbook();
  const used = new Set<string>();
  for (const s of sheets) {
    let name = safeSheetName(s.name);
    for (let i = 2; used.has(name); i += 1) name = `${safeSheetName(s.name).slice(0, 28)} ${i}`;
    used.add(name);
    const ws = book.addWorksheet(name);
    ws.columns = s.columns.map((c, i) => ({
      header: c.header,
      width: Math.min(
        48,
        Math.max(
          10,
          c.header.length + 2,
          ...s.rows.slice(0, 200).map((r) => String(r[i] ?? "").length + 2),
        ),
      ),
    }));
    ws.getRow(1).font = { bold: true };
    // Neutralise formulas in Excel too: values starting with = + - @ become plain text.
    for (const r of s.rows) {
      ws.addRow(r.map((v) => (typeof v === "string" && /^[=+\-@]/.test(v) ? `'${v}` : v)));
    }
  }
  const buffer = await book.xlsx.writeBuffer();
  return {
    body: new Uint8Array(buffer as ArrayBuffer),
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ext: "xlsx",
  };
}

export async function workbookResponse(
  format: "csv" | "xlsx",
  filename: string,
  sheets: ExportSheet[],
): Promise<Response> {
  const stamp = new Date().toISOString().slice(0, 10);
  const file = await workbookBytes(format, sheets);
  return new Response(file.body as BodyInit, {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${filename}-${stamp}.${file.ext}"`,
    },
  });
}
