import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { DASH_LISTS, Dashboard } from '@/components/dashboards';
import { LeadPage } from '@/components/lead-page';
import { SectionNav } from '@/components/section-nav';
import { DASHBOARDS } from '@/lib/dashboards';
import { useData } from '@/lib/data-context';

const list = DASH_LISTS['my-day'];
const FIELDS = ['company', 'stage', 'bucket', 'resolution', 'owner', 'lastCalledAt', 'nextFollowUp'];

// The PWA's home: Dashboards → My Day. Tiles and the focus-score call list.
export default function HomeScreen() {
  const { leads } = useData();
  return (
    <View style={styles.flex}>
      <AppHeader module="dashboards" />
      <LeadPage pid="my-day" fields={FIELDS} rows={leads ?? []} pick={list?.pick} sort={list?.sort} empty={list?.empty} top={(rows) => <Dashboard def={DASHBOARDS[0]} leads={rows} />} />
      <SectionNav module="dashboards" page="my-day" />
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
