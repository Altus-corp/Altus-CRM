import { launchImageLibraryAsync } from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Note, SmallButton } from '@/components/dash-ui';
import { FormSheet } from '@/components/form-sheet';
import { Sheet } from '@/components/sheet';
import { ErrorNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { emailSettings, mySignature, saveEmailSettings, saveSignature, type EmailSettings } from '@/lib/crm-actions';
import type { ApiResult } from '@/lib/api-client';

/** Reads something once when the sheet opens. */
function useLoaded<T>(read: () => Promise<ApiResult<T>>) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const load = useCallback(async () => {
    const result = await read();
    setState(result.ok ? { data: result, error: null } : { data: null, error: result.error });
  }, [read]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set once the server answers
    void load();
  }, [load]);
  return { ...state, load: () => void load() };
}

function Waiting({ title, error, onRetry, onClose }: { title: string; error: string | null; onRetry: () => void; onClose: () => void }) {
  return <Sheet title={title} onClose={onClose}><View style={styles.body}>{error ? <ErrorNotice message={error} onRetry={onRetry} /> : <ActivityIndicator />}</View></Sheet>;
}

/** The person's own outgoing mailbox, used for every email to a lead. */
export function EmailSettingsSheet({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const { data, error, load } = useLoaded<{ settings: EmailSettings | null }>(emailSettings);
  if (!data) return <Waiting title="My email (SMTP)" error={error} onRetry={load} onClose={onClose} />;
  const saved = data.settings;
  const remove = () =>
    Alert.alert('Remove your email settings?', 'You will not be able to email leads until you set them up again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void (async () => {
        const result = await saveEmailSettings({ action: 'remove' });
        if (result.ok) onClose();
        Alert.alert(result.ok ? 'Removed' : "Couldn't remove them", result.ok ? result.message : result.error);
      })() },
    ]);
  return (
    <FormSheet
      title="My email (SMTP)"
      intro="Emails to leads go out from your own mailbox. The settings are tested before they are saved."
      fields={[
        { key: 'host', label: 'SMTP host', kind: 'url', required: true, placeholder: 'smtp.example.com' },
        { key: 'port', label: 'Port', kind: 'number', required: true, max: 5, hint: '465 uses SSL, 587 uses STARTTLS.' },
        { key: 'username', label: 'Username', kind: 'email', required: true },
        { key: 'password', label: 'Email password', kind: 'password', required: !saved, hint: saved ? 'Leave it empty to keep the saved password.' : undefined },
        { key: 'fromEmail', label: 'From email', kind: 'email', required: true },
        { key: 'fromName', label: 'From name' },
      ]}
      initial={saved ?? { host: '', port: '587', username: user?.email ?? '', fromEmail: user?.email ?? '', fromName: user?.displayName ?? '' }}
      submit="Test and save"
      busyLabel="Testing…"
      onClose={onClose}
      onSubmit={async (values) => {
        const result = await saveEmailSettings(values);
        if (!result.ok) return result.error;
        onClose();
        Alert.alert('Email settings saved', result.message);
        return null;
      }}>
      {!!saved && <View style={styles.row}><SmallButton icon="trash-outline" label="Remove these settings" onPress={remove} /></View>}
    </FormSheet>
  );
}

/** Signature image, at most 750 KB on the server. */
async function signatureImage(): Promise<string | null> {
  const photo = (await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 })).assets?.[0];
  if (!photo) return null;
  const work = ImageManipulator.manipulate(photo.uri);
  if (photo.width > 900) work.resize({ width: 900 });
  // PNG keeps a transparent background; a photo of paper is far smaller as JPEG.
  const png = /png/i.test(photo.mimeType ?? '');
  const image = await work.renderAsync();
  for (const format of png ? [SaveFormat.PNG, SaveFormat.JPEG] : [SaveFormat.JPEG]) {
    const saved = await image.saveAsync({ format, compress: 0.8, base64: true });
    if (saved.base64 && saved.base64.length < 1_000_000) return `data:image/${format === SaveFormat.PNG ? 'png' : 'jpeg'};base64,${saved.base64}`;
  }
  throw new Error('too large');
}

export function SignatureSheet({ onClose }: { onClose: () => void }) {
  const { data, error, load } = useLoaded<{ url: string | null; designation: string }>(mySignature);
  return data ? <SignatureForm saved={data} onClose={onClose} /> : <Waiting title="My signature" error={error} onRetry={load} onClose={onClose} />;
}
function SignatureForm({ saved, onClose }: { saved: { url: string | null; designation: string }; onClose: () => void }) {
  const theme = useTheme();
  const [image, setImage] = useState<string | null>(null);
  const [designation, setDesignation] = useState(saved.designation);
  const [busy, setBusy] = useState(false);
  const shown = image ?? saved.url;
  const choose = async () => {
    try {
      const next = await signatureImage();
      if (next) setImage(next);
    } catch {
      Alert.alert("Couldn't use this image", 'Try another PNG or JPG image.');
    }
  };
  const save = async () => {
    if (!image) return;
    setBusy(true);
    const result = await saveSignature(image, designation.trim());
    setBusy(false);
    if (result.ok) onClose();
    Alert.alert(result.ok ? 'Signature saved' : "Couldn't save the signature", result.ok ? result.message : result.error);
  };
  return (
    <Sheet
      title="My signature"
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <Pressable disabled={busy || !image} onPress={() => void save()} style={[styles.save, { backgroundColor: theme.accent, opacity: busy || !image ? 0.5 : 1 }]}>
          <ThemedText style={styles.saveText}>{busy ? 'Saving…' : 'Save signature'}</ThemedText>
        </Pressable>
      }>
      <View style={styles.body}>
        <Note>Used when you sign ambassador agreements for Altus Corp.</Note>
        <View style={[styles.image, { borderColor: theme.border }]}>
          {shown ? <Image source={{ uri: shown }} style={styles.fill} resizeMode="contain" accessibilityLabel="Your signature" /> : <Note>No signature yet.</Note>}
        </View>
        <View style={styles.row}><SmallButton icon="image-outline" label={shown ? 'Choose another image' : 'Choose an image'} onPress={() => void choose()} /></View>
        <ThemedText style={styles.label} themeColor="textSecondary">Designation</ThemedText>
        <TextInput value={designation} onChangeText={setDesignation} maxLength={160} accessibilityLabel="Designation" style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        {!image && !!saved.url && <Note>Choose an image to save a change.</Note>}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 10 },
  row: { flexDirection: 'row' },
  image: { height: 130, borderWidth: 1, borderRadius: 16, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
  label: { fontSize: 12.5, lineHeight: 17, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  save: { flex: 1, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 15, lineHeight: 20, fontWeight: '700' },
});
