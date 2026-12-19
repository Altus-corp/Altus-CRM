import { useState } from 'react';
import { Alert } from 'react-native';

import { FormSheet, type FormField } from '@/components/form-sheet';
import { Sheet, SheetRow } from '@/components/sheet';
import { saveTargets } from '@/lib/crm-actions';
import { useData } from '@/lib/data-context';
import { defaultTargets } from '@/lib/extras';
import { ACTIVITY_TARGET_GROUPS } from '@/lib/metrics';
import { personName } from '@/lib/team-metrics';

// Admin: the web's Targets Setup for one person (PersonTargetsModal in components/crm2/dashboards.tsx). Weekly numbers,
// except calls on focused leads, which are daily — the cadences the web saves them in. Calls per day, and an
// ambassador's leads added per week, are the numbers the web's Targets Setup table edits in place.
const CALLS: FormField = { key: 'calls_per_day', label: 'Calls (per day)', kind: 'number', required: true };
const LEADS: FormField = { key: 'leads', label: 'Leads added (per week)', kind: 'number', required: true };

const FIELDS: FormField[] = [
  { key: 'demos', label: 'Demos / meetings / pitches (per week)', kind: 'number', required: true },
  { key: 'references_per_week', label: 'References (per week)', kind: 'number', required: true },
  { key: 'ambassadors', label: 'Ambassadors appointed (per week)', kind: 'number', required: true },
  { key: 'meetings', label: 'Meetings scheduled, link sent (per week)', kind: 'number', required: true },
  { key: 'focused_calls', label: 'Calls on focused leads (per day)', kind: 'number', required: true },
  ...ACTIVITY_TARGET_GROUPS.map((g): FormField => ({ key: `activity.${g.key}`, label: `${g.label} (per week)`, kind: 'number', hint: '0 = not tracked' })),
];

export function TargetEditor({ users, onClose }: { users: string[]; onClose: () => void }) {
  const { dash, refresh } = useData();
  const [person, setPerson] = useState<string | null>(users.length === 1 ? users[0] : null);
  const people = dash?.people ?? [];
  if (!person) {
    return (
      <Sheet title="Edit targets for…" onClose={onClose}>
        {users.map((id) => ({ id, name: personName(people, id) })).sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
          <SheetRow key={p.id} icon="person-outline" label={p.name} onPress={() => setPerson(p.id)} />
        ))}
      </Sheet>
    );
  }
  const t = dash?.targetsBy?.[person] ?? defaultTargets();
  const ambassador = !!people.find((p) => p.id === person)?.roles.includes('ambassador');
  const initial: Record<string, string> = {
    demos: String(t.demos),
    references_per_week: String(t.references),
    ambassadors: String(t.ambassadors),
    meetings: String(t.meetings),
    focused_calls: String(t.focusedCalls),
    calls_per_day: String(t.callsPerDay),
    leads: String(t.leads),
    ...Object.fromEntries(ACTIVITY_TARGET_GROUPS.map((g) => [`activity.${g.key}`, String(t.activity[g.key] ?? 0)])),
  };
  return (
    <FormSheet
      title={`Targets · ${personName(people, person)}`}
      intro="The same targets as the web's Targets Setup."
      fields={[...(ambassador ? [LEADS] : []), CALLS, ...FIELDS]}
      initial={initial}
      submit="Save targets"
      onClose={onClose}
      onSubmit={async (values) => {
        const num = (key: string) => Math.max(0, Math.round(Number(values[key]) || 0));
        if (Object.entries(values).some(([, v]) => v.trim() && !/^\d+$/.test(v.trim()))) return 'Use whole numbers, 0 or more.';
        const result = await saveTargets(person, {
          demos: num('demos'),
          references_per_week: num('references_per_week'),
          ambassadors: num('ambassadors'),
          meetings: num('meetings'),
          focused_calls: num('focused_calls'),
          calls_per_day: num('calls_per_day'),
          ...(ambassador ? { leads: num('leads') } : {}),
          activity_targets: Object.fromEntries(ACTIVITY_TARGET_GROUPS.map((g) => [g.key, num(`activity.${g.key}`)])),
        });
        if (!result.ok) return result.error;
        onClose();
        void refresh();
        Alert.alert('Targets saved', result.message);
        return null;
      }}
    />
  );
}
