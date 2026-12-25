import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Linking, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { fetchAmbassadorProfile, fetchJuniors, fetchSubmittedLeads, useServerData, type Junior, type SubmittedLead } from '@/lib/ambassador-workspace';
import { dialUrl, mailUrl, whatsappUrl } from '@/lib/contact';
import { useData } from '@/lib/data-context';
import { fdate } from '@/lib/format';
import { CardShadow, Radius, Spacing } from '@/constants/theme';

// The ambassador's own workspace pages that come from the server: the Sales Person card, My Ambassadors
// (their Junior Ambassadors) and Ambassador Leads (submitted by them and their juniors), as on the web.

const open = (url: string | null) => {
  if (url) void Linking.openURL(url);
};

/** "Sales Person: X" with a WhatsApp button, as in the web's header. Hidden until it has something to show. */
export function SalesPersonCard() {
  const theme = useTheme();
  const { data } = useServerData(fetchAmbassadorProfile);
  const person = data?.salesPerson;
  if (!person) return null;
  const whatsapp = person.phone ? whatsappUrl(person.phone) : null;
  return (
    <View style={[styles.card, styles.person, { backgroundColor: theme.card, borderColor: theme.border }, CardShadow]}>
      <Avatar name={person.name} size={36} />
      <View style={styles.flex}>
        <ThemedText style={styles.caption} themeColor="textSecondary">YOUR SALES PERSON</ThemedText>
        <ThemedText style={styles.strong} numberOfLines={2}>{person.name}</ThemedText>
      </View>
      {!!person.phone && (
        <Pressable onPress={() => open(dialUrl(person.phone ?? ''))} hitSlop={6} accessibilityLabel={`Call ${person.name}`} style={[styles.round, { borderColor: theme.border }]}>
          <Ionicons name="call-outline" size={18} color={theme.text} />
        </Pressable>
      )}
      {!!whatsapp && (
        <Pressable onPress={() => open(whatsapp)} hitSlop={6} accessibilityLabel={`WhatsApp ${person.name}`} style={[styles.round, { borderColor: theme.border }]}>
          <Ionicons name="logo-whatsapp" size={18} color="#1D6146" />
        </Pressable>
      )}
    </View>
  );
}

/** My Ambassadors: the Junior Ambassadors who joined through this ambassador's referral leads. */
export function JuniorsPage() {
  const theme = useTheme();
  const { data, error, loading, reload } = useServerData(fetchJuniors);
  if (loading && !data) return <LoadingView />;
  const juniors = data?.juniors ?? [];
  return (
    <FlatList
      data={juniors}
      keyExtractor={(j) => j.id}
      contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} tintColor={theme.accent} colors={[theme.accent]} />}
      ListHeaderComponent={
        <>
          {!!error && <ErrorNotice message={error} onRetry={() => void reload()} />}
          <Header title="My Ambassadors" sub="Ambassadors who joined through your referral leads." count={`${juniors.length} ${juniors.length === 1 ? 'Junior Ambassador' : 'Junior Ambassadors'}`} />
        </>
      }
      ListEmptyComponent={!error ? <EmptyNotice text="No Junior Ambassadors yet. When a lead you referred becomes an Ambassador, they show up here." /> : undefined}
      renderItem={({ item }) => <JuniorCard junior={item} />}
    />
  );
}

function JuniorCard({ junior }: { junior: Junior }) {
  const theme = useTheme();
  const whatsapp = junior.phone ? whatsappUrl(junior.phone) : null;
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.person}>
        <Avatar name={junior.name} size={36} />
        <View style={styles.flex}>
          <ThemedText style={styles.strong}>{junior.name}</ThemedText>
          <ThemedText style={styles.caption} themeColor="textSecondary">{`Junior Ambassador · linked ${fdate(junior.linkedAt)}`}</ThemedText>
        </View>
      </View>
      <Detail icon="call-outline" text={junior.phone || '—'} onPress={junior.phone ? () => open(dialUrl(junior.phone ?? '')) : undefined} />
      <Detail icon="mail-outline" text={junior.email || '—'} onPress={junior.email ? () => open(mailUrl(junior.email ?? '')) : undefined} />
      {!!whatsapp && <Detail icon="logo-whatsapp" text="WhatsApp" onPress={() => open(whatsapp)} />}
    </View>
  );
}

