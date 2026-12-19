import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync, type ImagePickerOptions } from 'expo-image-picker';
import { Alert, Linking } from 'react-native';

// Large enough to read small print, small enough to send.
const CARD_SIZE = 1600;

/** A photo from the phone's camera. Null: cancelled, or the camera is not allowed (the person is told). */
async function takePicture(options: ImagePickerOptions) {
  const permission = await requestCameraPermissionsAsync();
  if (!permission.granted) {
    Alert.alert('Camera is switched off', 'Allow the camera for this app in the phone settings, or choose a photo instead.', [
      { text: 'Close', style: 'cancel' },
      { text: 'Open settings', onPress: () => void Linking.openSettings() },
    ]);
    return null;
  }
  return (await launchCameraAsync({ mediaTypes: ['images'], ...options })).assets?.[0] ?? null;
}

/** One side of a visiting card as a data URL, made small enough to send. */
export async function cardPhoto(from: 'camera' | 'gallery'): Promise<string | null> {
  try {
    const photo = from === 'camera' ? await takePicture({ quality: 1 }) : (await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 })).assets?.[0];
    if (!photo) return null;
    const work = ImageManipulator.manipulate(photo.uri);
    if (Math.max(photo.width, photo.height) > CARD_SIZE) work.resize(photo.width >= photo.height ? { width: CARD_SIZE } : { height: CARD_SIZE });
    const saved = await (await work.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.7, base64: true });
    return saved.base64 ? `data:image/jpeg;base64,${saved.base64}` : null;
  } catch {
    if (from === 'camera') Alert.alert("Couldn't use the camera", 'Choose a photo of the card instead.');
    else Alert.alert("Couldn't open this photo", 'Try another photo, or take a new one.');
    return null;
  }
}

// A contact photo for a lead (the web's "Change photo"): square-ish, small, saved as a JPEG file to upload.
const PHOTO_SIZE = 800;
export type PhotoFile = { uri: string; name: string; mime: string; size: number };
export async function leadPhoto(from: 'camera' | 'gallery'): Promise<PhotoFile | null> {
  try {
    const photo = from === 'camera' ? await takePicture({ quality: 1 }) : (await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 })).assets?.[0];
    if (!photo) return null;
    const work = ImageManipulator.manipulate(photo.uri);
    if (Math.max(photo.width, photo.height) > PHOTO_SIZE) work.resize(photo.width >= photo.height ? { width: PHOTO_SIZE } : { height: PHOTO_SIZE });
    const saved = await (await work.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
    const size = new File(saved.uri).size ?? 0;
    return { uri: saved.uri, name: `photo-${Date.now()}.jpg`, mime: 'image/jpeg', size };
  } catch {
    Alert.alert("Couldn't use this photo", 'Try another photo, or take a new one.');
    return null;
  }
}
