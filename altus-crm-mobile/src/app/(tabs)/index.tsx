import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LeadPage } from '@/components/lead-page';
import { SectionNav } from '@/components/section-nav';
import { useData } from '@/lib/data-context';
import { salesRows } from '@/lib/sections';

export default function MyLeadsScreen() {
  const { leads } = useData();
  return (
    <View style={styles.flex}>
      <AppHeader module="sales" />
      <LeadPage pid="leads" rows={salesRows('leads', leads ?? [])} empty="No leads assigned to you yet." />
      <SectionNav module="sales" page="leads" />
    </View>
  );
}
const styles = StyleSheet.create({ flex: { flex: 1 } });
