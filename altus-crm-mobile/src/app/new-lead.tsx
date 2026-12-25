import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Alert, BackHandler, Pressable, ScrollView, StyleSheet, TextInput, View, type KeyboardTypeOptions } from 'react-native';

import { SmallButton } from '@/components/dash-ui';
import { EditSheet } from '@/components/edit-sheet';
import { ScanCard } from '@/components/scan-card';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useInsets } from '@/hooks/use-insets';
import { useKeyboardSpace } from '@/hooks/use-keyboard-space';
import { useTheme } from '@/hooks/use-theme';
import { useData } from '@/lib/data-context';
import { customFromCard, leadSections, type DetailField } from '@/lib/lead-detail';
import { NOT_ON_SERVER, addLeadOptions, createLead, type AddLeadOptions, type CardDetails } from '@/lib/new-leads';
import { productLabel } from '@/lib/table';
import type { MyLeadRow } from '@/types/api';

const EMPTY = { firstName: '', lastName: '', phone: '', email: '', companyName: '' };
type Form = typeof EMPTY;
const FIELDS: { key: keyof Form; label: string; keyboard?: KeyboardTypeOptions; max: number }[] = [
  { key: 'firstName', label: 'First name *', max: 120 },
  { key: 'lastName', label: 'Last name', max: 120 },
  { key: 'phone', label: 'Cell number *', keyboard: 'phone-pad', max: 30 },
  { key: 'email', label: 'Email', keyboard: 'email-address', max: 254 },
  { key: 'companyName', label: 'Company', max: 160 },
];
// Already in the form itself.
const IN_FORM = ['first_name', 'last_name', 'phone', 'email', 'company_name'];
const MAX_PRODUCTS = 10;

