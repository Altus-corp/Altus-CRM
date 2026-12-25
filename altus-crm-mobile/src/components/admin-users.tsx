import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { Avatar } from '@/components/avatar';
import { Note, SmallButton, Tiles, TonePill } from '@/components/dash-ui';
import { FilterBar, KpiBar } from '@/components/filter-bar';
import { FormSheet, type FormField } from '@/components/form-sheet';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import {
  APP_ROLES, deletionPreview, loadUsers, primaryRole, ROLE_LABELS, roleLabel, roleTone, UNASSIGNED_POOL_VALUE, userAction, userLeadExport,
  type ManagedUser, type UsersData,
} from '@/lib/admin-panel';
import { useServerData } from '@/lib/ambassador-workspace';
import { useAuth } from '@/lib/auth-context';
import { shareExcel } from '@/lib/export';
import { applyFilters, type FilterDef, type FilterState, type Kpi } from '@/lib/table';

// Admin Panel → Users (AdminUsersPage in the web's components/crm2/pages.tsx): Role and Status filters, the
// Total / Active / Suspended chips, and per person the web's Add / Edit (UserWindow) / Roles / Suspend / Delete.
// Every save is the web's own action, so its checks, emails and messages are the same.

const FILTERS: FilterDef<ManagedUser>[] = [
  { key: 'role', label: 'Role', icon: 'person-outline', get: (u) => primaryRole(u.roles) ?? 'none', labelFor: (v) => (v === 'none' ? 'No role' : roleLabel(v)) },
  { key: 'status', label: 'Status', icon: 'checkmark', get: (u) => (u.isSuspended ? 'suspended' : 'active'), labelFor: (v) => (v === 'suspended' ? 'Suspended' : 'Active') },
];
const kpisOf = (rows: ManagedUser[]): Kpi<ManagedUser>[] => [
  { key: 'all', label: 'Total', tone: 'slate', count: rows.length },
  { key: 'active', label: 'Active', tone: 'mint', count: rows.filter((u) => !u.isSuspended).length, test: (u) => !u.isSuspended },
  { key: 'suspended', label: 'Suspended', tone: 'rose', count: rows.filter((u) => u.isSuspended).length, test: (u) => u.isSuspended },
];
const PASSWORD_HINT = 'At least 12 characters, with upper and lower case letters, a number and a symbol.';
/** isValidPassword in the web's users/actions.ts. */
const strong = (p: string) => p.length >= 12 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);
const said = (title: string, message: string) => Alert.alert(title, message);

type Open = { kind: 'menu' | 'edit' | 'roles' | 'delete'; user: ManagedUser } | { kind: 'add' } | null;

export function AdminUsers() {
  const theme = useTheme();
  const { data, error, loading, reload } = useServerData(loadUsers);
  const [filters, setFilters] = useState<FilterState>({});
  const [query, setQuery] = useState('');
  const [kpi, setKpi] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };
  const changed = () => {
    setOpen(null);
    void reload();
  };

  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Could not load users.'} onRetry={() => void reload()} />;

  const after = applyFilters(data.users, FILTERS, filters);
  const kpis = kpisOf(after);
  const test = kpis.find((k) => k.key === kpi)?.test;
  const q = query.trim().toLowerCase();
  const shown = after.filter((u) => (!test || test(u)) && (!q || `${u.name} ${u.email} ${u.phone}`.toLowerCase().includes(q)));

  return (
    <>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
        {!!error && <ErrorNotice message={error} onRetry={() => void reload()} />}
        <FilterBar defs={FILTERS} rows={data.users} state={filters} onChange={setFilters} query={query} onQuery={setQuery} />
        <View style={styles.row}><SmallButton icon="person-add-outline" label="Add user" onPress={() => setOpen({ kind: 'add' })} /></View>
        <KpiBar kpis={kpis} active={kpi} onPick={setKpi} />
        {shown.map((u) => <UserCard key={u.id} user={u} onPress={() => setOpen({ kind: 'menu', user: u })} />)}
        {!shown.length && <EmptyNotice text={data.users.length ? 'No users match these filters.' : 'No users yet.'} />}
      </ScrollView>
      {open?.kind === 'menu' && <UserMenu user={open.user} onPick={(kind) => setOpen({ kind, user: open.user })} onClose={() => setOpen(null)} onChanged={changed} />}
      {open?.kind === 'add' && <AddUser onClose={() => setOpen(null)} onDone={changed} />}
      {open?.kind === 'edit' && <EditUser user={open.user} onClose={() => setOpen(null)} onDone={changed} />}
      {open?.kind === 'roles' && <RolesSheet title={`Roles · ${open.user.name}`} initial={open.user.roles} submit="Save roles" onClose={() => setOpen(null)} onSubmit={async (roles) => {
        const result = await userAction('roles', { userId: open.user.id, roles });
        if (!result.ok) return result.error;
        said('Roles saved', result.message);
        changed();
        return null;
      }} />}
      {open?.kind === 'delete' && <DeleteUser user={open.user} data={data} onClose={() => setOpen(null)} onDone={changed} />}
    </>
  );
}

