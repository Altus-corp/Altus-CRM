import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { DashPanel, FrozenTable, Note, type GridRow } from '@/components/dash-ui';
import { KpiBar } from '@/components/filter-bar';
import { LeadListSheet } from '@/components/lead-card';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { useTheme } from '@/hooks/use-theme';
import { useData } from '@/lib/data-context';
import type { Kpi } from '@/lib/table';
import { allAmbassadors } from '@/lib/team-metrics';
import type { MyLeadRow } from '@/types/api';

type Row = ReturnType<typeof allAmbassadors>[number];

/** Ambassadors → All Ambassadors (AmbassadorTable in the web's pages.tsx; admin only): every ambassador's leads
 * and demos of the last 30 days, their leads in negotiation or closing, and their weekly targets. */
export function AllAmbassadors() {
  const theme = useTheme();
  const { loaded, leads, dash, error, refreshing, refresh } = useData();
  const [kpi, setKpi] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ title: string; leads: MyLeadRow[] } | null>(null);
  if (!loaded) return <LoadingView />;

  const rows = dash ? allAmbassadors(leads ?? [], dash).sort((a, b) => b.leads30 - a.leads30) : [];
  const kpis: Kpi<Row>[] = [
    { key: 'all', label: 'Ambassadors', tone: 'slate', count: rows.length },
    { key: 'none', label: 'No leads in 30 d', tone: 'rose', count: rows.filter((r) => !r.leads30).length, test: (r) => !r.leads30 },
    { key: 'hot', label: 'With hot leads', tone: 'mint', count: rows.filter((r) => r.hot.length).length, test: (r) => r.hot.length > 0 },
  ];
  const test = kpis.find((k) => k.key === kpi)?.test;
  const shown = test ? rows.filter(test) : rows;
  const open = (title: string, list: MyLeadRow[]) => (list.length ? () => setSheet({ title, leads: list }) : undefined);

  return (
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
      {!!error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <KpiBar kpis={kpis} active={kpi} onPick={setKpi} />
      <DashPanel icon="people-outline" tone="lav" title="All Ambassadors" sub={`${shown.length} ambassadors`}>
        {shown.length ? (
          <FrozenTable
            head="Ambassador"
            labelWidth={140}
            columnWidth={78}
            columns={['Leads (30 d)', 'Demos (30 d)', 'Leads in negotiation / closing', 'All leads', 'Target leads / wk', 'Target demos / wk']}
            rows={shown.map((r): GridRow => ({
              key: r.id,
              label: r.person,
              cells: [
                { value: r.leads30 }, { value: r.demos30 },
                { value: r.hot.length, onPress: open(`${r.person} · negotiation / closing`, r.hot) },
                { value: r.own.length, onPress: open(`Leads of ${r.person}`, r.own) },
                { value: r.targetLeads }, { value: r.targetDemos },
              ],
            }))}
          />
        ) : (
          <EmptyNotice text="No ambassadors here." />
        )}
        <Note>Leads count those an ambassador sent in and those a sales person tagged to them. Demos are meetings they held.</Note>
      </DashPanel>
      {sheet && <LeadListSheet {...sheet} onClose={() => setSheet(null)} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE } });
