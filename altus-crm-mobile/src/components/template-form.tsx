import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import { SmallButton } from '@/components/dash-ui';
import { FormSheet } from '@/components/form-sheet';
import { Sheet } from '@/components/sheet';
import { EmptyNotice, ErrorNotice } from '@/components/states';
import { editableTemplates, saveTemplate, type EditableTemplate, type TemplateProduct } from '@/lib/crm-actions';
import { productLabel } from '@/lib/table';

// templateVariables in the web's app/lib/message-templates.ts.
const VARIABLES = ['first_name', 'last_name', 'full_name', 'product'];

type Props = { /** Absent for a new template. */ id?: string; onClose: () => void; onSaved: () => void };
/** Add, change or delete a message template. The whole team uses them. */
export function TemplateSheet({ id, onClose, onSaved }: Props) {
  const [data, setData] = useState<{ templates: EditableTemplate[]; products: TemplateProduct[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const result = await editableTemplates();
    setError(result.ok ? null : result.error);
    if (result.ok) setData(result);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set once the server answers
    void load();
  }, [load]);

  const template = data?.templates.find((t) => t.id === id);
  if (!data || (id && !template)) {
    return (
      <Sheet title={id ? 'Edit template' : 'Add template'} onClose={onClose}>
        <View style={styles.body}>{error ? <ErrorNotice message={error} onRetry={() => void load()} /> : data ? <EmptyNotice text="This template no longer exists." /> : <ActivityIndicator />}</View>
      </Sheet>
    );
  }
  const done = (title: string, message: string) => {
    onClose();
    onSaved();
    Alert.alert(title, message);
  };
  const remove = () =>
    Alert.alert('Delete this template?', 'It disappears for the whole team.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void (async () => {
        const result = await saveTemplate({ action: 'delete', id: id ?? '' });
        if (result.ok) done('Template deleted', result.message);
        else Alert.alert("Couldn't delete it", result.error);
      })() },
    ]);
  const stagesOf = (productId: string) => data.products.find((p) => p.id === productId)?.stages ?? [];

  return (
    <FormSheet
      title={template ? 'Edit template' : 'Add template'}
      intro="The whole team can use and change this template."
      fields={(values) => [
        { key: 'channel', label: 'Channel', kind: 'select', required: true, options: [{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'email', label: 'Email' }] },
        { key: 'productId', label: 'Product', kind: 'select', required: true, options: data.products.map((p) => ({ value: p.id, label: productLabel(p.code) })) },
        { key: 'stageId', label: 'Stage (empty: all stages)', kind: 'select', options: stagesOf(values.productId).map((s) => ({ value: s.id, label: s.name })), show: (v) => stagesOf(v.productId).length > 0 },
        { key: 'name', label: 'Template name', required: true, max: 100 },
        { key: 'subject', label: 'Subject', required: true, max: 200, show: (v) => v.channel === 'email' },
        { key: 'body', label: 'Message', kind: 'long', required: true, max: 10000, hint: `Filled in for each lead: ${VARIABLES.map((v) => `{{${v}}}`).join(' ')}` },
      ]}
      initial={template ? { channel: template.channel, productId: template.productId, stageId: template.stageId ?? '', name: template.name, subject: template.subject ?? '', body: template.body } : { channel: 'whatsapp' }}
      submit="Save template"
      onClose={onClose}
      onSubmit={async (values) => {
        // A stage of the product chosen before doesn't belong to this one.
        const stageId = stagesOf(values.productId).some((s) => s.id === values.stageId) ? values.stageId : '';
        const result = await saveTemplate({ ...values, stageId, id: id ?? '' });
        if (!result.ok) return result.error;
        done('Template saved', result.message);
        return null;
      }}>
      {template?.canDelete && <View style={styles.row}><SmallButton icon="trash-outline" label="Delete template" onPress={remove} /></View>}
    </FormSheet>
  );
}

const styles = StyleSheet.create({ body: { padding: 16 }, row: { flexDirection: 'row' } });
