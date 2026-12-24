import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { DASH_LISTS, Dashboard } from '@/components/dashboards';
import { LeadPage } from '@/components/lead-page';
import { SalesPersonCard } from '@/components/my-ambassador';
import { SectionNav } from '@/components/section-nav';
import { ADMIN_DASHBOARDS, AMBASSADOR_DASHBOARDS, DASHBOARDS } from '@/lib/dashboards';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { isLive } from '@/lib/table';
import { workspaceOf } from '@/types/api';

const list = DASH_LISTS['my-day'];
const hot = DASH_LISTS.hot;
const FIELDS = ['company', 'stage', 'bucket', 'resolution', 'owner', 'lastCalledAt', 'nextFollowUp'];
const AMBASSADOR_FIELDS = ['company', 'product', 'stage', 'resolution', 'lastCalledAt', 'nextFollowUp'];

// The PWA's home: Dashboards → My Day. Tiles and the focus-score call list.
// An ambassador lands on their Overview instead, as on the web, with their own leads below it.
export default function HomeScreen() {
  const { leads } = useData();
  const { user } = useAuth();
  const who = workspaceOf(user?.roles ?? []);
  if (who === 'ambassador') {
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
  // An admin lands on Focus Now · Hot Pipeline over the whole CRM, and a sales manager over their team's, as on the web.
  if (who === 'admin' || who === 'manager') {
    return (
      <View style={styles.flex}>
        <AppHeader module="dashboards" />
        <LeadPage pid="dash-hot" fields={FIELDS} rows={leads ?? []} pick={hot?.pick} group={hot?.group} sort={hot?.sort} empty={hot?.empty} top={(rows, state) => <Dashboard def={ADMIN_DASHBOARDS[0]} leads={rows} people={state.owner} />} />
        <SectionNav module="dashboards" page="hot" />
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
