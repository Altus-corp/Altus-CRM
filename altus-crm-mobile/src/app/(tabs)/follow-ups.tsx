import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LeadPage } from '@/components/lead-page';
import { SectionNav } from '@/components/section-nav';
import { useData } from '@/lib/data-context';
import { salesRows } from '@/lib/sections';

export default function FollowUpsScreen() {
  const { leads } = useData();
  return (
    <View style={styles.flex}>
      <AppHeader module="sales" />
      <LeadPage pid="follow-ups" rows={salesRows('follow-ups', leads ?? [])} group="nextFollowUp" sort={{ key: 'nextFollowUp', dir: 1 }} empty="No follow-ups scheduled." />
      <SectionNav module="sales" page="follow-ups" />
    </View>
  );
}
const styles = StyleSheet.create({ flex: { flex: 1 } });
