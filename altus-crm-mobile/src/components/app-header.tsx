import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountSheet } from '@/components/account-sheet';
import { Avatar } from '@/components/avatar';
import { ModuleGrid } from '@/components/module-grid';
import { Sheet } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { MODULES, type ModuleId } from '@/lib/sections';
import { isAmbassador } from '@/types/api';

// The PWA's phone top bar (.m-top): red status strip, module switcher, bell, avatar.
// The sections are in SectionNav, at the bottom.
// Screens pushed on top of the tabs pass `title` to get a back arrow in place of the switcher.
export function AppHeader({ module, title }: { module: ModuleId; title?: string }) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { notifications } = useData();
  const [picking, setPicking] = useState(false);
  const [account, setAccount] = useState(false);
  const mod = MODULES.find((m) => m.id === module) ?? MODULES[0];
  const unread = (notifications ?? []).filter((n) => !n.read).length;

  return (
    <View style={{ backgroundColor: theme.accent, paddingTop: insets.top }}>
      <View style={[styles.bar, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        {title ? (
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))} style={styles.module} hitSlop={8} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={20} color={theme.accent} />
            <ThemedText style={styles.moduleText} themeColor="accent" numberOfLines={1}>{title}</ThemedText>
          </Pressable>
        ) : (
          <Pressable onPress={() => setPicking(true)} style={styles.module} hitSlop={8} accessibilityLabel="Change module">
            <Ionicons name={mod.icon} size={18} color={theme.accent} />
            <ThemedText style={styles.moduleText} themeColor="accent" numberOfLines={1}>{mod.label}</ThemedText>
            <Ionicons name="chevron-down" size={14} color={theme.accent} />
          </Pressable>
        )}
        {!title && !isAmbassador(user?.roles ?? []) && (
          <Pressable onPress={() => router.push('/find-leads')} style={[styles.bell, { borderColor: theme.border }]} accessibilityLabel="Search all leads">
            <Ionicons name="search" size={18} color={theme.text} />
          </Pressable>
        )}
        <Pressable onPress={() => router.navigate('/notifications')} style={[styles.bell, { borderColor: theme.border }]} accessibilityLabel={`Notifications, ${unread} unread`}>
          <Ionicons name="notifications-outline" size={18} color={theme.text} />
          {unread > 0 && (
            <View style={[styles.badge, { backgroundColor: theme.accent }]}>
              <ThemedText style={styles.badgeText}>{unread > 9 ? '9+' : unread}</ThemedText>
            </View>
          )}
        </Pressable>
        <Pressable onPress={() => setAccount(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="My account">
          <Avatar name={user?.displayName ?? '—'} size={32} />
        </Pressable>
      </View>

      {account && <AccountSheet onClose={() => setAccount(false)} />}
      {picking && (
        <Sheet title="Modules" onClose={() => setPicking(false)}>
          <View style={styles.modules}>
            <ModuleGrid current={module} onPicked={() => setPicking(false)} />
          </View>
        </Sheet>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1 },
  module: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  moduleText: { fontSize: 15.5, lineHeight: 21, fontWeight: '700', flexShrink: 1 },
  bell: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -5, right: -5, minWidth: 17, height: 17, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  badgeText: { color: '#fff', fontSize: 10, lineHeight: 13, fontWeight: '700' },
  modules: { padding: 12 },
});
