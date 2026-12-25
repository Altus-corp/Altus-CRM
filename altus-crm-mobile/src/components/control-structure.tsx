import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, TextInput, View } from 'react-native';

import { Card, Page, Row, styles as base } from '@/components/control-settings';
import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { FormSheet, type FormField } from '@/components/form-sheet';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useServerData } from '@/lib/ambassador-workspace';
import {
  controlForm, loadColumns, loadDropdowns, loadProducts, productUsage,
  type ControlColumn, type ControlDropdown, type ControlProduct, type ControlStage, type FieldType,
} from '@/lib/control-panel';
import { productLabel } from '@/lib/table';

// Control Panel → Columns management, Product management and Dropdown management (the web's
// components/leads/columns-management.tsx, lead-configuration.tsx and dropdown-management.tsx). Every save is the
// web's own form action with the same field names.

const said = (title: string, message: string) => Alert.alert(title, message);
type Run = (name: string, fields: Record<string, string | string[]>) => Promise<string | null>;
/** Runs one of the web's forms and reloads; returns what went wrong, or null. */
const useRun = (reload: () => Promise<unknown>): Run => useCallback(async (name, fields) => {
  const r = await controlForm(name, fields);
  if (!r.ok) return r.error;
  void reload();
  return null;
}, [reload]);
const ask = (title: string, message: string, label: string, go: () => void) =>
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: label, style: 'destructive', onPress: go }]);
const alertIf = (error: string | null, title = "Couldn't save") => { if (error) said(title, error); };

/* ---------- Columns management ---------- */
const SOURCE: Record<ControlColumn['source'], string> = { standard: 'Lead details', product: 'Product configuration', stage: 'Product configuration', resolution: 'Product configuration', custom: 'Custom field', bant: 'Lead qualification (BANT)' };
const TYPES: { value: FieldType; label: string }[] = [
  { value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'dropdown', label: 'Dropdown' },
  { value: 'checkbox', label: 'Checkbox' }, { value: 'textarea', label: 'Long text' }, { value: 'link', label: 'Link' },
];
const typeLabel = (t: FieldType) => (t === 'textarea' ? 'Text area' : TYPES.find((x) => x.value === t)?.label ?? t);
/** LEAD_ADDRESS_FIELD_DEFINITIONS in the web's app/lib/lead-address-fields.ts: system columns, not editable here. */
const ADDRESS = /^(address_line_[1-4]|country|state|city|pincode|nearby_landmark|google_map)$/;
const COLUMN_FIELDS = (v: Record<string, string>): FormField[] => [
  { key: 'label', label: 'Column name', required: true, placeholder: 'e.g. City' },
  { key: 'fieldType', label: 'Field type', kind: 'select', options: TYPES, required: true },
  { key: 'options', label: 'Options', kind: 'long', required: true, placeholder: 'One option per line\nExample: Mumbai\nDelhi', show: () => v.fieldType === 'dropdown' },
  { key: 'isRequired', label: 'Required', kind: 'switch' },
];
const columnForm = (v: Record<string, string>) => ({ label: v.label ?? '', fieldType: v.fieldType ?? 'text', options: v.options ?? '', ...(v.isRequired === 'yes' ? { isRequired: 'on' } : {}) });
type ColumnFilter = 'all' | 'visible' | 'hidden' | 'standard' | 'product' | 'custom';

export function ControlColumns() {
  const theme = useTheme();
  const { data, error, loading, reload } = useServerData(loadColumns);
  const run = useRun(reload);
  const [filter, setFilter] = useState<ColumnFilter>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ControlColumn | null>(null);
  const [form, setForm] = useState<'add' | 'full' | ControlColumn | null>(null);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load the columns.'} onRetry={() => void reload()} />;
  if (!data.ready) return <ErrorNotice message="Columns management is unavailable. Run the lead table columns migration first." />;
  const cols = data.columns;
  const visible = cols.filter((c) => c.is_visible).length;
  const isProduct = (c: ControlColumn) => ['product', 'stage', 'resolution'].includes(c.source);
  const filters: { id: ColumnFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: cols.length }, { id: 'visible', label: 'Visible', count: visible }, { id: 'hidden', label: 'Hidden', count: cols.length - visible },
    { id: 'standard', label: 'Lead details', count: cols.filter((c) => c.source === 'standard').length },
    { id: 'product', label: 'Product', count: cols.filter(isProduct).length }, { id: 'custom', label: 'Custom', count: cols.filter((c) => c.source === 'custom').length },
  ];
  const q = query.trim().toLowerCase();
  const shown = cols.filter((c) => c.label.toLowerCase().includes(q) && (filter === 'all' || (filter === 'visible' && c.is_visible) || (filter === 'hidden' && !c.is_visible) || (filter === 'standard' && c.source === 'standard') || (filter === 'product' && isProduct(c)) || (filter === 'custom' && c.source === 'custom')));
  const system = (c: ControlColumn) => ADDRESS.test(c.field_key);
  const move = (c: ControlColumn, by: -1 | 1) => {
    const i = cols.findIndex((x) => x.id === c.id);
    const target = cols[i + by];
    if (target) void run('reorderLeadTableColumns', { draggedId: c.id, targetId: target.id }).then((e) => alertIf(e));
  };
  return (
    <>
      <Page reload={reload}>
        <Card title="Columns management" sub="Choose and organize the fields that appear in the Leads table.">
          <View style={base.line}>
            <TonePill tone="mint" label={`${visible} visible`} /><TonePill tone="sky" label={`${cols.length - visible} hidden`} /><TonePill tone="slate" label={`${cols.length} total`} />
          </View>
          <View style={base.wrap}>
            <SmallButton icon="add" label="Add column" onPress={() => setForm('add')} />
            <SmallButton icon="person-outline" label="Add Full Name column" onPress={() => setForm('full')} />
          </View>
        </Card>
        <TextInput value={query} onChangeText={setQuery} placeholder="Search columns..." placeholderTextColor={theme.textSecondary} autoCorrect={false} style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]} />
        <View style={base.wrap}>{filters.map((f) => <SmallButton key={f.id} icon={filter === f.id ? 'radio-button-on' : 'radio-button-off'} active={filter === f.id} label={`${f.label} (${f.count})`} onPress={() => setFilter(f.id)} />)}</View>
        <Card>
          {shown.map((c) => (
            <Row
              key={c.id}
              label={`${c.position}. ${c.field_key === 'stage' && c.source === 'stage' ? 'Life Cycle' : c.label}${c.source === 'standard' || c.source === 'bant' || system(c) ? '  · SYSTEM' : ''}`}
              sub={`${c.source === 'bant' ? 'Qualification' : typeLabel(c.field_type)} · ${SOURCE[c.source]}${c.is_required ? ' · Required' : ''}`}
              right={<TonePill tone={c.is_visible ? 'mint' : 'slate'} label={c.is_visible ? 'Visible' : 'Hidden'} />}
              onPress={() => setOpen(c)}
            />
          ))}
          {!shown.length && <Note>No columns match your search.</Note>}
        </Card>
      </Page>
      {open && (
        <Sheet title={open.label} onClose={() => setOpen(null)}>
          <SheetRow icon={open.is_visible ? 'eye-off-outline' : 'eye-outline'} label={open.is_visible ? 'Hide column' : 'Show column'} onPress={() => { const c = open; setOpen(null); void run('updateLeadTableColumn', { columnId: c.id, isVisible: String(!c.is_visible) }).then((e) => alertIf(e)); }} />
          <SheetRow icon={open.is_required ? 'remove-circle-outline' : 'alert-circle-outline'} label={open.is_required ? 'Make optional' : 'Make required'} onPress={() => { const c = open; setOpen(null); void run('updateLeadTableColumnRequired', { columnId: c.id, isRequired: String(!c.is_required) }).then((e) => alertIf(e)); }} />
          <SheetRow icon="arrow-up" label="Move up" onPress={() => { const c = open; setOpen(null); move(c, -1); }} />
          <SheetRow icon="arrow-down" label="Move down" onPress={() => { const c = open; setOpen(null); move(c, 1); }} />
          {open.source !== 'bant' && !system(open) && <SheetRow icon="create-outline" label="Edit column" onPress={() => { setForm(open); setOpen(null); }} />}
          {open.source === 'custom' && !open.is_required && !system(open) && (
            <SheetRow icon="trash-outline" label="Delete column" onPress={() => { const c = open; setOpen(null); ask(`Delete "${c.label}"?`, 'This removes the column from every lead.', 'Delete', () => void run('deleteLeadTableColumn', { columnId: c.id }).then((e) => alertIf(e))); }} />
          )}
        </Sheet>
      )}
      {form === 'full' && (
        <FormSheet title="Add Full Name" intro="First Name + Last Name. This is display-only. CSV templates and imports still use the separate First Name and Last Name fields." fields={[{ key: 'label', label: 'Column name', required: true }]} initial={{ label: 'Full Name' }} submit="Add Full Name" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('createLeadFullNameColumn', { label: v.label ?? '' }); if (!e) setForm(null); return e; }} />
      )}
      {form === 'add' && (
        <FormSheet title="Add custom column" intro="This field will be available in every lead." fields={COLUMN_FIELDS} initial={{ fieldType: 'text', isRequired: 'no' }} submit="Add column" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('createLeadTableColumn', columnForm(v)); if (!e) setForm(null); return e; }} />
      )}
      {!!form && typeof form === 'object' && (
        <FormSheet title="Edit column" intro="Update this field for every lead." fields={COLUMN_FIELDS} initial={{ label: form.label, fieldType: form.field_type, options: (form.options ?? []).join('\n'), isRequired: form.is_required ? 'yes' : 'no' }} submit="Save changes" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('editLeadTableColumn', { columnId: form.id, ...columnForm(v) }); if (!e) setForm(null); return e; }} />
      )}
    </>
  );
}

