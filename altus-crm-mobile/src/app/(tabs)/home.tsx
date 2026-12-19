import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { DASH_LISTS, Dashboard } from '@/components/dashboards';
import { LeadPage } from '@/components/lead-page';
import { SalesPersonCard } from '@/components/my-ambassador';
import { SectionNav } from '@/components/section-nav';
import { AMBASSADOR_DASHBOARDS, DASHBOARDS } from '@/lib/dashboards';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { isLive } from '@/lib/table';
import { isAmbassador } from '@/types/api';

const list = DASH_LISTS['my-day'];
const FIELDS = ['company', 'stage', 'bucket', 'resolution', 'owner', 'lastCalledAt', 'nextFollowUp'];
const AMBASSADOR_FIELDS = ['company', 'product', 'stage', 'resolution', 'lastCalledAt', 'nextFollowUp'];

// The PWA's home: Dashboards → My Day. Tiles and the focus-score call list.
// An ambassador lands on their Overview instead, as on the web, with their own leads below it.
export default function HomeScreen() {
  const { leads } = useData();
  const { user } = useAuth();
  if (isAmbassador(user?.roles ?? [])) {
    return (
      <View style={styles.flex}>
        <AppHeader module="dashboards" />
        <LeadPage
          pid="amb-overview"
          fields={AMBASSADOR_FIELDS}
          rows={leads ?? []}
          pick={isLive}
          sort={{ key: 'score', dir: -1 }}
          empty="No leads yet. Leads you add, or that a sales person tags you on, show up here."
          top={(rows) => (
            <>
              <SalesPersonCard />
              <Dashboard def={AMBASSADOR_DASHBOARDS[0]} leads={rows} />
            </>
          )}
        />
        <SectionNav module="dashboards" page="ambassador-overview" />
      </View>
    );
  }
  return (
    <View style={styles.flex}>
      <AppHeader module="dashboards" />
      <LeadPage pid="my-day" fields={FIELDS} rows={leads ?? []} pick={list?.pick} sort={list?.sort} empty={list?.empty} top={(rows) => <Dashboard def={DASHBOARDS[0]} leads={rows} />} />
      <SectionNav module="dashboards" page="my-day" />
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
