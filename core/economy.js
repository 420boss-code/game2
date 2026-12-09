// Coin economy: earning, spending, the rotating shop and expiring cosmetics.
// Pure logic with no DOM or storage access, so it can move to a server unchanged.
// Every function takes `now` (ms since epoch) explicitly; nothing reads the clock itself.
// The wallet is a plain JSON object and is mutated in place, like the game state in game.js.
import { makeRng } from './rng.js';

const HOUR = 3600e3;
const LEDGER_MAX = 40;

export function createWallet() {
  return { coins: 0, owned: {}, equipped: {}, claims: {}, today: { day: null, earned: 0 }, ledger: [], lifetime: { earned: 0, spent: 0, bought: 0 } };
}

// Bring an old or partial wallet up to the current shape.
export function normaliseWallet(w) {
  const base = createWallet();
  if (!w || typeof w !== 'object') return base;
  return { ...base, ...w, today: { ...base.today, ...w.today }, lifetime: { ...base.lifetime, ...w.lifetime } };
}

function log(w, entry, now) {
  w.ledger.unshift({ ts: now, ...entry });
  if (w.ledger.length > LEDGER_MAX) w.ledger.length = LEDGER_MAX;
}

// ---------- earning ----------
// reason: a key of cfg.earn. opts: { now, day, category, pro }.
// `day` is the caller's calendar-day key (for example 20261209) so "once a day" follows the player's local date.
export function award(w, cfg, reason, { now, day, category, pro = false } = {}) {
  const rule = cfg.earn[reason];
  if (!rule) return { ok: false, amount: 0, error: 'Unknown reward.' };
  if (rule.oncePerDay) {
    if (w.claims[reason] === day) return { ok: false, amount: 0, error: 'Already claimed today.' };
  }
  if (rule.once && w.claims[reason]) return { ok: false, amount: 0, error: 'Already claimed.' };
  let amount = typeof rule.coins === 'number' ? rule.coins : rule.coins?.[category] ?? rule.coins?.default ?? 0;
  if (pro && cfg.multipliers?.pro) amount = Math.round(amount * cfg.multipliers.pro);
  if (w.today.day !== day) w.today = { day, earned: 0 };
  if (rule.capped && cfg.dailyCap != null) amount = Math.max(0, Math.min(amount, cfg.dailyCap - w.today.earned));
  if (rule.oncePerDay) w.claims[reason] = day;
  if (rule.once) w.claims[reason] = day ?? true;
  if (amount <= 0) return { ok: false, amount: 0, error: rule.capped ? 'Daily earning limit reached.' : 'Nothing to award.' };
  if (rule.capped) w.today.earned += amount;
  w.coins += amount;
  w.lifetime.earned += amount;
  log(w, { kind: 'earn', reason, amount, label: rule.label }, now);
  return { ok: true, amount, label: rule.label };
}

// Coins bought with real money. Call only after the payment provider (ideally a server) has verified the receipt.
export function creditPack(w, cfg, packId, { now, receipt = null } = {}) {
  const pack = cfg.coinPacks.items.find((p) => p.id === packId);
  if (!pack) return { ok: false, error: 'Unknown pack.' };
  const amount = pack.coins + (pack.bonus || 0);
  w.coins += amount;
  w.lifetime.bought += amount;
  log(w, { kind: 'pack', id: pack.id, amount, label: pack.name, receipt }, now);
  return { ok: true, amount };
}

// ---------- catalogue ----------
export function indexCatalogue(cat) {
  const items = new Map(cat.items.map((x) => [x.id, x]));
  const slots = new Map(cat.slots.map((s) => [s.id, s]));
  const bundles = new Map((cat.bundles || []).map((b) => [b.id, b]));
  return { ...cat, byId: items, slotById: slots, bundleById: bundles };
}

const hoursFor = (item, cfg) => item.hours ?? cfg.rental.hoursByRarity[item.rarity] ?? cfg.rental.defaultHours;
export const priceOf = (item, cfg) => item.price ?? cfg.prices[item.rarity] ?? 0;

// ---------- rotating shop ----------
// The shop holds `cfg.shop.size` items and is reshuffled every `cfg.shop.resetHours`, aligned to UTC.
// The same period gives the same shop for every player, which a server can reproduce.
export function shopPeriod(cfg, now) {
  const len = cfg.shop.resetHours * HOUR;
  const period = Math.floor(now / len);
  return { period, startsAt: period * len, endsAt: (period + 1) * len };
}

