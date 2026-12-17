import Ionicons from '@expo/vector-icons/Ionicons';
import * as Updates from 'expo-updates';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';

const CHECK_MS = 30 * 60_000;

/** Says when a new version has been downloaded. It is used at the next start anyway; this only offers it sooner. */
export function UpdateNotice() {
  // Off in Expo Go and in development.
  return Updates.isEnabled ? <Notice /> : null;
}

function Notice() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { isUpdatePending } = Updates.useUpdates();
  const [later, setLater] = useState(false);
  const checkedAt = useRef(0);

  // The app checks when it starts. Many people never close it, so also when they come back to it.
  useEffect(() => {
    checkedAt.current = Date.now();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || Date.now() - checkedAt.current < CHECK_MS) return;
      checkedAt.current = Date.now();
      Updates.checkForUpdateAsync()
        .then((found) => (found.isAvailable ? Updates.fetchUpdateAsync() : null))
        .catch(() => {}); // No connection: the next check will do.
    });
    return () => subscription.remove();
  }, []);

  if (!isUpdatePending || later) return null;
  return (
    <View style={[styles.card, { top: insets.top + 8, backgroundColor: theme.card, borderColor: theme.border }]}>
      <Ionicons name="sparkles-outline" size={20} color={theme.accent} />
      <ThemedText style={styles.text}>A new version is ready.</ThemedText>
      <Pressable onPress={() => setLater(true)} style={styles.button}>
        <ThemedText style={styles.label} themeColor="textSecondary">Later</ThemedText>
      </Pressable>
      <Pressable onPress={() => { Updates.reloadAsync().catch(() => setLater(true)); }} style={[styles.button, { backgroundColor: theme.accent }]}>
        <ThemedText style={[styles.label, styles.onAccent]}>Restart</ThemedText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 13, paddingLeft: 14, paddingRight: 8, paddingVertical: 8, elevation: 10, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  text: { flex: 1, fontSize: 14, lineHeight: 19, fontWeight: '700' },
  button: { borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
  label: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  onAccent: { color: '#fff' },
});
