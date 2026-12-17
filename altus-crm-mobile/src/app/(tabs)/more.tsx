import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { ModuleGrid } from '@/components/module-grid';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Avatar } from '@/components/avatar';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { ROLE_LABELS } from '@/lib/roles';
import { CardShadow, Radius, Spacing } from '@/constants/theme';

export default function MoreScreen() {
  const { user, logout } = useAuth();
  const theme = useTheme();

  return (
    <View style={[styles.safe, { backgroundColor: theme.background }]}>
      <AppHeader module="dashboards" />
      <ScrollView contentContainerStyle={styles.container}>
        <ThemedText type="title" style={styles.title}>
          Modules
        </ThemedText>
        <ModuleGrid />
        <ThemedText type="title" style={[styles.title, styles.account]}>
          Account
        </ThemedText>

        <ThemedView style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }, CardShadow]}>
          <ThemedView style={styles.person} type="card">
            <Avatar name={user?.displayName ?? '—'} size={48} />
            <ThemedView style={styles.personText} type="card">
              <ThemedText type="smallBold">{user?.displayName ?? '—'}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {user?.email ?? ''}
              </ThemedText>
            </ThemedView>
          </ThemedView>
          {!!user?.roles?.length && (
            <ThemedView style={[styles.rolesRow, { borderTopColor: theme.border }]} type="card">
              {user.roles.map((role) => (
                <ThemedView key={role} style={[styles.roleChip, { backgroundColor: theme.backgroundElement }]}>
                  <ThemedText type="small" themeColor="ink2">
                    {ROLE_LABELS[role] ?? role}
                  </ThemedText>
                </ThemedView>
              ))}
            </ThemedView>
          )}
        </ThemedView>

        <Pressable onPress={() => void logout()} style={[styles.button, { borderColor: theme.accent }]}>
          <ThemedText themeColor="accent" style={styles.buttonText}>
            Sign out
          </ThemedText>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  container: { padding: 12, paddingBottom: Spacing.five },
  title: { fontSize: 18, lineHeight: 24, fontWeight: '500', marginBottom: Spacing.two },
  account: { marginTop: Spacing.four },
  card: { borderWidth: 1, borderRadius: Radius.card, overflow: 'hidden' },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.three },
  personText: { gap: 2, flexShrink: 1 },
  rolesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one, padding: Spacing.three, borderTopWidth: StyleSheet.hairlineWidth },
  roleChip: { paddingHorizontal: Spacing.two, paddingVertical: 4, borderRadius: Radius.small },
  button: {
    marginTop: Spacing.four,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: Radius.small,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
  },
  buttonText: { fontWeight: '700' },
});
