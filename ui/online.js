// Optional online services: sign-in, cloud saves and lobby chat, behind one small interface.
// Two back ends:
//   artifact – on claude.ai, the viewer's Claude account (`user`) and the artifact's database (`db`).
//              Works for the owner and anyone invited as an editor; other visitors can read chat only.
//   supabase – any web host: email sign-in (link or password), a `saves` table and a `messages` table.
//              Messages are posted through a server function that runs the same slur filter (core/chatfilter.js).
// With neither, everything still works offline and `kind` is 'none'.
import { checkMessage } from '../core/chatfilter.js';

const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
const clean = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24);

// Messages from other people are untrusted: re-check them, so a client that skipped the filter is still caught.
function screen(list, filter) {
  return list.filter((m) => checkMessage(m.text, filter).ok).map((m) => ({ ...m, name: checkMessage(m.name, filter).ok ? clean(m.name) : 'Player' }));
}

// ---------- artifact (claude.ai) ----------
async function artifactProvider(cfg, filter) {
  if (typeof window === 'undefined' || !window.claude?.use) return null;
  const [user, db] = await Promise.all([withTimeout(window.claude.use('user'), 10000), withTimeout(window.claude.use('db'), 10000)]);
  if (!user && !db) return null;
  const id = user ? await user.id() : null;
  const me = user ? await user.me() : null;
  const can = user ? await user.can('data.write') : null;
  let writable = can !== false && !!id && !!db; // null means "not told": try, and turn off if a write is refused
  let myMsgs = [], writing = Promise.resolve();

  const api = {
    kind: 'artifact',
    status: () => ({
      signedIn: !!id, email: me?.email || '', name: me?.name || '',
      canSync: writable, canChat: writable, canRead: !!db,
      note: !db ? 'Sign in to claude.ai to use chat and cloud saves.'
        : writable ? '' : 'You can read the lobby chat. Posting and cloud saves are open to the owner and people they invite as editors.',
    }),
    async loadSave() {
      if (!db || !id) return null;
      const snap = await db.doc(`data/users/${id}/save`).get();
      return snap.exists ? snap.data() : null;
    },
    async writeSave(data) {
      if (!writable) return false;
      try { await db.doc(`data/users/${id}/save`).set({ data, updatedAt: Date.now() }); return true; } catch (e) { if (e?.code === 'invalid_argument') writable = false; return false; }
    },
    subscribeChat(cb) {
      if (!db) return () => {};
      return db.collection('chat').orderBy('updatedAt', 'desc').limit(cfg.chat.showMessages).onSnapshot((snap) => {
        const all = [];
        for (const d of snap.docs) {
          const body = d.data() || {};
          if (d.id === id) myMsgs = Array.isArray(body.msgs) ? body.msgs.slice() : [];
          for (const m of Array.isArray(body.msgs) ? body.msgs : []) {
            if (typeof m?.text === 'string' && typeof m?.t === 'number') all.push({ id: `${d.id}:${m.t}`, name: String(body.name || ''), text: m.text, ts: m.t, mine: d.id === id });
          }
        }
        all.sort((a, b) => a.ts - b.ts);
        cb(screen(all, filter).slice(-cfg.chat.showMessages));
      }, () => cb(null));
    },
    async postChat(name, text, keep) {
      if (!writable) return { ok: false, error: 'You can read this chat but not post in it.' };
      const msgs = [...myMsgs, { t: Date.now(), text }].slice(-keep);
      myMsgs = msgs;
      // One write at a time to this person's chat document.
      writing = writing.then(() => db.doc(`chat/${id}`).set({ name: clean(name), msgs, updatedAt: Date.now() }));
      try { await writing; return { ok: true }; } catch (e) {
        writing = Promise.resolve();
        if (e?.code === 'invalid_argument') writable = false;
        return { ok: false, error: e?.code === 'quota_exceeded' ? 'The chat is full right now.' : 'Could not send. Try again in a moment.' };
      }
    },
  };
  return api;
}