/* ---------- Product picker shared by Products and Dropdowns ---------- */
function ProductPick({ products, value, onPick }: { products: ControlProduct[]; value: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const current = products.find((p) => p.id === value);
  return (
    <>
      <Row label={current ? `${productLabel(current.code)} · ${current.name}` : 'Choose a product'} sub="Product" right={<SmallButton icon="chevron-down" label="Change" onPress={() => setOpen(true)} />} onPress={() => setOpen(true)} />
      {open && (
        <Sheet title="Product" onClose={() => setOpen(false)}>
          {products.map((p) => <SheetRow key={p.id} icon={p.id === value ? 'radio-button-on' : 'radio-button-off'} active={p.id === value} label={`${productLabel(p.code)} · ${p.name}`} onPress={() => { setOpen(false); onPick(p.id); }} />)}
        </Sheet>
      )}
    </>
  );
}

/* ---------- Product management ---------- */
export function ControlProducts() {
  const { data, error, loading, reload } = useServerData(loadProducts);
  const run = useRun(reload);
  const [picked, setPicked] = useState('');
  const [form, setForm] = useState<'product' | 'stage' | 'resolution' | ControlStage | null>(null);
  const [deleting, setDeleting] = useState(false);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load the products.'} onRetry={() => void reload()} />;
  if (!data.ready) return <ErrorNotice message="Product management is unavailable. Run the lead products migration first." />;
  const product = data.products.find((p) => p.id === picked) ?? data.products[0];
  const stages = product ? data.stages.filter((s) => s.product_id === product.id).sort((a, b) => a.position - b.position) : [];
  const resolutions = product ? data.resolutions.filter((r) => r.product_id === product.id) : [];
  const stageName = (id: string | null) => data.stages.find((s) => s.id === id)?.name;
  return (
    <>
      <Page reload={reload}>
        <Card title={product ? product.name : 'Create your first product'} sub={product ? 'Manage call stages and call resolutions for this product.' : 'Create a product, then add its stages and call resolutions here.'}>
          {!!product && <ProductPick products={data.products} value={product.id} onPick={setPicked} />}
          <View style={base.wrap}>
            <SmallButton icon="add" label="Add product" onPress={() => setForm('product')} />
            {!!product && <SmallButton icon="trash-outline" label="Delete product" onPress={() => setDeleting(true)} />}
          </View>
        </Card>
        {!!product && (
          <>
            <Card title={`Stages · ${stages.length}`} sub="Define the process stages.">
              {stages.map((s) => (
                <Row key={s.id} label={`${s.position}. ${s.name}`} right={<View style={base.wrap}>
                  <SmallButton icon="create-outline" label="Edit" onPress={() => setForm(s)} />
                  <SmallButton icon="trash-outline" label="Delete" onPress={() => ask(`Delete "${s.name}"?`, 'This stage is removed from this product.', 'Delete', () => void run('deleteLeadStage', { stageId: s.id }).then((e) => alertIf(e)))} />
                </View>} />
              ))}
              <View style={base.wrap}><SmallButton icon="add" label="Add stage" onPress={() => setForm('stage')} /></View>
            </Card>
            <Card title={`Call resolutions · ${resolutions.length}`} sub="Add reasons for call outcomes.">
              {resolutions.map((r) => (
                <Row
                  key={r.id}
                  label={r.resolution_name}
                  sub={[r.next_stage_id ? `Next stage: ${stageName(r.next_stage_id) ?? '—'}` : '', r.requires_follow_up ? `Follow-up${r.follow_up_after_hours ? ` after ${r.follow_up_after_hours}h` : ''}` : '', r.closes_lead ? 'Closes lead' : ''].filter(Boolean).join(' · ') || undefined}
                  right={<SmallButton icon="trash-outline" label="Remove" onPress={() => ask(`Remove "${r.resolution_name}"?`, 'It is removed from this product.', 'Remove', () => void run('deleteLeadProductResolution', { productResolutionId: r.id }).then((e) => alertIf(e)))} />}
                />
              ))}
              <View style={base.wrap}><SmallButton icon="add" label="Add resolution" onPress={() => setForm('resolution')} /></View>
            </Card>
          </>
        )}
      </Page>
      {form === 'product' && (
        <FormSheet title="Add product" fields={[{ key: 'code', label: 'Product code', required: true, placeholder: 'e.g. BSSO' }, { key: 'name', label: 'Product name', required: true }]} submit="Add product" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('createLeadProduct', { code: v.code ?? '', name: v.name ?? '' }); if (!e) setForm(null); return e; }} />
      )}
      {form === 'stage' && product && (
        <FormSheet title="Add stage" fields={[{ key: 'name', label: 'Stage name', required: true, placeholder: 'Enter new stage name' }]} submit="Add stage" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('createLeadStage', { productId: product.id, name: v.name ?? '' }); if (!e) setForm(null); return e; }} />
      )}
      {form === 'resolution' && product && (
        <FormSheet title="Add resolution" fields={[{ key: 'name', label: 'Resolution', required: true, placeholder: 'Enter new resolution' }]} submit="Add resolution" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('createLeadResolution', { productId: product.id, name: v.name ?? '' }); if (!e) setForm(null); return e; }} />
      )}
      {!!form && typeof form === 'object' && (
        <FormSheet title="Edit stage" intro="Update the name of this process stage." fields={[{ key: 'name', label: 'Stage name', required: true }]} initial={{ name: form.name }} submit="Save changes" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('updateLeadStage', { stageId: form.id, name: v.name ?? '' }); if (!e) setForm(null); return e; }} />
      )}
      {deleting && product && <DeleteProduct product={product} onClose={() => setDeleting(false)} run={run} onDone={() => { setDeleting(false); setPicked(''); }} />}
    </>
  );
}

/** The web's DeleteProductModal: checks where the product is used first, and only deletes an unused one. */
function DeleteProduct({ product, run, onClose, onDone }: { product: ControlProduct; run: Run; onClose: () => void; onDone: () => void }) {
  const load = useCallback(() => productUsage(product.id), [product.id]);
  const { data, error, loading } = useServerData(load);
  const [busy, setBusy] = useState(false);
  const usage = data?.usage;
  const used = !!usage && !!(usage.leads || usage.assignments || usage.roundRobinTargets);
  const remove = async () => {
    if (busy || !usage || used) return;
    setBusy(true);
    const e = await run('deleteLeadProduct', { productId: product.id });
    setBusy(false);
    if (e) return said("Couldn't delete the product", e);
    onDone();
  };
  return (
    <Sheet title={`Delete ${productLabel(product.code)}?`} onClose={() => { if (!busy) onClose(); }}>
      <View style={base.pad}>
        <Note>We checked where this product is currently used.</Note>
        {loading && !data ? <ActivityIndicator /> : !usage ? <ErrorNotice message={error ?? 'Unable to check product usage.'} /> : (
          <>
            <ThemedText style={base.name}>{`Leads: ${usage.leads} · Product work: ${usage.assignments} · Round-robin targets: ${usage.roundRobinTargets}`}</ThemedText>
            {used && <Note>This product is in use and cannot be deleted. Move or remove the listed records first.</Note>}
          </>
        )}
      </View>
      {!!usage && !used && <SheetRow icon="trash-outline" label={busy ? 'Deleting…' : 'Delete product'} onPress={() => void remove()} />}
    </Sheet>
  );
}

