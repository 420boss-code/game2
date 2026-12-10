// Small localStorage wrapper. Storage can be missing or throw in sandboxed frames, so every call is guarded.
// Writes are announced to listeners so an optional cloud save can follow them.
const PREFIX = 'letterfield.v1.';
const listeners = new Set();
// The keys that make up a player's progress, and so the ones a cloud save copies.
export const PROGRESS_KEYS = ['me', 'wallet', 'history', 'tutorial', 'settings', 'roster', 'gamesFinished'];
export const storage = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(PREFIX + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* ignore */ }
    for (const fn of listeners) fn(key);
  },
  remove(key) { try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ } },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  snapshot() { return Object.fromEntries(PROGRESS_KEYS.map((k) => [k, storage.get(k)]).filter(([, v]) => v != null)); },
  restore(data) { for (const k of PROGRESS_KEYS) if (data?.[k] != null) try { localStorage.setItem(PREFIX + k, JSON.stringify(data[k])); } catch { /* ignore */ } },
};
