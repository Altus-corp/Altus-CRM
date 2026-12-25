import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { openSite } from '@/lib/open-link';
import { modulesWith } from '@/lib/sections';
import { workspaceOf } from '@/types/api';

// The PWA's .modgrid: three-across module tiles, the current one tinted red.
export function ModuleGrid({ current, onPicked }: { current?: string; onPicked?: () => void }) {
  const theme = useTheme();
  const router = useRouter();
  const { lmsUrl } = useData();
  const { user } = useAuth();
  return (
    <View style={styles.grid}>
      {modulesWith(lmsUrl, workspaceOf(user?.roles ?? []), user?.roles ?? []).map((m) => {
        const on = m.id === current;
        return (
          <Pressable
            key={m.id}
            disabled={m.soon}
            onPress={() => {
              onPicked?.();
              if (m.site) openSite(m.site);
              // Dashboards and Sales start on a tab screen: go back to it instead of opening a second copy.
              else if (typeof m.href === 'string') router.dismissTo(m.href);
              else if (m.href) router.navigate(m.href);
            }}
            style={[styles.tile, { borderColor: on ? theme.active : theme.border, backgroundColor: on ? theme.active : theme.card }]}>
            <Ionicons name={m.icon} size={22} color={on ? theme.activeText : theme.ink2} />
            <ThemedText style={styles.label} themeColor={on ? 'activeText' : 'ink2'} numberOfLines={1}>{m.label}</ThemedText>
            {m.soon && (
              <View style={[styles.soon, { backgroundColor: theme.backgroundElement }]}>
                <ThemedText style={styles.soonText} themeColor="textSecondary">SOON</ThemedText>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '31.5%', height: 76, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 4, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  soon: { position: 'absolute', top: 4, right: 4, borderRadius: 5, paddingHorizontal: 5 },
  soonText: { fontSize: 8, lineHeight: 13, fontWeight: '700' },
});
