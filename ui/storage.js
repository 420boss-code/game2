// Small localStorage wrapper. Storage can be missing or throw in sandboxed frames, so every call is guarded.
const PREFIX = 'letterfield.v1.';
export const storage = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(PREFIX + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* ignore */ } },
  remove(key) { try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ } },
};