export function shopFor(cat, cfg, now) {
  const p = shopPeriod(cfg, now);
  const rng = makeRng((cfg.shop.seed ^ Math.imul(p.period, 2654435761)) >>> 0);
  const pool = cat.items.filter((x) => !x.shopExcluded);
  // One item per slot at most, so the shop shows variety. Fisher–Yates on a copy.
  const order = pool.slice();
  for (let i = order.length - 1; i > 0; i--) { const j = rng.int(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  const seen = new Set(), picks = [];
  for (const it of order) {
    if (seen.has(it.slot)) continue;
    seen.add(it.slot); picks.push(it.id);
    if (picks.length === cfg.shop.size) break;
  }
  // Bundles rotate too: one featured bundle per period, plus any marked always.
  const bundles = cat.bundles || [];
  const rotating = bundles.filter((b) => !b.always);
  const featured = rotating.length ? rotating[p.period % rotating.length].id : null;
  return { ...p, items: picks, bundles: bundles.filter((b) => b.always || b.id === featured).map((b) => b.id) };
}

// ---------- owning, expiry, equipping ----------
function grant(w, item, cfg, now) {
  const hours = hoursFor(item, cfg);
  const cur = w.owned[item.id];
  // Buying again while it is still active extends from the current expiry rather than wasting time.
  const from = cur && cur.expiresAt > now ? cur.expiresAt : now;
  w.owned[item.id] = { since: cur?.since ?? now, expiresAt: hours == null ? null : from + hours * HOUR };
}

export function isOwned(w, id, now) {
  const o = w.owned[id];
  return !!o && (o.expiresAt == null || o.expiresAt > now);
}

export function buyItem(w, cat, cfg, itemId, now) {
  const item = cat.byId.get(itemId);
  if (!item) return { ok: false, error: 'Unknown item.' };
  if (!shopFor(cat, cfg, now).items.includes(itemId)) return { ok: false, error: 'This item is not in today’s shop.' };
  const price = priceOf(item, cfg);
  if (w.coins < price) return { ok: false, error: `You need ${price - w.coins} more coins.` };
  w.coins -= price; w.lifetime.spent += price;
  grant(w, item, cfg, now);
  if (cfg.rental.autoEquip) w.equipped[item.slot] = item.id;
  log(w, { kind: 'buy', id: item.id, amount: -price, label: item.name }, now);
  return { ok: true, price, expiresAt: w.owned[item.id].expiresAt };
}

export function buyBundle(w, cat, cfg, bundleId, now) {
  const b = cat.bundleById.get(bundleId);
  if (!b) return { ok: false, error: 'Unknown bundle.' };
  if (!shopFor(cat, cfg, now).bundles.includes(bundleId)) return { ok: false, error: 'This bundle is not on sale today.' };
  if (w.coins < b.price) return { ok: false, error: `You need ${b.price - w.coins} more coins.` };
  w.coins -= b.price; w.lifetime.spent += b.price;
  for (const id of b.items) {
    const item = cat.byId.get(id);
    if (!item) continue;
    grant(w, { ...item, hours: b.hours ?? hoursFor(item, cfg) }, cfg, now);
    if (cfg.rental.autoEquip) w.equipped[item.slot] = item.id;
  }
  log(w, { kind: 'bundle', id: b.id, amount: -b.price, label: b.name }, now);
  return { ok: true, price: b.price };
}

export function equip(w, cat, slot, itemId, now) {
  if (!cat.slotById.has(slot)) return { ok: false, error: 'Unknown slot.' };
  if (itemId == null) { delete w.equipped[slot]; return { ok: true }; }
  const item = cat.byId.get(itemId);
  if (!item || item.slot !== slot) return { ok: false, error: 'That item does not fit this slot.' };
  if (!isOwned(w, itemId, now)) return { ok: false, error: 'You do not own this item.' };
  w.equipped[slot] = itemId;
  return { ok: true };
}

// The automatic reset: expired rentals are removed and their slots fall back to the default look.
export function purgeExpired(w, cat, now) {
  const expired = [];
  for (const [id, o] of Object.entries(w.owned)) {
    if (o.expiresAt != null && o.expiresAt <= now) { expired.push(id); delete w.owned[id]; }
  }
  for (const [slot, id] of Object.entries(w.equipped)) {
    if (!isOwned(w, id, now) || !cat.byId.has(id)) delete w.equipped[slot];
  }
  for (const id of expired) log(w, { kind: 'expired', id, amount: 0, label: cat.byId.get(id)?.name || id }, now);
  return expired;
}

export function nextExpiry(w, now) {
  let t = Infinity;
  for (const o of Object.values(w.owned)) if (o.expiresAt != null && o.expiresAt > now) t = Math.min(t, o.expiresAt);
  return t === Infinity ? null : t;
}

// What the equipped cosmetics change: CSS custom properties plus any text (titles).
export function equippedLook(w, cat, now) {
  const vars = {}, text = {};
  for (const slot of cat.slots) {
    const id = w.equipped[slot.id];
    if (!id || !isOwned(w, id, now)) continue;
    const item = cat.byId.get(id);
    if (!item) continue;
    Object.assign(vars, item.vars || {});
    if (item.text) text[slot.id] = item.text;
  }
  return { vars, text };
}