function UserCard({ user, onPress }: { user: ManagedUser; onPress: () => void }) {
  const theme = useTheme();
  const [more, setMore] = useState(false);
  const role = primaryRole(user.roles);
  const amb = user.roles.includes('ambassador');
  const names = user.ambassadorNames;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, { backgroundColor: pressed ? theme.backgroundElement : theme.card, borderColor: theme.border }]}>
      <View style={styles.person}>
        <Avatar name={user.name} size={40} />
        <View style={styles.flex}>
          <ThemedText style={styles.name} numberOfLines={1}>{user.name}</ThemedText>
          <ThemedText style={styles.small} themeColor="textSecondary" numberOfLines={1}>{user.email}</ThemedText>
          {user.phone !== '—' && <ThemedText style={styles.small} themeColor="textSecondary">{user.phone}</ThemedText>}
        </View>
        <Ionicons name="ellipsis-vertical" size={18} color={theme.textSecondary} />
      </View>
      <View style={styles.pills}>
        {user.roles.length ? user.roles.map((r) => <TonePill key={r} tone={roleTone(r)} label={roleLabel(r)} />) : <TonePill tone={roleTone(role)} label="No role" />}
        <TonePill tone={user.isSuspended ? 'rose' : 'mint'} label={user.isSuspended ? 'Suspended' : 'Active'} />
      </View>
      {amb && <Note>{`Sales person: ${user.salesPersonName ?? 'Unassigned'}`}</Note>}
      {!!names.length && (
        <Pressable onPress={() => setMore(!more)} disabled={names.length < 2}>
          <Note>{`Ambassadors assigned: ${more ? names.join(', ') : names[0]}${!more && names.length > 1 ? ` +${names.length - 1}` : ''}`}</Note>
        </Pressable>
      )}
    </Pressable>
  );
}

function UserMenu({ user, onPick, onClose, onChanged }: { user: ManagedUser; onPick: (kind: 'edit' | 'roles' | 'delete') => void; onClose: () => void; onChanged: () => void }) {
  const { user: me } = useAuth();
  const self = me?.userId === user.id;
  const suspend = () => {
    const to = !user.isSuspended;
    Alert.alert(to ? `Suspend ${user.name}?` : `Reactivate ${user.name}?`, to ? 'They are signed out and cannot log in until reactivated.' : 'They can log in again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: to ? 'Suspend' : 'Reactivate',
        style: to ? 'destructive' : 'default',
        onPress: async () => {
          const result = await userAction('suspend', { userId: user.id, suspend: to });
          if (!result.ok) return said("Couldn't change this user", result.error);
          onChanged();
        },
      },
    ]);
  };
  return (
    <Sheet title={user.name} onClose={onClose}>
      <SheetRow icon="create-outline" label="Edit details, password and TPIN" onPress={() => onPick('edit')} />
      <SheetRow icon="shield-checkmark-outline" label="Roles" trailing={user.roles.map((r) => roleLabel(r)).join(', ') || 'No role'} onPress={() => onPick('roles')} />
      {!self && <SheetRow icon={user.isSuspended ? 'play-circle-outline' : 'pause-circle-outline'} label={user.isSuspended ? 'Reactivate' : 'Suspend'} onPress={suspend} />}
      {!self && <SheetRow icon="trash-outline" label="Delete user" onPress={() => onPick('delete')} />}
    </Sheet>
  );
}

