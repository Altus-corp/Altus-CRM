// expo-sqlite's storage is for the phone; a browser has its own.
export const getItem = async (key: string) => localStorage.getItem(key);
export const setItem = async (key: string, value: string) => localStorage.setItem(key, value);
export const removeItem = async (key: string) => localStorage.removeItem(key);
