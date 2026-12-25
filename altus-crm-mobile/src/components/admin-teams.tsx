import { useState, type ReactNode } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { Avatar } from '@/components/avatar';
import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { loadTeams, primaryRole, roleLabel, teamAction, type Team, type TeamPerson, type TeamsData } from '@/lib/admin-panel';
import { useServerData } from '@/lib/ambassador-workspace';

// Admin Panel → Teams (AdminTeamsPage in the web's components/crm2/teams-board.tsx): a column for people with no
// manager, then one per team under its manager. The web drags a card to another column; here a tap on the card
// asks where to move it. New / Edit / Delete team is the web's TeamForm (app/dashboard/team/team-form.tsx).

const said = (title: string, message: string) => Alert.alert(title, message);

export function AdminTeams() {
  const theme = useTheme();
  const { data, error, loading, reload } = useServerData(loadTeams);
  const [moving, setMoving] = useState<TeamPerson | null>(null);
  const [editing, setEditing] = useState<'new' | Team | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };

  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Could not load Teams.'} onRetry={() => void reload()} />;
  if (!data.teamsReady) return <EmptyNotice text="Teams aren't set up yet. Apply the crm_teams / crm_team_members migration in Supabase, then reload." />;

  const byId = new Map(data.people.map((p) => [p.id, p]));
  const teamOf = new Map<string, string>();
  data.teams.forEach((t) => t.memberIds.forEach((id) => teamOf.set(id, t.id)));
  const reports = new Map<string, number>();
  data.teams.forEach((t) => reports.set(t.managerId, (reports.get(t.managerId) ?? 0) + t.memberIds.length));
  const noManager = data.people.filter((p) => !teamOf.has(p.id) && !p.suspended);

  const move = async (person: TeamPerson, toTeamId: string | null) => {
    setMoving(null);
    const fromTeamId = teamOf.get(person.id) ?? null;
    if (fromTeamId === toTeamId) return;
    const result = await teamAction('move', { personId: person.id, fromTeamId, toTeamId });
    if (!result.ok) return said("Couldn't move", result.error);
    void reload();
  };
  const card = (id: string) => {
    const p = byId.get(id);
    if (!p) return null;
    const role = primaryRole(p.roles);
    const n = reports.get(p.id) ?? 0;
    return (
      <Pressable key={p.id} onPress={() => setMoving(p)} style={({ pressed }) => [styles.card, { borderColor: theme.border, backgroundColor: pressed ? theme.backgroundElement : theme.card }]}>
        <View style={styles.person}>
          <Avatar name={p.name} size={30} />
          <ThemedText style={[styles.name, styles.flex]} numberOfLines={1}>{p.name}</ThemedText>
          {n > 0 && <TonePill tone="lav" label={`${n} reports`} />}
        </View>
        <View style={styles.row}><TonePill tone={role === 'sales_manager' ? 'sky' : role === 'admin' ? 'rose' : 'slate'} label={p.roles.length ? roleLabel(role) : 'No role'} /></View>
      </Pressable>
    );
  };

  return (
    <>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
        {!!error && <ErrorNotice message={error} onRetry={() => void reload()} />}
        <View style={styles.row}><SmallButton icon="add" label="New team" onPress={() => setEditing('new')} /></View>
        <Note>Tap a person to move them to another team.</Note>
        <Column title="No manager" count={noManager.length} empty="Nobody without a team.">{noManager.map((p) => card(p.id))}</Column>
        {data.teams.map((t) => {
          const manager = byId.get(t.managerId);
          return (
            <Column key={t.id} title={manager?.name ?? 'Unknown'} sub={t.name} count={t.memberIds.length} empty="No members yet." onEdit={() => setEditing(t)}>
              {t.memberIds.map((id) => card(id))}
            </Column>
          );
        })}
      </ScrollView>
      {moving && (
        <Sheet title={`Move ${moving.name} to…`} onClose={() => setMoving(null)}>
          <SheetRow icon="remove-circle-outline" label="No manager" active={!teamOf.has(moving.id)} onPress={() => void move(moving, null)} />
          {data.teams.filter((t) => t.managerId !== moving.id).map((t) => (
            <SheetRow key={t.id} icon="people-outline" label={`${byId.get(t.managerId)?.name ?? 'Unknown'} · ${t.name}`} active={teamOf.get(moving.id) === t.id} onPress={() => void move(moving, t.id)} />
          ))}
        </Sheet>
      )}
      {editing && <TeamSheet data={data} team={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); void reload(); }} />}
    </>
  );
}

function Column({ title, sub, count, empty, onEdit, children }: { title: string; sub?: string; count: number; empty: string; onEdit?: () => void; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.column, { borderColor: theme.border, backgroundColor: theme.background }]}>
      <Pressable disabled={!onEdit} onPress={onEdit} style={styles.head}>
        {onEdit ? <Avatar name={title} size={30} /> : <TonePill tone="slate" label={title} />}
        <View style={styles.flex}>
          {!!onEdit && <ThemedText style={styles.name} numberOfLines={1}>{title}</ThemedText>}
          {!!sub && <ThemedText style={styles.small} themeColor="textSecondary" numberOfLines={1}>{sub}</ThemedText>}
        </View>
        <ThemedText style={styles.small} themeColor="textSecondary">{count}</ThemedText>
        {!!onEdit && <ThemedText style={styles.small} themeColor="accent">Edit</ThemedText>}
      </Pressable>
      {count ? children : <ThemedText style={[styles.small, styles.center]} themeColor="faint">{empty}</ThemedText>}
    </View>
  );
}

