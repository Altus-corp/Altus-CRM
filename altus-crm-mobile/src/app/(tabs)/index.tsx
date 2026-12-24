import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LeadPage } from '@/components/lead-page';
import { SectionNav } from '@/components/section-nav';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { salesRows } from '@/lib/sections';
import { isAdmin, isAmbassador, isManager } from '@/types/api';

export default function MyLeadsScreen() {
  const { leads } = useData();
  const { user } = useAuth();
  const roles = user?.roles ?? [];
  const empty = isAdmin(roles)
    ? 'No leads in the CRM yet.'
    : isAmbassador(roles)
      ? 'No leads yet. Leads you add, or that a sales person tags you on, show up here.'
      : isManager(roles)
        ? 'No leads assigned to you or your team yet.'
        : 'No leads assigned to you yet.';
  return (
    <View style={styles.flex}>
      <AppHeader module="sales" />
      <LeadPage pid="leads" rows={salesRows('leads', leads ?? [])} empty={empty} />
      <SectionNav module="sales" page="leads" />
    </View>
  );
}
const styles = StyleSheet.create({ flex: { flex: 1 } });
