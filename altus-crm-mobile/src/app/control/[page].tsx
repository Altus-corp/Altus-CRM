import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { ControlColours } from '@/components/control-colours';
import { ControlLeadConfig } from '@/components/control-leadcfg';
import { ControlBuckets, ControlHygiene, ControlLms, ControlSmtp } from '@/components/control-settings';
import { ControlColumns, ControlDropdowns, ControlProducts } from '@/components/control-structure';
import { SectionNav } from '@/components/section-nav';
import { EmptyNotice } from '@/components/states';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { isAdmin } from '@/types/api';

// The web's Control Panel module (admin only): Stage Buckets, Hygiene Rules, Colour Legend, Lead Configuration,
// Columns, Products, Dropdowns, Email (SMTP) and LMS Access.
const PAGES: Record<string, () => React.JSX.Element> = {
  buckets: ControlBuckets, hygiene: ControlHygiene, colours: ControlColours, leadcfg: ControlLeadConfig, columns: ControlColumns,
  products: ControlProducts, dropdowns: ControlDropdowns, smtp: ControlSmtp, lms: ControlLms,
};

export default function ControlPanelScreen() {
  const { page } = useLocalSearchParams<{ page: string }>();
  const theme = useTheme();
  const { user } = useAuth();
  const admin = isAdmin(user?.roles ?? []);
  const key = page in PAGES ? page : 'buckets';
  const Shown = PAGES[key];
  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module="control" />
      <View style={styles.flex}>{admin ? <Shown key={key} /> : <EmptyNotice text="Only an admin can open the Control Panel." />}</View>
      {admin && <SectionNav key={`nav-${key}`} pushed module="control" page={`ctrl-${key}`} />}
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