/* ---------- Dropdown management ---------- */
export function ControlDropdowns() {
  const { data, error, loading, reload } = useServerData(loadDropdowns);
  const run = useRun(reload);
  const [picked, setPicked] = useState('');
  const [form, setForm] = useState<{ kind: 'add'; stage: ControlStage } | { kind: 'rename' | 'option'; dropdown: ControlDropdown } | null>(null);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load the dropdowns.'} onRetry={() => void reload()} />;
  if (!data.ready) return <ErrorNotice message="Dropdown management is unavailable. Run the stage dropdowns migration first." />;
  const product = data.products.find((p) => p.id === picked) ?? data.products[0];
  const stages = product ? data.stages.filter((s) => s.product_id === product.id).sort((a, b) => a.position - b.position) : [];
  return (
    <>
      <Page reload={reload}>
        <Card title="Dropdown management" sub="Create dropdowns for a product stage and add the options users can pick. They appear as columns on that stage.">
          {product ? <ProductPick products={data.products} value={product.id} onPick={setPicked} /> : <EmptyNotice text="No products yet." />}
        </Card>
        {!!product && !stages.length && <EmptyNotice text="No stages" />}
        {stages.map((s) => {
          const lists = data.dropdowns.filter((d) => d.stage_id === s.id).sort((a, b) => a.position - b.position);
          return (
            <Card key={s.id} title={`${s.position}. ${s.name}`}>
              {lists.map((d) => (
                <View key={d.id} style={base.row}>
                  <View style={base.flex}>
                    <ThemedText style={base.name}>{`▾ ${d.label}`}</ThemedText>
                    {d.options.length ? (
                      <View style={base.wrap}>
                        {[...d.options].sort((a, b) => a.position - b.position).map((o) => (
                          <SmallButton key={o.id} icon="close" label={o.label} onPress={() => ask(`Remove "${o.label}"?`, 'This option is removed from the dropdown.', 'Remove', () => void run('deleteStageDropdownOption', { optionId: o.id }).then((e) => alertIf(e)))} />
                        ))}
                      </View>
                    ) : <Note>No options yet. Add the first one below.</Note>}
                    <View style={base.wrap}>
                      <SmallButton icon="add" label="Add option" onPress={() => setForm({ kind: 'option', dropdown: d })} />
                      <SmallButton icon="create-outline" label="Rename" onPress={() => setForm({ kind: 'rename', dropdown: d })} />
                      <SmallButton icon="trash-outline" label="Delete" onPress={() => ask(`Delete "${d.label}"?`, `Delete "${d.label}" and every choice users made in it?`, 'Delete', () => void run('deleteStageDropdown', { dropdownId: d.id }).then((e) => alertIf(e)))} />
                    </View>
                  </View>
                </View>
              ))}
              <View style={base.wrap}><SmallButton icon="add" label="Add dropdown" onPress={() => setForm({ kind: 'add', stage: s })} /></View>
            </Card>
          );
        })}
      </Page>
      {form?.kind === 'add' && (
        <FormSheet title={`Add dropdown · ${form.stage.name}`} fields={[{ key: 'label', label: 'Dropdown name', required: true }]} submit="Add dropdown" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('createStageDropdown', { stageId: form.stage.id, label: v.label ?? '' }); if (!e) setForm(null); return e; }} />
      )}
      {form?.kind === 'rename' && (
        <FormSheet title="Rename dropdown" fields={[{ key: 'label', label: 'Dropdown name', required: true }]} initial={{ label: form.dropdown.label }} submit="Save changes" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('renameStageDropdown', { dropdownId: form.dropdown.id, label: v.label ?? '' }); if (!e) setForm(null); return e; }} />
      )}
      {form?.kind === 'option' && (
        <FormSheet title={`Add option · ${form.dropdown.label}`} fields={[{ key: 'label', label: 'Option', required: true, placeholder: 'Enter new option' }]} submit="Add option" onClose={() => setForm(null)}
          onSubmit={async (v) => { const e = await run('createStageDropdownOption', { dropdownId: form.dropdown.id, label: v.label ?? '' }); if (!e) setForm(null); return e; }} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 12, height: 44, paddingHorizontal: 12, fontSize: 15 },
});
