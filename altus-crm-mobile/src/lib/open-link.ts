import { openBrowserAsync } from 'expo-web-browser';
import { Alert, Linking } from 'react-native';

import { ambassadorDocument } from './crm-actions';

/** Billing and LMS: other sites with their own sign-in. */
export const openSite = (url: string) => void openBrowserAsync(url);

/** A file or meeting link. An ambassador's documents have a short-lived address that the server looks up first. */
export async function openFile(url: string) {
  const document = /^\/api\/ambassador-documents\/([^/?]+)\?externalId=([^&]+)/.exec(url);
  let target = url;
  if (document) {
    const result = await ambassadorDocument(decodeURIComponent(document[1]), decodeURIComponent(document[2]));
    if (!result.ok) return Alert.alert("Couldn't open this document", result.error);
    target = result.url;
  }
  try {
    if (!/^https?:/.test(target)) throw new Error();
    await Linking.openURL(target);
  } catch {
    Alert.alert("Couldn't open this link", 'The address is not valid.');
  }
}
