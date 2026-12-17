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

/** For the CRM window, as base64. */
export async function takePhoto(): Promise<string | null> {
  try {
    return (await takePicture({ quality: 0.6, base64: true }))?.base64 ?? null;
  } catch {
    Alert.alert("Couldn't open the camera", 'Use Upload instead and choose a photo of the card.');
    return null;
  }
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
