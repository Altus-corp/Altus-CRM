import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { FlatList, Linking, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FrozenTable } from '@/components/dash-ui';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { whatsappUrl } from '@/lib/contact';
import { attempt, emailList, printList, shareExcel, sharePdf, summaryText, whatsappText, type Table } from '@/lib/export';
import { phoneKey, type IconName } from '@/lib/table';
import type { MyLeadRow } from '@/types/api';

// The lead list's tools from the web's table: export and share, and what can be done with selected leads.

type ExportProps = { table: Table; selected: boolean; duplicates: boolean; onDuplicates: () => void; onTranspose: () => void; onClose: () => void };
export function ExportSheet({ table, selected, duplicates, onDuplicates, onTranspose, onClose }: ExportProps) {
  const empty = !table.rows.length;
  const row = (icon: IconName, label: string, action: () => Promise<unknown>) => (
    <SheetRow
      icon={icon}
      label={label}
      onPress={() => {
        onClose();
        // After the sheet has gone: the phone can't open its share screen on top of it.
        if (!empty) setTimeout(() => attempt(action), 350);
      }}
    />
  );
  return (
    <Sheet title={selected ? `Export ${table.rows.length} selected` : `Export ${table.rows.length} leads`} onClose={onClose}>
      {empty ? (
        <EmptyNotice text="There are no leads in this list to export." />
      ) : (
        <>
          {row('grid-outline', 'Excel', () => shareExcel(table))}
          {row('document-text-outline', 'PDF', () => sharePdf(table))}
          {row('print-outline', 'Print', () => printList(table))}
          {row('mail-outline', 'Email with the Excel file', () => emailList(table))}
          {row('logo-whatsapp', 'WhatsApp summary (first 15)', () => whatsappText(summaryText(table)))}
        </>
      )}
      <SheetRow icon="copy-outline" active={duplicates} label={duplicates ? 'Stop showing duplicates only' : 'Find duplicates'} onPress={() => { onDuplicates(); onClose(); }} />
      {!empty && <SheetRow icon="swap-horizontal-outline" label="Compare side by side" onPress={onTranspose} />}
    </Sheet>
  );
}

const COMPARED = 12;
/** The web's transpose view: one column per lead. */
export function CompareSheet({ table, onClose }: { table: Table; onClose: () => void }) {
  const leads = table.rows.slice(0, COMPARED);
  return (
    <Sheet title="Compare side by side" onClose={onClose}>
      <View style={styles.form}>
        {table.rows.length > COMPARED && <ThemedText style={styles.small} themeColor="textSecondary">{`The first ${COMPARED} leads. Select leads in the list to choose which.`}</ThemedText>}
        <FrozenTable
          head="Field"
          labelWidth={120}
          rowHeight={58}
          columnWidth={130}
          columns={leads.map((r) => r[0])}
          rows={table.head.slice(1).map((label, i) => ({ key: `${i}`, label, cells: leads.map((r) => ({ value: r[i + 1] || '—' })) }))}
        />
      </View>
    </Sheet>
  );
}

/** One line per person: a lead with several products is still one phone. */
const oncePerPhone = (leads: MyLeadRow[]) => [...new Map(leads.filter((l) => phoneKey(l.phone)).map((l) => [phoneKey(l.phone), l])).values()];

