import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { FlatList, Linking, Pressable, StyleSheet, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Pill } from '@/components/pill';
import { Sheet } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useInsets } from '@/hooks/use-insets';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { callLead } from '@/lib/call';
import { mailUrl, whatsappUrl } from '@/lib/contact';
import { followUpWhen } from '@/lib/format';
import { DEFAULT_FIELDS, leadFields, type LeadField } from '@/lib/lead-fields';
import { rememberList } from '@/lib/lead-nav';
import type { IconName } from '@/lib/table';
import { BucketTone } from '@/constants/theme';
import type { MyLeadRow } from '@/types/api';

type Props = {
  lead: MyLeadRow;
  owner: string;
  fields: LeadField[];
  /** Data Hygiene: labels for the empty-field keys, listed under the card. */
  fieldLabels?: Record<string, string>;
  onPress: () => void;
  /** Makes the activity resolution tappable. */
  onResolution?: () => void;
  /** Picking several leads: shows a tick box instead of the contact buttons. */
  selected?: boolean;
  onLongPress?: () => void;
};

/** One lead, as the PWA shows a table row on a phone. */
export function LeadCard({ lead, owner, fields, fieldLabels, onPress, onResolution, selected, onLongPress }: Props) {
  const theme = useTheme();
  const selecting = selected !== undefined;
  const whatsapp = lead.phone ? whatsappUrl(lead.phone) : null;
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} accessibilityState={selecting ? { selected } : undefined} style={({ pressed }) => [styles.card, { backgroundColor: selected ? theme.accentTint : pressed ? theme.backgroundElement : theme.card, borderColor: theme.border, borderLeftColor: BucketTone[lead.bucket].mark }]}>
      <View style={styles.head}>
        {selecting && <Ionicons name={selected ? 'checkbox' : 'square-outline'} size={21} color={selected ? theme.accent : theme.textSecondary} />}
        <ThemedText style={styles.name} numberOfLines={1}>{lead.name || 'Unnamed lead'}</ThemedText>
        {lead.isNew && (
          <View style={[styles.newTag, { backgroundColor: theme.accent }]}>
            <ThemedText style={styles.newText}>NEW</ThemedText>
          </View>
        )}
        <View style={styles.flex} />
        {!selecting && !!lead.phone && <Contact icon="call-outline" color={theme.accent} label={`Call ${lead.name}`} onPress={() => callLead(lead)} />}
        {!selecting && !!whatsapp && <Contact icon="logo-whatsapp" color="#1D6146" label={`WhatsApp ${lead.name}`} onPress={() => void Linking.openURL(whatsapp)} />}
        {!selecting && !!lead.email && <Contact icon="mail-outline" color={theme.ink2} label={`Email ${lead.name}`} onPress={() => void Linking.openURL(mailUrl(lead.email))} />}
      </View>
      <View style={styles.fields}>
        {fields.map((field) => (
          <View key={field.key} style={[styles.field, (field.key === 'bant' || field.key === 'action') && styles.fullWidth]}>
            <ThemedText style={styles.label} themeColor="faint" numberOfLines={1}>{field.label.toUpperCase()}</ThemedText>
            <FieldValue field={field} lead={lead} owner={owner} onResolution={selecting ? undefined : onResolution} />
          </View>
        ))}
      </View>
      {!!fieldLabels && !!lead.missing?.length && (
        <View style={styles.missing}>
          <ThemedText style={styles.label} themeColor="faint">{`EMPTY FIELDS (${lead.missing.length})`}</ThemedText>
          <ThemedText style={[styles.value, styles.alert]}>{lead.missing.map((key) => fieldLabels[key] ?? key).join(', ')}</ThemedText>
        </View>
      )}
    </Pressable>
  );
}

