import { Directory, File, Paths } from 'expo-file-system';
import * as MailComposer from 'expo-mail-composer';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Alert, Linking } from 'react-native';

import { fdate } from './format';
import type { LeadField } from './lead-fields';
import { toXlsx } from './xlsx';
import type { MyLeadRow } from '@/types/api';

// Export and share, as in the web's components/crm2/export.ts: Excel, PDF, print, email and WhatsApp.
export type Table = { title: string; head: string[]; rows: string[][] };
/** Part of a printed page: a heading, or a table. */
export type Section = { title: string } | { head?: string[]; rows: (string | number)[][] };

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// Same limit as the web: a longer PDF is slow to make and not readable.
const PDF_ROWS = 2000;
const PRINT_COLUMNS = 14;

/** The leads with the columns chosen on the page; name and number always come first. */
export function leadTable(title: string, leads: MyLeadRow[], fields: LeadField[], owner: string): Table {
  const columns = [
    { label: 'Lead', text: (l: MyLeadRow) => l.name || 'Unnamed lead' },
    { label: 'Cell number', text: (l: MyLeadRow) => l.phone },
    ...fields.filter((f) => f.key !== 'phone').map((f) => ({
      label: f.label,
      // On screen this one says "3 days ago", which means nothing in a file opened next week.
      text: f.key === 'owner' ? (l: MyLeadRow) => l.owner ?? owner : f.key === 'lastCalledAt' ? (l: MyLeadRow) => (l.lastCalledAt ? fdate(l.lastCalledAt) : 'Never') : f.text,
    })),
  ];
  return { title, head: columns.map((c) => c.label), rows: leads.map((l) => columns.map((c) => c.text(l))) };
}

export const summaryText = ({ title, rows }: Table) =>
  `*${title}* — ${rows.length} rows (Altus CRM, ${new Date().toLocaleDateString('en-IN')})\n` +
  rows.slice(0, 15).map((r, i) => `${i + 1}. ${r.slice(0, 5).map((v) => v || '—').join(' | ')}`).join('\n') +
  (rows.length > 15 ? `\n…and ${rows.length - 15} more` : '');

const esc = (value: string | number) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const STYLE = `body{font:11px Arial,sans-serif;margin:18px}h2{color:#C8102E;margin:0 0 4px}h3{margin:16px 0 5px;font-size:13px}.sub{color:#666;margin-bottom:10px}
table{border-collapse:collapse;width:100%;margin-bottom:8px}th{background:#C8102E;color:#fff;text-align:left;padding:5px}td{padding:4px 5px;border-bottom:1px solid #eee}
tr{page-break-inside:avoid}tr:nth-child(even) td{background:#fafafa}thead{display:table-header-group}@page{size:landscape;margin:12mm}`;

function tableHtml(head: string[] | undefined, rows: (string | number)[][]): string {
  const width = Math.max(head?.length ?? 0, ...rows.map((r) => r.length));
  // A sheet too wide for the paper continues in another table, with the first column repeated.
  if (head && width > PRINT_COLUMNS) {
    const part = (r: (string | number)[], from: number, to: number) => [r[0] ?? '', ...r.slice(from, to)];
    const parts = Array.from({ length: Math.ceil((width - 1) / (PRINT_COLUMNS - 1)) }, (_, i) => 1 + i * (PRINT_COLUMNS - 1));
    return parts.map((from) => tableHtml(part(head, from, from + PRINT_COLUMNS - 1).map(String), rows.map((r) => part(r, from, from + PRINT_COLUMNS - 1)))).join('');
  }
  return `<table>${head ? `<thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

export function pageHtml(title: string, sub: string, sections: Section[]) {
  const body = sections.map((s) => ('title' in s ? `<h3>${esc(s.title)}</h3>` : s.rows.length ? tableHtml(s.head, s.rows) : '')).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body><h2>${esc(title)}</h2><div class="sub">${esc(sub)}</div>${body}</body></html>`;
}
const stamp = () => `Altus CRM · ${new Date().toLocaleString('en-IN')}`;

function listHtml({ title, head, rows }: Table) {
  const count = rows.length > PDF_ROWS ? `first ${PDF_ROWS} of ${rows.length} rows. Use Excel for all of them` : `${rows.length} rows`;
  return pageHtml(title, `${stamp()} · ${count}`, [{ head, rows: rows.slice(0, PDF_ROWS) }]);
}

/** A file in the app's own cache, emptied on every export so that customer lists don't pile up on the phone. */
function exportFile(title: string, extension: string) {
  const folder = new Directory(Paths.cache, 'exports');
  if (folder.exists) folder.delete();
  folder.create({ intermediates: true });
  return new File(folder, `${title.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'Export'}.${extension}`);
}
async function excelFile({ title, head, rows }: Table) {
  const file = exportFile(title, 'xlsx');
  await file.write(toXlsx(title, head, rows));
  return file;
}
async function share(uri: string, mimeType: string, UTI: string) {
  if (!(await Sharing.isAvailableAsync())) throw new Error('This phone has no app to share files with.');
  await Sharing.shareAsync(uri, { mimeType, UTI });
}

export async function shareExcel(table: Table) {
  await share((await excelFile(table)).uri, XLSX_TYPE, 'org.openxmlformats.spreadsheetml.sheet');
}
export async function sharePdf(table: Table) {
  // Expo Go may not open the file the printer makes (it is outside the app's own folder), so take its contents.
  const { base64 } = await Print.printToFileAsync({ html: listHtml(table), base64: true });
  if (!base64) throw new Error('The PDF could not be made. Please try again.');
  const file = exportFile(table.title, 'pdf');
  await file.write(base64, { encoding: 'base64' });
  await share(file.uri, 'application/pdf', 'com.adobe.pdf');
}
export const printList = (table: Table) => printHtml(listHtml(table));
export const printSections = (title: string, sub: string, sections: Section[]) => printHtml(pageHtml(title, `${stamp()} · ${sub}`, sections));
export async function printHtml(html: string) {
  try {
    await Print.printAsync({ html });
  } catch (error) {
    // Closing the print screen counts as an error on iOS.
    if (!/did not complete|cancel/i.test(String(error))) throw error;
  }
}

/** Opens the phone's mail app with the Excel file attached. */
export async function emailList(table: Table) {
  if (!(await MailComposer.isAvailableAsync())) return shareExcel(table);
  const file = await excelFile(table);
  await MailComposer.composeAsync({ subject: `${table.title} — ${new Date().toLocaleDateString('en-IN')}`, body: summaryText(table).replace(/\*/g, ''), attachments: [file.uri] });
}

/** Opens WhatsApp with the text; without a number the person picks the chat. */
export const whatsappText = (text: string) => Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`);

/** Runs a share action and says so when it fails. */
export function attempt(action: () => Promise<unknown>) {
  action().catch((error: unknown) => Alert.alert("That didn't work", error instanceof Error ? error.message : 'Please try again.'));
}
