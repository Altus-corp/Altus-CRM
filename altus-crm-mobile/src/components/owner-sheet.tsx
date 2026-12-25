import { useState } from 'react';
import { Alert, StyleSheet, TextInput, View } from 'react-native';

import { Sheet, SheetRow } from '@/components/sheet';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { adminAssign } from '@/lib/crm-actions';
import { useData } from '@/lib/data-context';
import { assignees } from '@/lib/team-metrics';
import { isManager, type MyLeadRow } from '@/types/api';

// The web's "Sales person" choice (assignableOpts). Admin: anyone with a sales role or admin, or back to the
// unassigned pool. Sales manager: themselves and their team, and no pool (the server allows that to an admin only).

type PickerProps = { current?: string | null; onPick: (id: string | null) => void; onClose: () => void };
export function OwnerPicker({ current, onPick, onClose }: PickerProps) {
  const theme = useTheme();
  const { dash } = useData();
  const { user } = useAuth();
  const manager = isManager(user?.roles ?? []);
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const team = dash?.scope ?? [];
  const people = assignees(dash?.people ?? []).filter((p) => (!manager || team.includes(p.id)) && p.name.toLowerCase().includes(term));
  return (
    <Sheet title="Sales person" onClose={onClose}>
      <View style={styles.form}>
        <TextInput value={search} onChangeText={setSearch} placeholder="Search people…" placeholderTextColor={theme.faint} autoCorrect={false} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
      </View>
      {!term && !manager && <SheetRow icon="file-tray-outline" label="Unassigned pool" active={current === null} onPress={() => onPick(null)} />}
      {people.map((p) => <SheetRow key={p.id} icon="person-outline" label={p.name} active={p.id === current} onPress={() => onPick(p.id)} />)}
    </Sheet>
  );
}

/** One lead: pick, confirm, save. */
export function OwnerSheet({ lead, onClose, onSaved }: { lead: MyLeadRow; onClose: () => void; onSaved: () => void }) {
  const { dash } = useData();
  const [busy, setBusy] = useState(false);
  const current = lead.ownerId ?? null;
  const save = async (id: string | null) => {
    setBusy(true);
    const result = id ? await adminAssign(current ? 'reassign' : 'assign', [lead.assignmentId], id) : await adminAssign('pool', [lead.assignmentId]);
    setBusy(false);
    if (!result.ok) return Alert.alert("Couldn't change the sales person", result.error);
    onSaved();
    onClose();
  };
  const pick = (id: string | null) => {
    if (busy || id === current) return onClose();
    const name = id ? (dash?.people ?? []).find((p) => p.id === id)?.name ?? 'this person' : 'the unassigned pool';
    Alert.alert(id ? `Give this lead to ${name}?` : 'Return to the unassigned pool?', id ? 'They become its sales person.' : 'It leaves its sales person and waits in the pool.', [
      { text: 'Cancel', style: 'cancel' },
      { text: id ? 'Give' : 'Return', onPress: () => void save(id) },
    ]);
  };
  return <OwnerPicker current={current} onPick={pick} onClose={onClose} />;
}

const styles = StyleSheet.create({
  form: { padding: 16 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14.5 },
});