function FieldValue({ field, lead, owner, onResolution }: { field: LeadField; lead: MyLeadRow; owner: string; onResolution?: () => void }) {
  const theme = useTheme();
  const text = field.text(lead);
  if (field.key === 'product') return <Pill tone="slate" label={text} />;
  if (field.key === 'bucket') return <Pill tone={lead.bucket} label={text} />;
  if (field.key === 'account' && lead.hasAccount !== undefined && text) return <Pill tone={lead.hasAccount ? 'closing' : 'lost'} label={text} />;
  if (field.key === 'owner') {
    // An admin's leads carry their own sales person; everyone else's are their own.
    const name = lead.owner ?? owner;
    return (
      <View style={styles.owner}>
        <Avatar name={name || '—'} size={22} />
        <ThemedText style={styles.value} numberOfLines={1}>{name}</ThemedText>
      </View>
    );
  }
  if (field.key === 'resolution' && onResolution) {
    return (
      <Pressable onPress={onResolution} hitSlop={6} accessibilityLabel={`Change activity resolution, now ${text}`} style={[styles.select, { borderColor: theme.border }]}>
        <ThemedText style={[styles.value, styles.bold]} themeColor={lead.resolution ? 'text' : 'textSecondary'} numberOfLines={1}>{lead.resolution ?? 'Select'}</ThemedText>
        <Ionicons name="chevron-down" size={13} color={theme.textSecondary} />
      </Pressable>
    );
  }
  if (field.key === 'resolution' && lead.resolution) return <Pill tone={lead.bucket} label={text} />;
  const when = field.key === 'nextFollowUp' && lead.bucket !== 'lost' ? followUpWhen(lead.nextFollowUp) : null;
  const alert = when === 'overdue' || (field.key === 'lastCalledAt' && !lead.lastCalledAt);
  return <ThemedText style={[styles.value, alert && styles.alert, when === 'today' && styles.today]} themeColor={text ? 'text' : 'faint'} numberOfLines={2}>{text || '—'}</ThemedText>;
}

function Contact({ icon, color, label, onPress }: { icon: IconName; color: string; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable hitSlop={4} accessibilityLabel={label} onPress={onPress} style={[styles.act, { borderColor: theme.border }]}>
      <Ionicons name={icon} size={16} color={color} />
    </Pressable>
  );
}

const SHEET_FIELDS = leadFields().filter((f) => DEFAULT_FIELDS.includes(f.key) && f.key !== 'owner');

/** The leads behind a number. */
export function LeadListSheet({ title, leads, onClose }: { title: string; leads: MyLeadRow[]; onClose: () => void }) {
  const router = useRouter();
  const insets = useInsets();
  const { user } = useAuth();
  return (
    <Sheet title={`${title} (${leads.length})`} onClose={onClose} ownScroll>
      <FlatList
        data={leads}
        keyExtractor={(lead) => lead.assignmentId}
        initialNumToRender={6}
        style={styles.list}
        contentContainerStyle={{ paddingBottom: insets.bottom + 8 }}
        ListEmptyComponent={<ThemedText style={styles.empty} themeColor="textSecondary">No leads here.</ThemedText>}
        renderItem={({ item }) => <LeadCard lead={item} owner={user?.displayName ?? ''} fields={SHEET_FIELDS} onPress={() => { onClose(); rememberList(leads.map((l) => l.assignmentId)); router.push(`/lead/${item.assignmentId}`); }} />}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bold: { fontWeight: '700' },
  card: { borderWidth: 1, borderTopWidth: 0, borderLeftWidth: 3, paddingHorizontal: 12, paddingVertical: 11, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  newTag: { borderRadius: 4, paddingHorizontal: 5 },
  newText: { color: '#fff', fontSize: 9, lineHeight: 14, fontWeight: '700' },
  act: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  fields: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  field: { width: '50%', paddingRight: 8, gap: 3, alignItems: 'flex-start' },
  fullWidth: { width: '100%' },
  label: { fontSize: 10, lineHeight: 14, letterSpacing: 0.4 },
  value: { fontSize: 13, lineHeight: 18, flexShrink: 1 },
  alert: { color: '#8E2A40', fontWeight: '700' },
  today: { color: '#8A4317', fontWeight: '700' },
  missing: { gap: 3 },
  owner: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
  select: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 7, paddingHorizontal: 8, paddingVertical: 4, maxWidth: '100%' },
  list: { flexGrow: 0, flexShrink: 1 },
  empty: { padding: 24, textAlign: 'center', fontSize: 14 },
});
