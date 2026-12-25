import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AccountSheet } from '@/components/account-sheet';
import { Avatar } from '@/components/avatar';
import { ModuleGrid } from '@/components/module-grid';
import { Sheet } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useInsets } from '@/hooks/use-insets';
import { CardShadow } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { MODULES, type ModuleId } from '@/lib/sections';
import { isAmbassador } from '@/types/api';

// The PWA's phone top bar (.m-top in the web's new look): cream frame, no border, module switcher, round tools, avatar.
// The sections are in SectionNav, at the bottom.
// Screens pushed on top of the tabs pass `title` to get a back arrow in place of the switcher.
export function AppHeader({ module, title }: { module: ModuleId; title?: string }) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useInsets();
  const { user } = useAuth();
  const { notifications } = useData();
  const [picking, setPicking] = useState(false);
  const [account, setAccount] = useState(false);
  const mod = MODULES.find((m) => m.id === module) ?? MODULES[0];
  const unread = (notifications ?? []).filter((n) => !n.read).length;

  return (
    <View style={{ backgroundColor: theme.background, paddingTop: insets.top }}>
      <View style={[styles.bar, { backgroundColor: theme.background }]}>
        {title ? (
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))} style={styles.module} hitSlop={8} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={20} color={theme.text} />
            <ThemedText style={styles.moduleText} numberOfLines={1}>{title}</ThemedText>
          </Pressable>
        ) : (
          <Pressable onPress={() => setPicking(true)} style={styles.module} hitSlop={8} accessibilityLabel="Change module">
            <Ionicons name={mod.icon} size={18} color={theme.accent} />
            <ThemedText style={styles.moduleText} numberOfLines={1}>{mod.label}</ThemedText>
            <Ionicons name="chevron-down" size={14} color={theme.textSecondary} />
          </Pressable>
        )}
        {!title && !isAmbassador(user?.roles ?? []) && (
          <Pressable onPress={() => router.push('/find-leads')} style={[styles.bell, CardShadow, { backgroundColor: theme.card }]} accessibilityLabel="Search all leads">
            <Ionicons name="search" size={18} color={theme.text} />
          </Pressable>
        )}
        <Pressable onPress={() => router.navigate('/notifications')} style={[styles.bell, CardShadow, { backgroundColor: theme.card }]} accessibilityLabel={`Notifications, ${unread} unread`}>
          <Ionicons name="notifications-outline" size={18} color={theme.text} />
          {unread > 0 && (
            <View style={[styles.badge, { backgroundColor: theme.highlight, borderColor: theme.background }]}>
              <ThemedText style={[styles.badgeText, { color: theme.highlightText }]}>{unread > 9 ? '9+' : unread}</ThemedText>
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
  bar: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, paddingVertical: 8 },
  module: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  moduleText: { fontSize: 16, lineHeight: 21, fontWeight: '700', letterSpacing: -0.2, flexShrink: 1 },
  bell: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -5, right: -5, minWidth: 18, height: 18, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  badgeText: { fontSize: 9.5, lineHeight: 13, fontWeight: '700' },
  modules: { padding: 12 },
});
