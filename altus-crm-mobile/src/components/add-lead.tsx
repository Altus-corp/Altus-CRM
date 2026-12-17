import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { Sheet, SheetRow } from '@/components/sheet';
import { useTheme } from '@/hooks/use-theme';
import { bulkUploadOnWeb } from '@/lib/web-window';

/** Space a scrolling page leaves at its end, so that the button never covers the last line. */
export const ADD_LEAD_SPACE = 88;

/** The red + of every page. Put it last in the view that holds the page's content. */
export function AddLeadButton() {
  const theme = useTheme();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const go = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel="Add lead" style={({ pressed }) => [styles.fab, { backgroundColor: pressed ? theme.accentDark : theme.accent }]}>
        <Ionicons name="add" size={26} color="#fff" />
      </Pressable>
      {open && (
        <Sheet title="Add lead" onClose={() => setOpen(false)}>
          <SheetRow icon="create-outline" label="Enter details manually" onPress={go(() => router.push('/new-lead'))} />
          <SheetRow icon="cloud-upload-outline" label="Bulk lead upload" onPress={go(bulkUploadOnWeb)} />
          <SheetRow icon="card-outline" label="Upload visiting card" onPress={go(() => router.push({ pathname: '/new-lead', params: { from: 'card' } }))} />
        </Sheet>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  fab: { position: 'absolute', right: 16, bottom: 16, width: 54, height: 54, borderRadius: 16, alignItems: 'center', justifyContent: 'center', elevation: 6, shadowColor: '#C8102E', shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 6 } },
});