/** Ambassador Leads: the leads this ambassador and their Junior Ambassadors submitted, 50 a page. */
export function SubmittedLeadsPage() {
  const theme = useTheme();
  const [page, setPage] = useState(1);
  const load = useCallback(() => fetchSubmittedLeads(page), [page]);
  const { data, error, loading, reload } = useServerData(load);
  if (loading && !data) return <LoadingView />;
  const leads = data?.leads ?? [];
  const juniors = data?.juniorCount ?? 0;
  return (
    <FlatList
      data={leads}
      keyExtractor={(l) => l.id}
      contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} tintColor={theme.accent} colors={[theme.accent]} />}
      ListHeaderComponent={
        <>
          {!!error && <ErrorNotice message={error} onRetry={() => void reload()} />}
          <Header
            title="Ambassador Leads"
            sub={`Your submitted leads${juniors ? ' and leads submitted by your Junior Ambassadors' : ''}. Leads stay assigned to their CRM sales person.`}
            count={`Junior Ambassadors: ${juniors}`}
          />
        </>
      }
      ListEmptyComponent={!error ? <EmptyNotice text="No Ambassador leads yet. Leads entered by you and your Junior Ambassadors show up here." /> : undefined}
      renderItem={({ item }) => <SubmittedCard lead={item} />}
      ListFooterComponent={
        data && (page > 1 || data.hasNextPage) ? (
          <View style={styles.pager}>
            <PagerButton label="Previous" disabled={page === 1 || loading} onPress={() => setPage(page - 1)} />
            <ThemedText style={styles.caption} themeColor="textSecondary">{`Page ${page}`}</ThemedText>
            <PagerButton label="Next" disabled={!data.hasNextPage || loading} onPress={() => setPage(page + 1)} />
          </View>
        ) : undefined
      }
    />
  );
}

function SubmittedCard({ lead }: { lead: SubmittedLead }) {
  const theme = useTheme();
  const router = useRouter();
  const { leads } = useData();
  // Opens when it is one of this ambassador's own leads; their juniors' leads aren't theirs to open.
  const mine = (leads ?? []).find((l) => l.leadId === lead.id);
  return (
    <Pressable disabled={!mine} onPress={() => mine && router.push(`/lead/${mine.assignmentId}`)} style={({ pressed }) => [styles.card, { backgroundColor: theme.card, borderColor: theme.border, opacity: pressed ? 0.7 : 1 }]}>
      <View style={styles.between}>
        <View style={styles.flex}>
          <ThemedText style={styles.strong}>{lead.name}</ThemedText>
          <ThemedText style={styles.caption} themeColor="textSecondary">{[lead.leadNumber, lead.phone].filter(Boolean).join(' · ') || '—'}</ThemedText>
        </View>
        {mine && <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />}
      </View>
      <Field label="Submitted by" value={lead.byJunior ? `${lead.submittedBy} (Junior Ambassador)` : lead.submittedBy} />
      <Field label="Sales Person" value={lead.salesPerson} />
      <Field label="Product" value={lead.product ?? '—'} />
      <Field label="Stage" value={lead.stage ?? '—'} />
      <Field label="Activity resolution" value={lead.resolution ?? '—'} />
      <Field label="Submitted on" value={fdate(lead.submittedOn)} />
    </Pressable>
  );
}

function Header({ title, sub, count }: { title: string; sub: string; count: string }) {
  const theme = useTheme();
  return (
    <View style={styles.header}>
      <ThemedText style={styles.title}>{title}</ThemedText>
      <ThemedText style={styles.caption} themeColor="textSecondary">{sub}</ThemedText>
      <View style={[styles.badge, { backgroundColor: theme.accentTint }]}>
        <ThemedText style={styles.badgeText} themeColor="accent">{count}</ThemedText>
      </View>
    </View>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <ThemedText style={[styles.caption, styles.label]} themeColor="textSecondary">{label}</ThemedText>
      <ThemedText style={[styles.value, styles.flex]}>{value}</ThemedText>
    </View>
  );
}

function Detail({ icon, text, onPress }: { icon: 'call-outline' | 'mail-outline' | 'logo-whatsapp'; text: string; onPress?: () => void }) {
  const theme = useTheme();
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={styles.detail}>
      <Ionicons name={icon} size={15} color={icon === 'logo-whatsapp' ? '#1D6146' : theme.textSecondary} />
      <ThemedText style={styles.value} themeColor={onPress ? 'accent' : 'textSecondary'}>{text}</ThemedText>
    </Pressable>
  );
}

function PagerButton({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable disabled={disabled} onPress={onPress} style={[styles.pageBtn, { borderColor: theme.border, backgroundColor: theme.card, opacity: disabled ? 0.4 : 1 }]}>
      <ThemedText style={styles.strong}>{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { padding: 10, gap: 8, paddingBottom: Spacing.five },
  header: { gap: 4, marginBottom: 4 },
  title: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  badge: { alignSelf: 'flex-start', borderRadius: Radius.pill, paddingHorizontal: 10, paddingVertical: 3, marginTop: 2 },
  badgeText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  card: { borderWidth: 1, borderRadius: Radius.card, padding: 12, gap: 6 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  between: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  strong: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  caption: { fontSize: 12, lineHeight: 16 },
  label: { width: 120 },
  value: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  field: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  detail: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  round: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  pageBtn: { borderWidth: 1, borderRadius: Radius.small, paddingHorizontal: 14, paddingVertical: 8 },
});