const DETAIL_FIELDS: FormField[] = [
  { key: 'firstName', label: 'First name', required: true, placeholder: 'John', max: 100 },
  { key: 'lastName', label: 'Last name', required: true, placeholder: 'Doe', max: 100 },
  { key: 'email', label: 'Email address', kind: 'email', required: true, placeholder: 'john@company.com', max: 200 },
  { key: 'phone', label: 'Phone number', kind: 'phone', required: true, placeholder: '+91 98765 43210', max: 20 },
];

/** The web's Add user: details and password, then roles (app/dashboard/users/user-form.tsx). */
function AddUser({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [details, setDetails] = useState<Record<string, string> | null>(null);
  // Kept for Back from the roles step.
  const [draft, setDraft] = useState<Record<string, string>>({ passwordMode: 'manual' });
  if (details) {
    return (
      <RolesSheet title="Assign role" intro="Step 2 of 2: choose one or more roles for this user." initial={[]} submit="Create user" onClose={() => setDetails(null)} onSubmit={async (roles) => {
        const result = await userAction('create', { ...details, roles });
        if (!result.ok) return result.error;
        said('User added', result.message);
        onDone();
        return null;
      }} />
    );
  }
  return (
    <FormSheet
      title="Add user"
      intro="Step 1 of 2: their details and password. Their login details are emailed to them."
      fields={[
        ...DETAIL_FIELDS,
        { key: 'passwordMode', label: 'Password', kind: 'select', required: true, options: [{ value: 'manual', label: 'Set manually' }, { value: 'generated', label: 'Generate automatically' }] },
        { key: 'password', label: 'Password', kind: 'password', required: true, hint: PASSWORD_HINT, show: (v) => v.passwordMode === 'manual' },
      ]}
      initial={draft}
      submit="Next: roles"
      onClose={onClose}
      onSubmit={async (values) => {
        if (values.passwordMode === 'manual' && !strong(values.password ?? '')) return `Use ${PASSWORD_HINT.charAt(0).toLowerCase()}${PASSWORD_HINT.slice(1)}`;
        setDraft(values);
        setDetails({ ...values, password: values.passwordMode === 'manual' ? values.password : '' });
        return null;
      }}
    />
  );
}

/** UserWindow in the web: details, a new password (kept, set or generated) and the WhatsApp bot TPIN. */
function EditUser({ user, onClose, onDone }: { user: ManagedUser; onClose: () => void; onDone: () => void }) {
  return (
    <FormSheet
      title={user.name}
      intro={user.email}
      fields={[
        ...DETAIL_FIELDS,
        { key: 'passwordMode', label: 'Password', kind: 'select', required: true, options: [{ value: 'none', label: 'Keep current password' }, { value: 'manual', label: 'Set manually' }, { value: 'generated', label: 'Generate automatically' }] },
        { key: 'password', label: 'New password', kind: 'password', required: true, hint: PASSWORD_HINT, show: (v) => v.passwordMode === 'manual' },
        {
          key: 'tpinMode',
          label: `WhatsApp bot TPIN${user.hasTpin ? ' (currently set)' : ' (not set)'}`,
          kind: 'select',
          required: true,
          options: [{ value: 'none', label: 'Keep current' }, { value: 'manual', label: 'Set manually' }, { value: 'generated', label: 'Generate automatically' }, ...(user.hasTpin ? [{ value: 'remove', label: 'Remove access' }] : [])],
          hint: 'The PIN this person types into WhatsApp after "Hey Bot". It is shown once after saving, never emailed.',
        },
        { key: 'tpin', label: 'TPIN (4–6 digits)', kind: 'number', required: true, max: 6, show: (v) => v.tpinMode === 'manual' },
      ]}
      initial={{ firstName: user.firstName, lastName: user.lastName, email: user.email === '—' ? '' : user.email, phone: user.phone === '—' ? '' : user.phone, passwordMode: 'none', tpinMode: 'none' }}
      submit="Save changes"
      onClose={onClose}
      onSubmit={async (values) => {
        if (values.passwordMode === 'manual' && !strong(values.password ?? '')) return `Use ${PASSWORD_HINT.charAt(0).toLowerCase()}${PASSWORD_HINT.slice(1)}`;
        if (values.tpinMode === 'manual' && !/^\d{4,6}$/.test(values.tpin ?? '')) return 'The WhatsApp TPIN must be 4 to 6 digits.';
        const result = await userAction('update', { userId: user.id, ...values });
        if (!result.ok) return result.error;
        // A new TPIN is in this message, shown once, as on the web.
        said('Saved', result.message);
        onDone();
        return null;
      }}
    />
  );
}

/** The roles as tick boxes (the web's role step and UserRolesEditor). Returns what went wrong, or null. */
function RolesSheet({ title, intro, initial, submit, onClose, onSubmit }: { title: string; intro?: string; initial: string[]; submit: string; onClose: () => void; onSubmit: (roles: string[]) => Promise<string | null> }) {
  const theme = useTheme();
  const [roles, setRoles] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const toggle = (r: string) => setRoles(roles.includes(r) ? roles.filter((x) => x !== r) : [...roles, r]);
  const save = async () => {
    if (busy) return;
    if (!roles.length) return setProblem('Choose at least one role.');
    setBusy(true);
    const error = await onSubmit(APP_ROLES.filter((r) => roles.includes(r))).catch(() => 'Something went wrong. Try again.');
    setBusy(false);
    setProblem(error);
  };
  return (
    <Sheet
      title={title}
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <Pressable onPress={() => void save()} style={({ pressed }) => [styles.button, { backgroundColor: theme.accent }, pressed && styles.pressed]}>
          <ThemedText style={styles.buttonText}>{busy ? 'Saving…' : submit}</ThemedText>
        </Pressable>
      }>
      {!!intro && <ThemedText style={[styles.text, styles.pad]} themeColor="textSecondary">{intro}</ThemedText>}
      {APP_ROLES.map((r) => (
        <SheetRow key={r} icon={roles.includes(r) ? 'checkbox' : 'square-outline'} active={roles.includes(r)} label={ROLE_LABELS[r]} onPress={() => toggle(r)} />
      ))}
      {!!problem && <View style={styles.pad}><ErrorNotice message={problem} /></View>}
    </Sheet>
  );
}

