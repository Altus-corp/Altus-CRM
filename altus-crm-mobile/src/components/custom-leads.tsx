import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AddLeadButton } from '@/components/add-lead';
import { SmallButton } from '@/components/dash-ui';
import { LeadPage } from '@/components/lead-page';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useData } from '@/lib/data-context';
import { useSavedList } from '@/lib/prefs';
import { salesRows } from '@/lib/sections';
import { LEAD_FILTERS, leadKpis, productLabel } from '@/lib/table';

// The web's My Customized Leads: pick which leads, filters and KPI chips to see. Saved on this phone.
// Left out because a sales executive's login can't read them, or not all of them: Unassigned Leads and Ambassador Leads.
const SOURCES = [
  { page: 'leads', label: 'Lead Master', hint: 'Every active lead, same as My Leads' },
  { page: 'focus-leads', label: 'Focused Leads', hint: "Only today's focused leads" },
  { page: 'all', label: 'All products', hint: 'Every active lead, uncategorized included' },
  { page: 'uncategorized', label: 'Uncategorized', hint: 'Leads with no product yet' },
  { page: 'dnd', label: 'Do Not Call', hint: 'Lost / DND leads' },
];
const KPIS = leadKpis([]);

export function CustomLeads() {
  const theme = useTheme();
  const { loaded, leads, dash } = useData();
  const [[source], setSource] = useSavedList('altus:custom-leads-source');
  const [filters, setFilters] = useSavedList('altus:custom-leads-filters', ['created', 'product', 'bucket', 'resolution']);
  const [kpis, setKpis] = useSavedList('altus:custom-leads-kpis', KPIS.map((k) => k.key));
  const [open, setOpen] = useState(false);

  if (!loaded) return <LoadingView />;
  const sources = [
    ...SOURCES,
    ...(dash?.products ?? []).filter((p) => p.code !== 'UNCATEGORIZED').map((p) => ({ page: `product-${p.code}`, label: productLabel(p.code), hint: 'Only this product' })),
  ];
  const customize = <SmallButton icon="options-outline" label="Customize" onPress={() => setOpen(true)} />;
  return (
    <>
      {source ? (
        <LeadPage
          key={source}
          pid="custom-leads"
          rows={salesRows(source, leads ?? [])}
          filters={LEAD_FILTERS.filter((f) => filters.includes(f.key))}
          kpis={(rows) => leadKpis(rows).filter((k) => kpis.includes(k.key))}
          rememberFilters
          intro={
            <View style={styles.intro}>
              <ThemedText style={styles.showing} numberOfLines={1}>{`Showing: ${sources.find((s) => s.page === source)?.label ?? 'Leads'}`}</ThemedText>
              {customize}
            </View>
          }
        />
      ) : (
        <View style={styles.page}>
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <EmptyNotice text="Nothing set up yet. Choose which leads, filters and KPI chips you want on this page." />
            {customize}
          </View>
          <AddLeadButton />
        </View>
      )}
      {open && (
        <Sheet title="Customize" onClose={() => setOpen(false)}>
          <Heading>Data source</Heading>
          {sources.map((s) => (
            <SheetRow key={s.page} icon={s.page === source ? 'radio-button-on' : 'radio-button-off'} active={s.page === source} label={s.label} trailing={salesRows(s.page, leads ?? []).length} onPress={() => setSource([s.page])} />
          ))}
          <Heading>Filters</Heading>
          {LEAD_FILTERS.map((f) => <Toggle key={f.key} label={f.label} id={f.key} list={filters} onChange={setFilters} />)}
          <Heading>KPI chips</Heading>
          {KPIS.map((k) => <Toggle key={k.key} label={k.label} id={k.key} list={kpis} onChange={setKpis} />)}
          <ThemedText style={styles.note} themeColor="textSecondary">Choose the columns with the Columns button above the list.</ThemedText>
        </Sheet>
      )}
    </>
  );
}

const Heading = ({ children }: { children: string }) => <ThemedText style={styles.heading} themeColor="textSecondary">{children}</ThemedText>;
function Toggle({ id, label, list, onChange }: { id: string; label: string; list: string[]; onChange: (next: string[]) => void }) {
  const on = list.includes(id);
  return <SheetRow icon={on ? 'checkbox' : 'square-outline'} active={on} label={label} onPress={() => onChange(on ? list.filter((k) => k !== id) : [...list, id])} />;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  intro: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  showing: { flex: 1, fontSize: 14, lineHeight: 19, fontWeight: '700' },
  card: { margin: 8, paddingBottom: 24, borderWidth: 1, borderRadius: 16, alignItems: 'center', shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  heading: { fontSize: 12.5, lineHeight: 17, fontWeight: '700', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  note: { fontSize: 12.5, lineHeight: 18, padding: 16 },
});
