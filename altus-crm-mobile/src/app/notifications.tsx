import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { SmallButton } from '@/components/dash-ui';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useData } from '@/lib/data-context';
import { fdatetime } from '@/lib/format';

// The rep's latest CRM notifications. Tapping one marks it as read, here and in the web CRM.
export default function NotificationsScreen() {
  const theme = useTheme();
  const { loaded, notifications, refreshing, refresh, markRead } = useData();
  const [failed, setFailed] = useState(false);
  const unread = (notifications ?? []).filter((n) => !n.read).map((n) => n.id);
  const mark = async (ids: string[]) => setFailed(!(await markRead(ids)));
  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module="dashboards" title="Notifications" />
      {!loaded ? (
        <LoadingView />
      ) : (
        <FlatList
          data={notifications ?? []}
          keyExtractor={(n) => n.id}
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}
          ListHeaderComponent={
            unread.length || failed ? (
              <View style={styles.header}>
                {failed && <ErrorNotice message="Couldn't mark as read. Please try again." />}
                {unread.length > 0 && (
                  <View style={styles.row}>
                    <ThemedText style={[styles.title, styles.flex]}>{`${unread.length} unread`}</ThemedText>
                    <SmallButton icon="checkmark-done-outline" label="Mark all as read" onPress={() => void mark(unread)} />
                  </View>
                )}
              </View>
            ) : undefined
          }
          ListEmptyComponent={notifications === null ? <ErrorNotice message="Couldn't load your notifications." onRetry={() => void refresh()} /> : <EmptyNotice text="No notifications yet." />}
          renderItem={({ item }) => (
            <Pressable disabled={item.read} onPress={() => void mark([item.id])} accessibilityHint={item.read ? undefined : 'Marks it as read'} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, borderLeftColor: item.read ? theme.border : theme.accent }]}>
              <View style={styles.row}>
                <ThemedText style={[styles.title, styles.flex]}>{item.title}</ThemedText>
                {!item.read && <View style={[styles.dot, { backgroundColor: theme.accent }]} />}
              </View>
              {!!item.body && <ThemedText style={styles.text} themeColor="ink2">{item.body}</ThemedText>}
              <ThemedText style={styles.text} themeColor="faint">{fdatetime(item.createdAt)}</ThemedText>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, gap: 8, paddingBottom: 48 },
  header: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  card: { borderWidth: 1, borderLeftWidth: 3, borderRadius: 16, padding: 12, gap: 3, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  text: { fontSize: 12.5, lineHeight: 17 },
});
