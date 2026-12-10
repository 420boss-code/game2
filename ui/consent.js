// Cookie / storage notice. The game sets no cookies today: progress lives in localStorage.
// The notice says so plainly and records a choice that future ads or analytics must respect.
// Bump VERSION if what we store or share changes, so everyone is asked again.
const VERSION = 1;

export function createConsent(storage) {
  const read = () => {
    const c = storage.get('consent');
    return c && c.v === VERSION ? c : null;
  };
  const el = (id) => document.getElementById(id);

  function close() { el('cookies').hidden = true; }
  function record(analytics, ads) {
    storage.set('consent', { v: VERSION, analytics: !!analytics, ads: !!ads, at: Date.now() });
    close();
  }
  function open(manage = false) {
    const c = read();
    el('ck-analytics').checked = !!c?.analytics;
    el('ck-ads').checked = !!c?.ads;
    el('ck-main').hidden = manage;
    el('ck-more').hidden = !manage;
    el('cookies').hidden = false;
  }

  el('ck-ok').addEventListener('click', () => record(false, false));
  el('ck-manage').addEventListener('click', () => open(true));
  el('ck-save').addEventListener('click', () => record(el('ck-analytics').checked, el('ck-ads').checked));
  el('ck-reject').addEventListener('click', () => record(false, false));

  if (!read()) open(false);

  return {
    open,
    // Nothing optional runs until the player has said yes to it.
    allows: (what) => read()?.[what] === true,
  };
}
