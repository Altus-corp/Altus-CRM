
export type CsvRow = Record<string, string>;

export function csvRows(input: string, allowMissingLast = false): CsvRow[] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  function endField() {
    row.push(field);
    field = "";
    closedQuote = false;
  }
  function endRow() {
    endField();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  }
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += char;
      }
    } else if (char === '"' && !field && !closedQuote) {
      quoted = true;
    } else if (char === ",") {
      endField();
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      endRow();
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("Unclosed CSV field");
  if (field || row.length || closedQuote) endRow();
  const [raw, ...data] = rows;
  if (!raw) return [];
  // Tolerant: blank/duplicate headers get names, extra cells fold into the last column, missing cells are blank.
  const seen = new Map<string, number>();
  const header = raw.map((k, i) => { let key = k.trim() || `column_${i + 1}`; const n = seen.get(key) ?? 0; seen.set(key, n + 1); if (n) key = `${key}_${n + 1}`; return key; });
  return data.map((cells) => {
    if (cells.length > header.length) cells = [...cells.slice(0, header.length - 1), cells.slice(header.length - 1).join(",")];
    return Object.fromEntries(header.map((key, index) => [key, cells[index] ?? ""]));
  });
}

export function csvLine(row: (string | number | null | undefined)[]): string {
  return row.map((value) => {
    let text = String(value ?? "");
    if (/^[\p{C}\s]*[=+\-@]|^[\t\r\n＝＋－＠]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(",") + "\r\n";
}