/** DeleteUserDialog in the web: what they hold, an optional download of their leads, and where it all goes. */
function DeleteUser({ user, data, onClose, onDone }: { user: ManagedUser; data: UsersData; onClose: () => void; onDone: () => void }) {
  const load = useCallback(() => deletionPreview(user.id), [user.id]);
  const { data: got, error, loading } = useServerData(load);
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState('');
  const preview = got?.preview;

  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloaded('');
    const result = await userLeadExport(user.id);
    if (!result.ok) {
      setDownloading(false);
      return setDownloaded(result.error);
    }
    try {
      await shareExcel({
        title: `${user.name} lead assignments`,
        head: ['Lead Number', 'Full Name', 'Email', 'Phone', 'Product', 'Stage', 'Activity Resolution', 'Assigned At', 'Focused On', 'Status'],
        rows: result.rows.map((r) => [r.leadNumber, r.fullName, r.email, r.phone, r.product, r.stage, r.resolution, r.assignedAt, r.focusedOn, r.status]),
      });
      setDownloaded(result.isTruncated ? 'The first 5,000 assignment records were downloaded.' : `${result.rows.length} assignment record${result.rows.length === 1 ? '' : 's'} downloaded.`);
    } catch (e) {
      setDownloaded(e instanceof Error ? e.message : 'Unable to download the assigned lead data.');
    }
    setDownloading(false);
  };

  if (!preview) {
    return (
      <Sheet title={`Delete ${user.name}?`} onClose={onClose}>
        <View style={styles.pad}>{loading ? <ThemedText style={styles.text} themeColor="textSecondary">Loading assigned CRM work…</ThemedText> : <ErrorNotice message={error ?? 'Unable to load the deletion preview.'} />}</View>
      </Sheet>
    );
  }
  const needsTransfer = !!(preview.allAssignments || preview.directlyOwnedLeads);
  const needsPartner = !!preview.channelPartnerLeads;
  const blocked = preview.teamsManaged > 0 || preview.seniorAmbassadorLinks > 0;
  const others = data.transferUsers.filter((u) => u.id !== user.id);
  const ambassadors = data.transferAmbassadors.filter((u) => u.id !== user.id);
  const s = (n: number) => (n === 1 ? '' : 's');
  return (
    <FormSheet
      title={`Delete ${user.name}?`}
      intro="Review ownership first. This permanently removes login access; it does not delete CRM leads or activity history."
      fields={[
        {
          key: 'transferToUserId',
          label: 'Move assigned CRM work',
          kind: 'select',
          required: needsTransfer,
          options: [{ value: UNASSIGNED_POOL_VALUE, label: 'Return all work to the unassigned pool' }, ...others.map((u) => ({ value: u.id, label: u.name }))],
          hint: needsTransfer ? "Choose a CRM user to transfer ownership, or return the work to its product's unassigned pool." : 'No transfer needed.',
        },
        ...(needsPartner
          ? [{
              key: 'transferAmbassadorToUserId',
              label: 'Reassign Channel Partner leads',
              kind: 'select' as const,
              required: true,
              options: [{ value: UNASSIGNED_POOL_VALUE, label: "Remove as Channel Partner (don't reassign)" }, ...ambassadors.map((u) => ({ value: u.id, label: u.name }))],
              hint: `This user is the referring Ambassador (Channel Partner) on ${preview.channelPartnerLeads} lead${s(preview.channelPartnerLeads)}. Choose another Ambassador to get the credit, or remove the link.`,
            }]
          : []),
      ]}
      submit={blocked ? 'Cannot delete yet' : 'Move work and delete user'}
      busyLabel="Deleting…"
      onClose={onClose}
      onSubmit={async (values) => {
        if (blocked) return 'Reassign the team or Junior Ambassadors first.';
        const result = await userAction('delete', { userId: user.id, ...values });
        if (!result.ok) return result.error;
        said('User deleted', result.message);
        onDone();
        return null;
      }}>
      <View style={styles.gap}>
        <Tiles
          items={[
            { icon: 'briefcase-outline', label: 'Active assigned work', value: preview.activeAssignments, tone: 'slate' },
            { icon: 'list-outline', label: 'Lead Master', value: preview.leadMaster, tone: 'sky' },
            { icon: 'locate-outline', label: 'Focused Leads today', value: preview.focusedLeads, tone: 'butter' },
            { icon: 'people-outline', label: 'Ambassadors', value: preview.ambassadors, tone: 'peach' },
            { icon: 'git-network-outline', label: 'Channel Partner leads', value: preview.channelPartnerLeads, tone: 'lav' },
          ]}
        />
        <Note>{`${preview.allAssignments} total product-assignment record${s(preview.allAssignments)} and ${preview.directlyOwnedLeads} legacy lead owner record${s(preview.directlyOwnedLeads)} will be transferred.`}</Note>
        {blocked && (
          <ErrorNotice message={`${preview.teamsManaged > 0 ? 'This user manages a sales team. Reassign or remove that team before deletion. ' : ''}${preview.seniorAmbassadorLinks > 0 ? 'This user is a Senior Ambassador; reassign Junior Ambassadors before deletion.' : ''}`.trim()} />
        )}
        <View style={styles.row}><SmallButton icon="download-outline" label={downloading ? 'Preparing…' : 'Optional backup: download their leads'} onPress={() => void download()} /></View>
        {!!downloaded && <Note>{downloaded}</Note>}
      </View>
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  small: { fontSize: 12.5, lineHeight: 17 },
  text: { fontSize: 14, lineHeight: 20 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  pad: { padding: 16 },
  gap: { gap: 10 },
  button: { flex: 1, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 14.5, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