/** TeamForm in the web: name, sales manager, members; and Delete team. */
function TeamSheet({ data, team, onClose, onDone }: { data: TeamsData; team?: Team; onClose: () => void; onDone: () => void }) {
  const theme = useTheme();
  const [name, setName] = useState(team?.name ?? '');
  const [managerId, setManagerId] = useState(team?.managerId ?? '');
  const [selected, setSelected] = useState<string[]>(team?.memberIds ?? []);
  const [choosingManager, setChoosingManager] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The same people the web offers.
  const managers = data.people.filter((p) => (!p.suspended && p.roles.includes('sales_manager')) || p.id === team?.managerId);
  const members = data.people.filter((p) => p.id !== managerId && ((!p.suspended && p.roles.length > 0) || team?.memberIds.includes(p.id)));
  const manager = data.people.find((p) => p.id === managerId);

  const save = async () => {
    if (busy) return;
    if (!name.trim()) return setProblem('Enter a team name of up to 100 characters.');
    if (!managerId) return setProblem('Choose a sales manager.');
    setBusy(true);
    const result = await teamAction('save', { teamId: team?.id ?? '', name: name.trim(), managerId, members: selected });
    setBusy(false);
    if (!result.ok) return setProblem(result.error);
    said(team ? 'Team saved' : 'Team created', result.message);
    onDone();
  };
  const remove = () => {
    if (!team) return;
    Alert.alert(`Delete “${team.name}”?`, 'This removes the team and its member links only. CRM users and leads will remain unchanged.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const result = await teamAction('delete', { teamId: team.id });
          if (!result.ok) return said("Couldn't delete the team", result.error);
          said('Team deleted', result.message);
          onDone();
        },
      },
    ]);
  };

  if (choosingManager) {
    return (
      <Sheet title="Sales manager" onClose={() => setChoosingManager(false)}>
        {managers.map((p) => (
          <SheetRow
            key={p.id}
            icon="person-outline"
            active={p.id === managerId}
            label={`${p.name}${p.suspended || !p.roles.includes('sales_manager') ? ' (unavailable — choose another manager)' : ''}`}
            onPress={() => { setManagerId(p.id); setSelected((ids) => ids.filter((id) => id !== p.id)); setChoosingManager(false); }}
          />
        ))}
        {!managers.length && <EmptyNotice text="Assign the Sales Manager role to an active user on the Users page first." />}
      </Sheet>
    );
  }
  return (
    <Sheet
      title={team ? `Edit ${team.name}` : 'Create team'}
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <Pressable onPress={() => void save()} style={({ pressed }) => [styles.button, { backgroundColor: theme.accent }, pressed && styles.pressed]}>
          <ThemedText style={styles.buttonText}>{busy ? 'Saving…' : team ? 'Save changes' : 'Create team'}</ThemedText>
        </Pressable>
      }>
      <View style={styles.form}>
        <ThemedText style={styles.label} themeColor="textSecondary">Team name *</ThemedText>
        <TextInput value={name} onChangeText={(v) => { setName(v); setProblem(null); }} maxLength={100} placeholder="e.g. Sales Team A" placeholderTextColor={theme.faint} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        <ThemedText style={styles.label} themeColor="textSecondary">Sales manager *</ThemedText>
        <Pressable onPress={() => setChoosingManager(true)} style={[styles.input, { borderColor: theme.border }]}>
          <ThemedText style={styles.text} themeColor={manager ? 'text' : 'faint'}>{manager?.name ?? 'Select a sales manager'}</ThemedText>
        </Pressable>
        <ThemedText style={styles.label} themeColor="textSecondary">{`Team members (${selected.length})`}</ThemedText>
      </View>
      {members.map((p) => {
        const on = selected.includes(p.id);
        const note = p.suspended ? ' (suspended — remove to save)' : !p.roles.length ? ' (no role — remove to save)' : '';
        return <SheetRow key={p.id} icon={on ? 'checkbox' : 'square-outline'} active={on} label={`${p.name}${note}`} onPress={() => setSelected(on ? selected.filter((id) => id !== p.id) : [...selected, p.id])} />;
      })}
      {!members.length && <EmptyNotice text="No members available." />}
      <View style={styles.form}>
        {!!problem && <ErrorNotice message={problem} />}
        {!!team && (
          <>
            <View style={styles.row}><SmallButton icon="trash-outline" label="Delete team" onPress={remove} /></View>
            <Note>This only removes the team and its membership links. Users and lead assignments are kept.</Note>
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, gap: 10, paddingBottom: ADD_LEAD_SPACE },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  column: { borderWidth: 1, borderRadius: 16, padding: 8, gap: 6, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingVertical: 4 },
  card: { borderWidth: 1, borderRadius: 16, padding: 10, gap: 6, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  small: { fontSize: 12.5, lineHeight: 17 },
  text: { fontSize: 14.5, lineHeight: 20 },
  center: { textAlign: 'center', paddingVertical: 8 },
  form: { padding: 16, gap: 8 },
  label: { fontSize: 12.5, lineHeight: 17, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14.5 },
  button: { flex: 1, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 14.5, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
