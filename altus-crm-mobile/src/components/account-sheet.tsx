import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { EmailSettingsSheet, SignatureSheet } from '@/components/account-forms';
import { Avatar } from '@/components/avatar';
import { Sheet, SheetRow } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { fetchAmbassadorProfile, useServerData } from '@/lib/ambassador-workspace';
import { useAuth } from '@/lib/auth-context';
import { openSite } from '@/lib/open-link';
import { ROLE_LABELS } from '@/lib/roles';
import { isAmbassador } from '@/types/api';

/** The web's avatar menu: who is signed in, their settings and sign out. */
export function AccountSheet({ onClose }: { onClose: () => void }) {
  const theme = useTheme();
  const { user, logout } = useAuth();
  const roles = user?.roles ?? [];
  const [form, setForm] = useState<'signature' | 'email' | null>(null);
  // An ambassador's signed agreement, as in the web's profile menu: shown once a sales person has uploaded it.
  const { data: profile } = useServerData(fetchAmbassadorProfile, isAmbassador(roles));
  const agreement = profile?.agreementLink;
  const signOut = () =>
    Alert.alert('Sign out?', 'You will need your password to sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => { onClose(); void logout(); } },
    ]);

  if (form === 'signature') return <SignatureSheet onClose={() => setForm(null)} />;
  if (form === 'email') return <EmailSettingsSheet onClose={() => setForm(null)} />;
  return (
    <Sheet
      title="My account"
      onClose={onClose}
      footer={
        <Pressable onPress={signOut} style={({ pressed }) => [styles.signOut, { backgroundColor: pressed ? theme.accentDark : theme.accent }]}>
          <ThemedText style={styles.signOutText}>Sign out</ThemedText>
        </Pressable>
      }>
      <View style={[styles.person, { borderBottomColor: theme.border }]}>
        <Avatar name={user?.displayName ?? '—'} size={54} />
        <View style={styles.text}>
          <ThemedText style={styles.name}>{user?.displayName ?? '—'}</ThemedText>
          <ThemedText selectable style={styles.email} themeColor="textSecondary">{user?.email ?? ''}</ThemedText>
          <View style={styles.roles}>
            {roles.map((role) => (
              <View key={role} style={[styles.role, { backgroundColor: theme.accentTint }]}>
                <ThemedText style={styles.roleText} themeColor="accent">{ROLE_LABELS[role] ?? role.replace(/_/g, ' ')}</ThemedText>
              </View>
            ))}
          </View>
        </View>
      </View>
      {!!agreement && <SheetRow icon="document-text-outline" label="My Agreement" onPress={() => openSite(agreement)} />}
      {!isAmbassador(roles) && (
        <>
          <SheetRow icon="create-outline" label="My signature" onPress={() => setForm('signature')} />
          <SheetRow icon="mail-outline" label="My email (SMTP)" onPress={() => setForm('email')} />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: 'row', gap: 14, padding: 16, borderBottomWidth: 1 },
  text: { flex: 1, gap: 2 },
  name: { fontSize: 17, lineHeight: 23, fontWeight: '700' },
  email: { fontSize: 13.5, lineHeight: 19 },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  role: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  roleText: { fontSize: 12, lineHeight: 17, fontWeight: '700' },
  signOut: { flex: 1, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  signOutText: { color: '#fff', fontSize: 15, lineHeight: 20, fontWeight: '700' },
});