// ---------- supabase (any web host) ----------
function supabaseProvider(cfg, filter, storage) {
  const sb = cfg.supabase;
  if (!sb?.url || !sb?.anonKey) return null;
  const base = sb.url.replace(/\/$/, '');
  let session = storage.get('sb.session');
  const headers = (token) => ({ apikey: sb.anonKey, Authorization: `Bearer ${token || sb.anonKey}`, 'Content-Type': 'application/json' });
  const save = (s) => { session = s; if (s) storage.set('sb.session', s); else storage.remove('sb.session'); };
  const fromAuth = (j) => (j?.access_token ? { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600), user: { id: j.user?.id, email: j.user?.email } } : null);
  async function call(path, { method = 'GET', body, auth = false, extra = {} } = {}) {
    if (auth) await fresh();
    const r = await fetch(base + path, { method, headers: { ...headers(auth ? session?.access_token : null), ...extra }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!r.ok) throw new Error(json?.msg || json?.error_description || json?.message || json?.error || `Request failed (${r.status})`);
    return json;
  }
  async function fresh() {
    if (!session || session.expires_at - 60 > Date.now() / 1000) return;
    try { save(fromAuth(await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh_token } }))); } catch { save(null); }
  }
  const listeners = new Set();
  const changed = () => { for (const fn of listeners) fn(); };

  const api = {
    kind: 'supabase',
    // A sign-in link returns with the session in the address (#access_token=…). Read it before the router does.
    async handleRedirect(hash) {
      if (!/access_token=/.test(hash)) return false;
      const p = new URLSearchParams(hash.replace(/^#/, ''));
      const s = fromAuth({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token'), expires_in: Number(p.get('expires_in')) || 3600 });
      try { const u = await call('/auth/v1/user', { extra: { Authorization: `Bearer ${s.access_token}` } }); s.user = { id: u.id, email: u.email }; save(s); } catch { save(null); }
      changed();
      return true;
    },
    status: () => ({ signedIn: !!session, email: session?.user?.email || '', name: '', canSync: !!session, canChat: !!session, canRead: true, note: session ? '' : 'Sign in to post in the chat.' }),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async signInLink(email) {
      const back = `${location.origin}${location.pathname}`;
      await call(`/auth/v1/otp?redirect_to=${encodeURIComponent(back)}`, { method: 'POST', body: { email, create_user: true } });
    },
    async signInPassword(email, password) { save(fromAuth(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }))); changed(); },
    async signUp(email, password) {
      const j = await call('/auth/v1/signup', { method: 'POST', body: { email, password } });
      const s = fromAuth(j);
      if (s) { save(s); changed(); }
      return { confirm: !s };
    },
    async signOut() { try { await call('/auth/v1/logout', { method: 'POST', auth: true }); } catch { /* already gone */ } save(null); changed(); },
    async loadSave() {
      if (!session) return null;
      const rows = await call(`/rest/v1/saves?user_id=eq.${encodeURIComponent(session.user.id)}&select=data,updated_at`, { auth: true });
      return rows?.[0] ? { data: rows[0].data, updatedAt: Date.parse(rows[0].updated_at) } : null;
    },
    async writeSave(data) {
      if (!session) return false;
      try {
        await call('/rest/v1/saves', { method: 'POST', auth: true, extra: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: { user_id: session.user.id, data, updated_at: new Date().toISOString() } });
        return true;
      } catch { return false; }
    },
    subscribeChat(cb) {
      let stop = false, timer = null;
      const tick = async () => {
        try {
          const rows = await call(`/rest/v1/messages?select=id,user_id,name,text,created_at&order=id.desc&limit=${cfg.chat.showMessages}`);
          if (!stop) cb(screen(rows.reverse().map((m) => ({ id: m.id, name: m.name, text: m.text, ts: Date.parse(m.created_at), mine: m.user_id === session?.user?.id })), filter));
        } catch { if (!stop) cb(null); }
        if (!stop) timer = setTimeout(tick, (sb.pollSeconds || 4) * 1000);
      };
      tick();
      return () => { stop = true; clearTimeout(timer); };
    },
    async postChat(name, text) {
      if (!session) return { ok: false, error: 'Sign in to post.' };
      try {
        const j = await call(`/functions/v1/${sb.chatFunction}`, { method: 'POST', auth: true, body: { name: clean(name), text } });
        return j?.ok === false ? { ok: false, error: j.error || 'Not sent.' } : { ok: true };
      } catch (e) { return { ok: false, error: e.message }; }
    },
  };
  return api;
}

const none = {
  kind: 'none',
  status: () => ({ signedIn: false, canSync: false, canChat: false, canRead: false, note: '' }),
  loadSave: async () => null, writeSave: async () => false, subscribeChat: () => () => {}, postChat: async () => ({ ok: false, error: 'Chat is not set up here.' }),
};

export function pickSupabase(cfg, filter, storage) {
  return cfg.provider === 'none' || cfg.provider === 'artifact' ? null : supabaseProvider(cfg, filter, storage);
}
export async function pickProvider(cfg, filter, storage) {
  if (cfg.provider === 'none') return none;
  const sb = cfg.provider !== 'artifact' ? supabaseProvider(cfg, filter, storage) : null;
  if (sb) return sb;
  if (cfg.provider === 'supabase') return none;
  return (await artifactProvider(cfg, filter)) || none;
}
