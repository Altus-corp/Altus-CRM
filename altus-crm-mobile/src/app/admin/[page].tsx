import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { AdminMarketplace } from '@/components/admin-marketplace';
import { AdminReporting } from '@/components/admin-reporting';
import { AdminTargets } from '@/components/admin-targets';
import { AdminTeams } from '@/components/admin-teams';
import { AdminUsers } from '@/components/admin-users';
import { AppHeader } from '@/components/app-header';
import { SectionNav } from '@/components/section-nav';
import { EmptyNotice } from '@/components/states';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { isAdmin } from '@/types/api';

// The web's Admin Panel module (admin only): Targets Setup, Users, Teams, CRM Marketplace · API and Reporting Setup.
const PAGES = ['users', 'teams', 'marketplace', 'reporting'];

export default function AdminPanelScreen() {
  const { page } = useLocalSearchParams<{ page: string }>();
  const theme = useTheme();
  const { user } = useAuth();
  const admin = isAdmin(user?.roles ?? []);
  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module="admin" />
      <View style={styles.flex}>
        {!admin ? <EmptyNotice text="Only an admin can open the Admin Panel." /> : page === 'users' ? <AdminUsers /> : page === 'teams' ? <AdminTeams />
          : page === 'marketplace' ? <AdminMarketplace /> : page === 'reporting' ? <AdminReporting /> : <AdminTargets />}
      </View>
      {admin && <SectionNav key={`nav-${page}`} pushed module="admin" page={PAGES.includes(page) ? page : 'setup-targets'} />}
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
