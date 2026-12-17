import { SQLiteStorage } from 'expo-sqlite/kv-store';

// A file of its own, away from the sign-in session, so a large save never holds that up.
const storage = new SQLiteStorage('altus-saved-data');

export const getItem = (key: string) => storage.getItemAsync(key);
export const setItem = (key: string, value: string) => storage.setItemAsync(key, value);
export const removeItem = async (key: string) => { await storage.removeItemAsync(key); };
