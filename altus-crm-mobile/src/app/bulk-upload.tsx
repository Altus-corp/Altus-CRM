import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { SmallButton, Tiles } from '@/components/dash-ui';
import { ErrorNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useInsets } from '@/hooks/use-insets';
import { useTheme } from '@/hooks/use-theme';
import { SHEET_TYPES, importLeads, pickFile, type Picked } from '@/lib/crm-actions';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { attempt, shareExcel } from '@/lib/export';
import { importTemplate } from '@/lib/import-template';
import { isAdmin, isAmbassador } from '@/types/api';

type Done = { message: string; imported: number; skipped: number; duplicates: number };

/** Bulk lead upload: choose an Excel or CSV file; the server reads it with the web's own rules. */
export default function BulkUploadScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useInsets();
  const { dash, reload } = useData();
  const { user } = useAuth();
  const [file, setFile] = useState<Picked | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);

  const choose = async () => {
    try {
      const next = await pickFile(5, SHEET_TYPES);
      if (!next) return;
      const readable = /\.(xlsx|csv)$/i.test(next.name);
      setError(readable ? null : 'Choose an Excel file (.xlsx) or a CSV file.');
      setFile(readable ? next : null);
      setDone(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This file could not be opened.');
    }
  };
  const upload = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    const result = await importLeads(file);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setDone(result);
    setFile(null);
    void reload();
  };

  const card = [styles.card, { backgroundColor: theme.card, borderColor: theme.border }];
  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module="sales" title="Bulk lead upload" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 16 }]}>
        <View style={card}>
          <ThemedText style={styles.title}>1. Prepare your file</ThemedText>
          <ThemedText style={styles.text} themeColor="textSecondary">One lead per row. First name, last name and a 10-digit cell number are needed. The template has all columns and one example row to replace.</ThemedText>
          <View style={styles.row}><SmallButton icon="download-outline" label="Get the Excel template" onPress={() => attempt(() => shareExcel(importTemplate(dash?.columns ?? [])))} /></View>
        </View>
        <View style={card}>
          <ThemedText style={styles.title}>2. Choose the file</ThemedText>
          <Pressable disabled={busy} onPress={() => void choose()} accessibilityLabel="Choose an Excel or CSV file" style={[styles.drop, { borderColor: file ? theme.accent : theme.border }]}>
            <Ionicons name={file ? 'document-text-outline' : 'cloud-upload-outline'} size={28} color={file ? theme.accent : theme.textSecondary} />
            <ThemedText style={styles.name}>{file?.name ?? 'Choose an Excel or CSV file'}</ThemedText>
            <ThemedText style={styles.text} themeColor="textSecondary">{file ? 'Tap to choose another file' : '.xlsx or .csv, up to 5 MB'}</ThemedText>
          </Pressable>
          <ThemedText style={styles.text} themeColor="textSecondary">{isAdmin(user?.roles ?? []) ? 'Each lead goes to the person named in the Sales Person column; leads without one wait in the unassigned pool, and a name the CRM doesn\'t know is skipped. Numbers that are already in the CRM are not added again.' : isAmbassador(user?.roles ?? []) ? 'The leads go to your Sales Person, and you can follow them under My Leads. The Sales Person column is not used. Numbers that are already in the CRM are not added again.' : 'The leads are assigned to you. Numbers that are already in the CRM are not added again.'}</ThemedText>
        </View>
        {!!error && <ErrorNotice message={error} />}
        {done && (
          <View style={card}>
            <ThemedText style={styles.title}>{done.message}</ThemedText>
            <Tiles items={[
              { icon: 'checkmark-circle-outline', label: 'Added', value: done.imported, tone: 'mint' },
              { icon: 'copy-outline', label: 'Already in CRM', value: done.duplicates, tone: 'butter' },
              { icon: 'close-circle-outline', label: 'Skipped', value: done.skipped, tone: done.skipped ? 'rose' : 'slate' },
            ]} />
            <View style={styles.row}><SmallButton icon="list-outline" label="Go to My Leads" onPress={() => router.dismissTo('/')} /></View>
          </View>
        )}
        <Pressable disabled={!file || busy} onPress={() => void upload()} style={[styles.save, { backgroundColor: theme.accent, opacity: file && !busy ? 1 : 0.5 }]}>
          {busy && <ActivityIndicator size="small" color="#fff" />}
          <ThemedText style={styles.saveText}>{busy ? 'Uploading, keep this page open…' : 'Upload leads'}</ThemedText>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { padding: 8, gap: 10 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  title: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  text: { fontSize: 13, lineHeight: 18 },
  row: { flexDirection: 'row' },
  drop: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 16, alignItems: 'center', gap: 6, padding: 22 },
  name: { fontSize: 14.5, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  save: { flexDirection: 'row', gap: 8, height: 48, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 15, lineHeight: 20, fontWeight: '700' },
});
