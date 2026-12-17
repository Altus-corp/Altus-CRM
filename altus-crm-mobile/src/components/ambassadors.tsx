import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AmbassadorLeadsSheet, AmbassadorSheet } from '@/components/ambassador-forms';
import { Note, SmallButton } from '@/components/dash-ui';
import { LeadPage } from '@/components/lead-page';
import { ErrorNotice } from '@/components/states';
import { useData } from '@/lib/data-context';
import { DEFAULT_FIELDS } from '@/lib/lead-fields';
import { normResolution } from '@/lib/metrics';
import { salesRows } from '@/lib/sections';
import { LEAD_FILTERS, accountLabel, type FilterDef, type Kpi } from '@/lib/table';
import type { ToneName } from '@/constants/theme';
import type { MyLeadRow } from '@/types/api';

// The web's Ambassadors module (components/crm2/pages.tsx) for a sales executive.

const kpisOf = (allLabel: string, items: [key: string, label: string, tone: ToneName, test: (l: MyLeadRow) => boolean][]) => (rows: MyLeadRow[]): Kpi<MyLeadRow>[] => [
  { key: 'all', label: allLabel, tone: 'slate', count: rows.length },
  ...items.map(([key, label, tone, test]) => ({ key, label, tone, test, count: rows.filter(test).length })),
];
const hasOutcome = (name: string) => (l: MyLeadRow) => !!l.resolution && normResolution(l.resolution) === normResolution(name);

const DASHBOARD_KPIS = kpisOf('All Ambassadors', [
  ['signed', 'Agreement Signed/ Waived', 'mint', hasOutcome('Agreement Signed/ Waived')],
  ['pitched', 'Pitched', 'aqua', hasOutcome('Pitched')],
]);
const ACCOUNT_KPIS = kpisOf('Ambassadors', [
  ['none', 'No account yet', 'rose', (l) => l.hasAccount === false],
  ['has', 'Has account', 'mint', (l) => l.hasAccount === true],
]);
const ACCOUNT_FILTERS: FilterDef<MyLeadRow>[] = [...LEAD_FILTERS, { key: 'account', label: 'Account', icon: 'key-outline', get: accountLabel }];
const ACCOUNT_FIELDS = [...DEFAULT_FIELDS, 'account'];

export function Ambassadors({ page }: { page: string }) {
  const { leads, dash, refresh } = useData();
  const [form, setForm] = useState<'record' | 'account' | 'leads' | null>(null);
  const rows = salesRows(page, leads ?? []);
  // Account status and ambassador links come with the lead details; without them these pages would be wrong, not empty.
  const missing = dash?.failed.includes('lead details') && <ErrorNotice message="Couldn't load the ambassador details. Account status and ambassador leads may be missing." onRetry={() => void refresh()} />;
  const addButtons = (
    <View style={styles.row}>
      {(form === 'record' || form === 'account') && <AmbassadorSheet kind={form} onClose={() => setForm(null)} />}
      <SmallButton icon="person-add-outline" label="Add Ambassador" onPress={() => setForm('record')} />
      <SmallButton icon="key-outline" label="Create account" onPress={() => setForm('account')} />
    </View>
  );

  if (page === 'amb-dashboard') {
    // Found by its label: custom column keys end in a random suffix.
    const demo = dash?.columns.find((c) => normResolution(c.label) === 'demogiven');
    const filters: FilterDef<MyLeadRow>[] = demo ? [{ key: 'demo', label: 'Demo Given', icon: 'videocam-outline', get: (l) => l.custom?.[demo.key] || 'Not set' }] : [];
    return <LeadPage pid={page} rows={rows} filters={filters} kpis={DASHBOARD_KPIS} intro={missing} empty="No ambassadors yet." />;
  }
  if (page === 'amb-accounts') {
    return <LeadPage pid={page} rows={rows} filters={ACCOUNT_FILTERS} kpis={ACCOUNT_KPIS} fields={ACCOUNT_FIELDS} intro={<>{missing}{addButtons}</>} empty="No ambassadors yet." />;
  }
  if (page === 'amb-leads') {
    return (
      <LeadPage
        pid={page}
        rows={rows}
        empty="None of your leads came from an ambassador."
        intro={
          <>
            {missing}
            <Note>Your own leads that are linked to an ambassador. See all also shows your ambassadors&apos; leads that are assigned to other people, and the ambassador&apos;s name.</Note>
            <View style={styles.row}>
              <SmallButton icon="list-outline" label="See all" onPress={() => setForm('leads')} />
            </View>
            {form === 'leads' && <AmbassadorLeadsSheet onClose={() => setForm(null)} />}
          </>
        }
      />
    );
  }
  return <LeadPage pid={page} rows={rows} intro={<>{missing}{addButtons}</>} empty="No ambassadors yet." />;
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } });
