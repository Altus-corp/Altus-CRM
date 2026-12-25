import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { SmallButton } from '@/components/dash-ui';
import { ThemedText } from '@/components/themed-text';
import { useInsets } from '@/hooks/use-insets';
import { useTheme } from '@/hooks/use-theme';
import { scanCard, type CardDetails, type CardFields } from '@/lib/new-leads';
import { cardPhoto } from '@/lib/photo';

type Side = 'front' | 'back';

/** Photos of a visiting card, read by the server. Nothing is saved here: the result fills in a form to correct. */
export function ScanCard({ onRead, onSkip }: { onRead: (fields: CardFields, details?: CardDetails) => void; onSkip: () => void }) {
  const theme = useTheme();
  const insets = useInsets();
  const [photos, setPhotos] = useState<Record<Side, string | null>>({ front: null, back: null });
  const [preparing, setPreparing] = useState<Side | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !!(photos.front || photos.back) && !reading && !preparing;

  const add = async (side: Side, from: 'camera' | 'gallery') => {
    if (preparing || reading) return;
    setPreparing(side);
    const photo = await cardPhoto(from);
    setPreparing(null);
    if (!photo) return;
    setError(null);
    setPhotos((prev) => ({ ...prev, [side]: photo }));
  };
  const read = async () => {
    setReading(true);
    setError(null);
    const result = await scanCard(photos.front, photos.back);
    setReading(false);
    if (result.ok) onRead(result.fields, result.details);
    else setError(result.error);
  };

  return (
    <>
      <ScrollView style={styles.flex} contentContainerStyle={styles.page}>
        {(['front', 'back'] as const).map((side) => {
          const photo = photos[side];
          return (
            <View key={side} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <View style={styles.row}>
                <ThemedText style={[styles.title, styles.flex]}>{side === 'front' ? 'Front of the card' : 'Back of the card (optional)'}</ThemedText>
                {!!photo && !reading && (
                  <Pressable onPress={() => setPhotos((prev) => ({ ...prev, [side]: null }))} hitSlop={8}>
                    <ThemedText style={styles.title} themeColor="accent">Remove</ThemedText>
                  </Pressable>
                )}
              </View>
              <View style={[styles.photo, { backgroundColor: theme.backgroundElement }]}>
                {preparing === side ? (
                  <ActivityIndicator color={theme.accent} />
                ) : photo ? (
                  <Image source={{ uri: photo }} style={styles.image} resizeMode="contain" accessibilityLabel={`The ${side} of the card`} />
                ) : (
                  <Ionicons name="card-outline" size={40} color={theme.faint} />
                )}
              </View>
              <View style={styles.row}>
                <SmallButton icon="camera-outline" label="Camera" onPress={() => void add(side, 'camera')} />
                <SmallButton icon="image-outline" label="Choose a photo" onPress={() => void add(side, 'gallery')} />
              </View>
            </View>
          );
        })}
        <ThemedText style={styles.note} themeColor="textSecondary">Lay the card flat in good light. You can correct everything before the lead is saved.</ThemedText>
      </ScrollView>
      <View style={[styles.footer, { backgroundColor: theme.card, borderTopColor: theme.border, paddingBottom: insets.bottom + 10 }]}>
        {!!error && <ThemedText style={styles.error} themeColor="danger">{error}</ThemedText>}
        <Pressable disabled={!ready} onPress={() => void read()} style={[styles.button, { backgroundColor: theme.accent, opacity: ready ? 1 : 0.5 }]}>
          <ThemedText style={styles.buttonText}>{reading ? 'Reading the card…' : 'Read card'}</ThemedText>
        </Pressable>
        <Pressable disabled={reading} onPress={onSkip} style={styles.skip}>
          <ThemedText style={styles.title} themeColor="textSecondary">Enter details manually</ThemedText>
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  page: { padding: 10, gap: 10, paddingBottom: 24 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 12, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  photo: { height: 170, borderRadius: 16, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  note: { fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  footer: { paddingHorizontal: 12, paddingTop: 10, gap: 8, borderTopWidth: 1 },
  error: { fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  button: { height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 15, lineHeight: 20, fontWeight: '700' },
  skip: { alignItems: 'center', paddingVertical: 6 },
});