type BarProps = { count: number; total: number; leads: MyLeadRow[]; onAll: () => void; onChange: () => void; onWhatsApp: () => void; onExport: () => void; onDone: () => void };
export function SelectBar({ count, total, leads, onAll, onChange, onWhatsApp, onExport, onDone }: BarProps) {
  const theme = useTheme();
  const [copied, setCopied] = useState('');
  const numbers = oncePerPhone(leads).map((l) => l.phone);
  const ids = leads.map((l) => l.assignmentId).join();
  const copy = async () => {
    await Clipboard.setStringAsync(numbers.join(', '));
    setCopied(ids);
  };
  const button = (icon: IconName, label: string, onPress: () => void, off = !count, name = label) => (
    <Pressable disabled={off} onPress={onPress} accessibilityLabel={name} style={({ pressed }) => [styles.action, { opacity: off ? 0.35 : pressed ? 0.6 : 1 }]}>
      <Ionicons name={icon} size={20} color={theme.text} />
      <ThemedText style={styles.actionText} numberOfLines={1}>{label}</ThemedText>
    </Pressable>
  );
  return (
    <View style={[styles.bar, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.barHead}>
        <ThemedText style={styles.count}>{`${count} selected`}</ThemedText>
        <Pressable onPress={onDone} hitSlop={10}><ThemedText style={styles.count} themeColor="accent">Done</ThemedText></Pressable>
      </View>
      <View style={styles.actions}>
        {button(count === total ? 'square-outline' : 'checkbox-outline', count === total ? 'Clear' : `All ${total}`, onAll, !total)}
        {button('create-outline', 'Change', onChange)}
        {button('logo-whatsapp', 'WhatsApp', onWhatsApp, !numbers.length)}
        {button('copy-outline', copied === ids && count ? `Copied ${numbers.length}` : 'Copy', () => void copy(), !numbers.length, 'Copy numbers')}
        {button('share-outline', 'Export', onExport)}
      </View>
    </View>
  );
}

/** WhatsApp has no way to send to many people from a link, so each chat is opened in turn with the message filled in. */
export function WhatsAppSheet({ leads, onClose }: { leads: MyLeadRow[]; onClose: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [message, setMessage] = useState('');
  const [opened, setOpened] = useState<string[]>([]);
  const people = oncePerPhone(leads);
  const open = (lead: MyLeadRow) => {
    const url = whatsappUrl(lead.phone);
    if (!url) return;
    setOpened((before) => [...before, lead.assignmentId]);
    attempt(() => Linking.openURL(message.trim() ? `${url}?text=${encodeURIComponent(message.trim())}` : url));
  };
  return (
    <Sheet title={`WhatsApp ${people.length} lead${people.length === 1 ? '' : 's'}`} onClose={onClose} ownScroll>
      <FlatList
        data={people}
        keyExtractor={(l) => l.assignmentId}
        style={styles.list}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + 8 }}
        ListHeaderComponent={
          <View style={styles.form}>
            <TextInput value={message} onChangeText={setMessage} multiline placeholder="Message (optional)" placeholderTextColor={theme.faint} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
            <ThemedText style={styles.small} themeColor="textSecondary">Tap a lead to open the chat, press send in WhatsApp, then come back for the next one.</ThemedText>
          </View>
        }
        renderItem={({ item }) => {
          const done = opened.includes(item.assignmentId);
          const valid = !!whatsappUrl(item.phone);
          return (
            <Pressable disabled={!valid} onPress={() => open(item)} style={({ pressed }) => [styles.person, { borderBottomColor: theme.backgroundElement, opacity: !valid ? 0.5 : pressed ? 0.6 : 1 }]}>
              <View style={styles.flex}>
                <ThemedText style={styles.count} numberOfLines={1}>{item.name || 'Unnamed lead'}</ThemedText>
                <ThemedText style={styles.small} themeColor="textSecondary">{valid ? item.phone : `${item.phone} · not a full number`}</ThemedText>
              </View>
              <Ionicons name={done ? 'checkmark-circle' : 'logo-whatsapp'} size={22} color="#1D6146" />
              <ThemedText style={styles.small} themeColor="textSecondary">{done ? 'Opened' : 'Open'}</ThemedText>
            </Pressable>
          );
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  form: { padding: 16, gap: 10 },
  small: { fontSize: 12.5, lineHeight: 17 },
  bar: { position: 'absolute', left: 8, right: 8, bottom: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, gap: 8, elevation: 8, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  count: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  actions: { flexDirection: 'row' },
  action: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 4 },
  actionText: { fontSize: 11.5, lineHeight: 15, fontWeight: '700' },
  list: { flexGrow: 0, flexShrink: 1 },
  input: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14.5, minHeight: 84, textAlignVertical: 'top' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
});
