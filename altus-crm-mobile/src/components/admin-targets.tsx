import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { DashPanel, FrozenTable, Note, type GridRow } from '@/components/dash-ui';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { TargetEditor } from '@/components/target-editor';
import { useTheme } from '@/hooks/use-theme';
import { useData } from '@/lib/data-context';
import { defaultTargets } from '@/lib/extras';
import { ACTIVITY_TARGET_GROUPS } from '@/lib/metrics';

// Admin Panel → Targets Setup (TargetsSetup in the web's components/crm2/pages.tsx): every sales person and
// ambassador with their weekly targets, grouped by Sales / Ambassador. Tap a person to set their targets.

const SALES_ROLES = ['sales_executive', 'sales_manager', 'consultant'];

export function AdminTargets() {
  const theme = useTheme();
  const { loaded, dash, error, refreshing, refresh } = useData();
  const [editing, setEditing] = useState<string | null>(null);
  if (!loaded) return <LoadingView />;

  const people = (dash?.people ?? []).filter((p) => p.roles.some((r) => SALES_ROLES.includes(r) || r === 'ambassador'));
  const rows = people
    .map((p) => {
      const t = dash?.targetsBy?.[p.id] ?? defaultTargets();
      const ambassador = p.roles.includes('ambassador');
      return { id: p.id, person: p.name, ambassador, refOrLeads: ambassador ? t.leads : t.references, calls: t.callsPerDay, activity: ACTIVITY_TARGET_GROUPS.map((g) => t.activity[g.key] ?? 0) };
    })
    .sort((a, b) => a.person.localeCompare(b.person));
  const group = (title: string, list: typeof rows): GridRow[] =>
    list.length
      ? [
          { key: title, label: `${title} (${list.length})`, heading: true, cells: [] },
          ...list.map((r): GridRow => ({
            key: r.id,
            label: r.person,
            cells: [r.refOrLeads, r.calls, ...r.activity].map((value) => ({ value, onPress: () => setEditing(r.id) })),
          })),
        ]
      : [];

  return (
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
      {!!error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <DashPanel icon="flag-outline" tone="peach" title="Weekly targets" sub={`${rows.length} people`}>
        {rows.length ? (
          <FrozenTable
            head="Person"
            labelWidth={150}
            columnWidth={96}
            columns={['References / Leads added per week', 'Calls per day', ...ACTIVITY_TARGET_GROUPS.map((g) => `${g.label} per week`)]}
            rows={[...group('Sales', rows.filter((r) => !r.ambassador)), ...group('Ambassador', rows.filter((r) => r.ambassador))]}
          />
        ) : (
          <EmptyNotice text="No sales people or ambassadors yet." />
        )}
        <Note>Tap a number to set that person&apos;s targets. References for the sales team, leads added for ambassadors.</Note>
      </DashPanel>
      {editing && <TargetEditor users={[editing]} onClose={() => setEditing(null)} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE } });
