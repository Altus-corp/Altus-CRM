import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { AddLeadButton } from '@/components/add-lead';
import { Ambassadors } from '@/components/ambassadors';
import { AppHeader } from '@/components/app-header';
import { CustomLeads } from '@/components/custom-leads';
import { LeadPage } from '@/components/lead-page';
import { JuniorsPage, SubmittedLeadsPage } from '@/components/my-ambassador';
import { UnassignedLeads } from '@/components/open-leads';
import { SectionNav } from '@/components/section-nav';
import { Templates } from '@/components/templates';
import { useTheme } from '@/hooks/use-theme';
import { useData } from '@/lib/data-context';
import { isAmbassadorPage, salesRows } from '@/lib/sections';

// The web's Sales pages that aren't a tab (Focused, Unassigned, Customized, Uncategorized, per product,
// Do Not Call, Message Templates) and the Ambassadors module.
export default function SalesListScreen() {
  const { page } = useLocalSearchParams<{ page: string }>();
  const theme = useTheme();
  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module={isAmbassadorPage(page) ? 'ambassadors' : 'sales'} />
      {page === 'juniors' ? (
        <JuniorsPage />
      ) : page === 'submitted-leads' ? (
        <SubmittedLeadsPage />
      ) : page === 'custom-leads' ? (
        <CustomLeads />
      ) : page === 'templates' ? (
        <View style={styles.flex}>
          <Templates />
          <AddLeadButton />
        </View>
      ) : page === 'unassigned' ? (
        <View style={styles.flex}>
          <UnassignedLeads />
          <AddLeadButton />
        </View>
      ) : isAmbassadorPage(page) ? (
        <Ambassadors key={page} page={page} />
      ) : (
        <Leads key={page} page={page} />
      )}
      <SectionNav key={`nav-${page}`} pushed module={isAmbassadorPage(page) ? 'ambassadors' : 'sales'} page={page} />
    </View>
  );
}

function Leads({ page }: { page: string }) {
  const { leads, dash } = useData();
  const stages = page.startsWith('product-') ? dash?.products.find((p) => p.code === page.slice(8))?.stages : undefined;
  return <LeadPage pid={page} rows={salesRows(page, leads ?? [])} group={page === 'dnd' ? 'resolution' : undefined} stages={stages} />;
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
