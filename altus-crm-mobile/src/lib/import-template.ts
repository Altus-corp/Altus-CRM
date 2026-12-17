import type { Table } from './export';
import type { DashboardData } from '@/types/api';

const HEAD = ['First Name', 'Last Name', 'Cell Number', 'Lead Type', 'Sales Person', 'Product', ...[1, 2, 3, 4, 5].map((n) => `Additional Product ${n}`)];
const plain = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Already among the fixed columns, under another name.
const TAKEN = ['first_name', 'first', 'name', 'lead_name', 'last_name', 'last', 'phone', 'phone_number', 'lead_type', 'lead_database', 'assigned_to', 'sales_person', 'product', 'product_code', 'stage'];

/** The web's import template: the same columns in the same order, with one example row. */
export function importTemplate(columns: DashboardData['columns']): Table {
  const fixed = HEAD.map(plain);
  const rest = columns.filter((c) => !c.computedFrom.length && !TAKEN.includes(c.key) && c.source !== 'stage' && !fixed.includes(plain(c.label)));
  const example = ['Ananya', 'Sharma', '9876543210', 'Database Leads', '', 'PSO', '', '', '', '', ''];
  return { title: 'Leads import template', head: [...HEAD, ...rest.map((c) => c.label)], rows: [[...example, ...rest.map(() => '')]] };
}
