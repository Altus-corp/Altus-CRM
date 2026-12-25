import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { useInsets } from '@/hooks/use-insets';
import { useKeyboardSpace } from '@/hooks/use-keyboard-space';
import { useTheme } from '@/hooks/use-theme';
import type { IconName } from '@/lib/table';

// The PWA's bottom sheet (.win.sm on a phone, new look): 26px top corners, title, round close button, scrolling body.
export function Sheet({ title, onClose, children, footer, ownScroll }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; /** The children scroll themselves (a FlatList). */ ownScroll?: boolean }) {
  const theme = useTheme();
  const insets = useInsets();
  const { ref: keyboardRef, onLayout: onKeyboardLayout, open: typing, space } = useKeyboardSpace();
  // The navigation bar is behind the keyboard while that is open.
  const bottom = typing ? 0 : insets.bottom;
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View ref={keyboardRef} onLayout={onKeyboardLayout} collapsable={false} style={[styles.flex, { paddingBottom: space }]}>
        <View style={styles.wrap}>
          <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
          <View style={[styles.sheet, { backgroundColor: theme.card }]}>
            <View style={[styles.head, { borderBottomColor: theme.backgroundElement }]}>
              <ThemedText style={styles.title} numberOfLines={1}>{title}</ThemedText>
              <Pressable onPress={onClose} accessibilityLabel="Close" hitSlop={8} style={[styles.close, { backgroundColor: theme.backgroundElement }]}>
                <Ionicons name="close" size={20} color={theme.text} />
              </Pressable>
            </View>
            {ownScroll ? children : (
              <ScrollView style={styles.body} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: footer ? 0 : bottom }}>
                {children}
              </ScrollView>
            )}
            {!!footer && <View style={[styles.footer, { paddingBottom: bottom + 12, borderTopColor: theme.backgroundElement }]}>{footer}</View>}
          </View>
        </View>
      </View>
    </Modal>
  );
}

type RowProps = { label: string; hint?: string; icon?: IconName; trailing?: ReactNode; active?: boolean; onPress: () => void };
export function SheetRow({ label, hint, icon, trailing, active, onPress }: RowProps) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, { borderBottomColor: theme.backgroundElement, backgroundColor: pressed || active ? theme.cream : theme.card }]}>
      {icon && <Ionicons name={icon} size={19} color={active ? theme.accent : theme.ink2} />}
      {!!hint && <ThemedText style={styles.rowHint} themeColor="textSecondary">{hint}</ThemedText>}
      <ThemedText style={styles.rowLabel} themeColor="text" numberOfLines={1}>{label}</ThemedText>
      {typeof trailing === 'string' || typeof trailing === 'number' ? <ThemedText style={styles.rowHint} themeColor="textSecondary">{trailing}</ThemedText> : trailing}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(20,20,20,0.28)' },
  sheet: { maxHeight: '85%', borderTopLeftRadius: 26, borderTopRightRadius: 26, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1 },
  title: { flex: 1, fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.2 },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  body: { flexGrow: 0, flexShrink: 1 },
  footer: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, flexDirection: 'row', gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: 1 },
  rowLabel: { flex: 1, fontSize: 14.5, lineHeight: 20, fontWeight: '600' },
  rowHint: { fontSize: 13.5, lineHeight: 20 },
});
