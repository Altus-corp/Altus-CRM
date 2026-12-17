// A browser has no keystore. The server render has no storage at all; supabase-js then keeps the session in memory.
export const sessionStorage = typeof localStorage === 'undefined' ? undefined : localStorage;
