import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useTheme } from '@/hooks/use-theme';
import { Radius, Spacing } from '@/constants/theme';

export function LoadingView() {
  const theme = useTheme();
  return (
    <ThemedView style={styles.center}>
      <ActivityIndicator color={theme.accent} />
    </ThemedView>
  );
}

/** Inline error banner. Previously loaded data stays on screen underneath it. */
export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const theme = useTheme();
  return (
    <ThemedView style={[styles.error, { backgroundColor: theme.accentTint, borderColor: theme.accentTint2 }]}>
      <ThemedText type="small" themeColor="accentDark" style={styles.errorText}>
        {message}
      </ThemedText>
      {onRetry && (
        <Pressable onPress={onRetry} hitSlop={8}>
          <ThemedText type="smallBold" themeColor="accent">
            Retry
          </ThemedText>
        </Pressable>
      )}
    </ThemedView>
  );
}

export function EmptyNotice({ text, actionLabel, onAction }: { text: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <ThemedView style={styles.empty}>
      <ThemedText themeColor="textSecondary" style={styles.emptyText}>
        {text}
      </ThemedText>
      {actionLabel && onAction && (
        <Pressable onPress={onAction} hitSlop={8}>
          <ThemedText type="smallBold" themeColor="accent">
            {actionLabel}
          </ThemedText>
        </Pressable>
      )}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  error: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginHorizontal: Spacing.three, marginTop: Spacing.two, paddingHorizontal: Spacing.two, paddingVertical: Spacing.two, borderRadius: Radius.small, borderWidth: 1 },
  errorText: { flex: 1, fontWeight: '600' },
  empty: { alignItems: 'center', gap: Spacing.two, padding: Spacing.five, backgroundColor: 'transparent' },
  emptyText: { textAlign: 'center' },
});