/** Add a lead by hand, or from a photo of a visiting card that fills in the same form. */
export default function NewLeadScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const theme = useTheme();
  const router = useRouter();
  const insets = useInsets();
  const { ref: keyboardRef, onLayout: onKeyboardLayout, open: typing, space } = useKeyboardSpace();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // Where things are, to keep the field being typed in on screen.
  const at = useRef({ offset: 0, height: 0, card: 0, fields: {} as Partial<Record<keyof Form, { y: number; height: number }>>, focused: null as keyof Form | null });
  const { dash, reload } = useData();
  const [scanning, setScanning] = useState(from === 'card');
  const [scanned, setScanned] = useState(false);
  const [options, setOptions] = useState<AddLeadOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [productIds, setProductIds] = useState<string[]>([]);
  const [stage, setStage] = useState('');
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [ambassadorId, setAmbassadorId] = useState('');
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState('');
  const [more, setMore] = useState(false);
  // A scanned card's other details, until the lead fields they go in are loaded.
  const [cardDetails, setCardDetails] = useState<CardDetails | null>(null);
  const [editing, setEditing] = useState<DetailField | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await addLeadOptions();
    setLoadError(result.ok ? null : result.error);
    if (result.ok) setOptions({ products: result.products, ambassadors: result.ambassadors });
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set once the server answers
    void load();
  }, [load]);

  const showField = () => {
    const { offset, height, card: top, fields, focused } = at.current;
    const field = focused && fields[focused];
    if (!field || !height) return;
    const start = top + field.y - 10;
    const end = top + field.y + field.height + 14;
    if (start < offset) scroll.current?.scrollTo({ y: Math.max(0, start) });
    else if (end > offset + height) scroll.current?.scrollTo({ y: end - height });
  };

  useEffect(() => {
    if (!cardDetails || !dash) return;
    const fromCard = customFromCard(cardDetails, dash.columns);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- applied once, when both the card and the fields are there
    setCardDetails(null);
    if (!Object.keys(fromCard).length) return;
    // Anything already typed in stays.
    setCustom((prev) => ({ ...fromCard, ...prev }));
    setMore(true);
  }, [cardDetails, dash]);

  const close = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/home')), [router]);
  const filled = Object.values(form).some((v) => v.trim()) || productIds.length > 0 || Object.values(custom).some(Boolean);
  const leave = useCallback(() => {
    if (busy) return;
    if (!filled) return close();
    Alert.alert('Leave without saving?', 'What you entered for this lead will be lost.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: close },
    ]);
  }, [busy, filled, close]);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => back.remove();
  }, [leave]);

  // The life cycle belongs to the first product, as on the web.
  const product = options?.products.find((p) => p.id === productIds[0]);
  const toggle = (id: string) => {
    const next = productIds.includes(id) ? productIds.filter((p) => p !== id) : [...productIds, id].slice(0, MAX_PRODUCTS);
    if (next[0] !== productIds[0]) setStage('');
    setProductIds(next);
  };
  const ambassador = options?.ambassadors.find((a) => a.id === ambassadorId);
  // The same fields as on a saved lead.
  const draft: MyLeadRow = {
    assignmentId: '', leadId: '', name: '', company: '', phone: '', email: '', product: product?.code ?? '', stage: stage || null,
    resolution: null, bucket: 'new', nextFollowUp: null, lastCalledAt: null, custom,
  };
  const sections = (more && dash ? leadSections(draft, dash.columns, product ? [{ code: product.code, stages: product.stages.map((s) => s.name) }] : [], '') : [])
    .map((s) => ({ ...s, fields: s.fields.filter((f) => f.edit && !IN_FORM.includes(f.key)) }))
    .filter((s) => s.fields.length);

  const save = async () => {
    if (busy) return;
    if (!form.firstName.trim() || !form.phone.trim()) return setError('Enter a first name and a cell number.');
    if (!productIds.length) return setError('Choose at least one product.');
    setBusy(true);
    setError(null);
    const result = await createLead({
      ...form,
      productIds,
      stageId: product?.stages.find((s) => s.name === stage)?.id,
      ambassadorId: ambassadorId || undefined,
      customData: Object.fromEntries(Object.entries(custom).filter(([, value]) => value)),
    });
    setBusy(false);
    // The lead is there, only something after it failed: saving again would be refused as a duplicate.
    const partly = !result.ok && result.error.startsWith('Lead was created');
    if (!result.ok && !partly) return setError(result.error);
    void reload();
    close();
    Alert.alert('Lead added', result.ok ? result.message : result.error);
  };

  const input = [styles.input, { color: theme.text, borderColor: theme.border }];
  const card = [styles.card, { backgroundColor: theme.card, borderColor: theme.border }];
  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <View style={{ backgroundColor: theme.background, paddingTop: insets.top }}>
        <View style={[styles.bar, { backgroundColor: theme.background }]}>
          <Pressable onPress={leave} hitSlop={8} accessibilityLabel="Back" style={styles.row}>
            <Ionicons name="chevron-back" size={20} color={theme.text} />
            <ThemedText style={styles.title}>{scanning ? 'Upload visiting card' : 'Add lead'}</ThemedText>
          </Pressable>
        </View>
      </View>

      {loadError === NOT_ON_SERVER ? (
        <EmptyNotice text={NOT_ON_SERVER} actionLabel="Try again" onAction={() => void load()} />
      ) : scanning ? (
        <ScanCard
          onSkip={() => setScanning(false)}
          onRead={(read, details) => {
            setForm({ firstName: read.firstName, lastName: read.lastName, phone: read.phone, email: read.email, companyName: read.company });
            if (details) setCardDetails(details);
            setScanned(true);
            setScanning(false);
          }}
        />
      ) : !options ? (
        loadError ? <ErrorNotice message={loadError} onRetry={() => void load()} /> : <LoadingView />
      ) : (
        <View ref={keyboardRef} onLayout={onKeyboardLayout} collapsable={false} style={[styles.flex, { paddingBottom: space }]}>
          <ScrollView
            ref={scroll}
            style={styles.flex}
            contentContainerStyle={styles.page}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={32}
            onScroll={(e) => { at.current.offset = e.nativeEvent.contentOffset.y; }}
            onLayout={(e) => { at.current.height = e.nativeEvent.layout.height; showField(); }}>
            {scanned && <ThemedText style={styles.note} themeColor="textSecondary">Check what was read from the card, and its other details under More details, then choose a product and save.</ThemedText>}
            <View style={card} onLayout={(e) => { at.current.card = e.nativeEvent.layout.y; }}>
              {FIELDS.map((f) => (
                <View key={f.key} onLayout={(e) => { at.current.fields[f.key] = e.nativeEvent.layout; }}>
                  <ThemedText style={styles.label} themeColor="textSecondary">{f.label}</ThemedText>
                  <TextInput
                    value={form[f.key]}
                    onChangeText={(value) => setForm((prev) => ({ ...prev, [f.key]: value }))}
                    onFocus={() => { at.current.focused = f.key; showField(); }}
                    onBlur={() => { if (at.current.focused === f.key) at.current.focused = null; }}
                    accessibilityLabel={f.label}
                    maxLength={f.max}
                    keyboardType={f.keyboard}
                    autoCapitalize={f.key === 'email' ? 'none' : 'words'}
                    autoCorrect={false}
                    style={input}
                  />
                </View>
              ))}
              {options.ambassadors.length > 0 && (
                <View>
                  <ThemedText style={styles.label} themeColor="textSecondary">Ambassador (optional)</ThemedText>
                  <Pressable onPress={() => setPicking(true)} accessibilityLabel="Choose an ambassador" style={[input, styles.row]}>
                    <ThemedText style={styles.flex} themeColor={ambassador ? 'text' : 'faint'}>{ambassador?.name ?? 'No ambassador selected'}</ThemedText>
                    <Ionicons name="chevron-down" size={14} color={theme.textSecondary} />
                  </Pressable>
                  {!!ambassador && <ThemedText style={styles.hint} themeColor="textSecondary">{"The lead goes to this ambassador's own sales person, which may not be you."}</ThemedText>}
                </View>
              )}
            </View>
            <View style={card}>
              <ThemedText style={styles.label} themeColor="textSecondary">Products *</ThemedText>
              <View style={styles.wrap}>
                {options.products.map((p) => {
                  const on = productIds.includes(p.id);
                  return (
                    <Pressable key={p.id} onPress={() => toggle(p.id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={[styles.chip, { borderColor: on ? theme.active : theme.border, backgroundColor: on ? theme.active : theme.card }]}>
                      <ThemedText style={styles.chipText} themeColor={on ? 'activeText' : 'ink2'}>{productLabel(p.code)}</ThemedText>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.wrap}>
              <SmallButton icon={more ? 'chevron-up' : 'create-outline'} label={more ? 'Hide more details' : 'Add more details'} onPress={() => setMore(!more)} />
            </View>
            {more && !sections.length && <ThemedText style={styles.note} themeColor="textSecondary">The other fields are not loaded yet. Pull down on My Leads to load them.</ThemedText>}
            {sections.map((s) => (
              <View key={s.title} style={[styles.list, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <ThemedText style={styles.heading}>{s.title}</ThemedText>
                {s.fields.map((f) => <SheetRow key={f.key} label={f.label} trailing={f.value.length > 24 ? `${f.value.slice(0, 24)}…` : f.value || 'Add'} onPress={() => setEditing(f)} />)}
              </View>
            ))}
          </ScrollView>
          <View style={[styles.footer, { backgroundColor: theme.card, borderTopColor: theme.border, paddingBottom: (typing ? 0 : insets.bottom) + 10 }]}>
            {!!error && <ThemedText style={styles.error} themeColor="danger">{error}</ThemedText>}
            <Pressable disabled={busy} onPress={() => void save()} style={[styles.save, { backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 }]}>
              <ThemedText style={styles.saveText}>{busy ? 'Saving…' : 'Save lead'}</ThemedText>
            </Pressable>
          </View>
        </View>
      )}

      {picking && (
        <Sheet title="Ambassador" onClose={() => setPicking(false)}>
          <View style={styles.find}>
            <TextInput value={search} onChangeText={setSearch} placeholder="Search…" placeholderTextColor={theme.faint} autoCorrect={false} style={input} />
          </View>
          {!search && <SheetRow label="No ambassador" active={!ambassadorId} onPress={() => { setAmbassadorId(''); setPicking(false); }} />}
          {(options?.ambassadors ?? []).filter((a) => a.name.toLowerCase().includes(search.trim().toLowerCase())).map((a) => (
            <SheetRow key={a.id} label={a.name} active={a.id === ambassadorId} onPress={() => { setAmbassadorId(a.id); setPicking(false); }} />
          ))}
        </Sheet>
      )}
      {editing && (
        <EditSheet
          field={editing}
          onClose={() => setEditing(null)}
          onSaved={(values) => {
            setEditing(null);
            for (const { key, value } of values) {
              if (key === 'stage') setStage(value);
              else setCustom((prev) => ({ ...prev, [key]: value }));
            }
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  page: { padding: 10, gap: 10, paddingBottom: 24 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 12, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  list: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  heading: { fontSize: 14.5, lineHeight: 20, fontWeight: '700', paddingHorizontal: 16, paddingVertical: 10 },
  label: { fontSize: 12.5, lineHeight: 17, fontWeight: '700', marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  hint: { fontSize: 12.5, lineHeight: 17, marginTop: 4 },
  note: { fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  footer: { paddingHorizontal: 12, paddingTop: 10, gap: 8, borderTopWidth: 1 },
  error: { fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  save: { height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 15, lineHeight: 20, fontWeight: '700' },
  find: { padding: 16 },
});
