// Monetisation hooks. Everything is free today; these are the seams for ads, hints/power-ups and a Pro upgrade.
// Replace `provider` with a real ad network / payment SDK later; the rest of the app only talks to this module.

const provider = {
  // Called for each ad slot when ads are enabled. Render the network's tag into `el`.
  renderSlot(el, slot) { el.dataset.state = 'live'; el.textContent = `Ad (${slot.size})`; },
  // Full-screen ad between games. Resolve when it closes.
  async showInterstitial() { return true; },
  // Start a purchase. Resolve { ok, receipt } once payment is verified server-side.
  async purchase(productId) { return { ok: false, reason: 'coming-soon', productId }; },
  // Analytics / event stream.
  track(_event, _data) {},
};

export function createMonetization(cfg, storage, consent = { allows: () => false }) {
  let gamesFinished = storage.get('gamesFinished', 0);
  const used = {};
  // Analytics only fire with consent; ads may still show, but non-personalised unless allowed.
  const track = (e, d) => { if (consent.allows('analytics')) provider.track(e, d); };

  const api = {
    config: cfg,
    isPro: () => cfg.everythingFree || storage.get('pro', false) === true,
    adsActive: () => cfg.ads.enabled && !(api.isPro() && cfg.pro.removesAds),

    renderSlots(root = document) {
      for (const el of root.querySelectorAll('[data-slot]')) {
        const slot = cfg.ads.slots[el.dataset.slot];
        if (!slot) { el.hidden = true; continue; }
        if (api.adsActive()) { el.hidden = false; provider.renderSlot(el, { ...slot, personalised: consent.allows('ads') }); }
        else if (cfg.ads.showReservedSlots) { el.hidden = false; el.dataset.state = 'reserved'; el.querySelector('.slot-size').textContent = slot.size; }
        else el.hidden = true;
      }
    },

    async onGameEnd() {
      gamesFinished++; storage.set('gamesFinished', gamesFinished);
      track('game_end', { gamesFinished });
      const inter = cfg.ads.slots['interstitial-game-end'];
      if (api.adsActive() && inter && gamesFinished % inter.frequencyGames === 0) await provider.showInterstitial();
    },

    // Power-ups and hints: enabled flag + optional free allowance per game.
    canUse(id) {
      const pu = cfg.powerUps[id];
      if (!pu?.enabled) return false;
      if (id === 'hint') {
        if (!cfg.hints.enabled) return false;
        if (api.isPro() || cfg.hints.freePerGame == null) return true;
        return (used.hint || 0) < cfg.hints.freePerGame;
      }
      return true;
    },
    consume(id) { used[id] = (used[id] || 0) + 1; track('power_up', { id }); },
    resetPerGame() { for (const k in used) delete used[k]; },

    themeUnlocked(theme) { return cfg.everythingFree || theme.price == null || (api.isPro() && cfg.pro.unlocksAllThemes) || storage.get(`theme.${theme.id}`, false); },

    async purchasePro() {
      if (!cfg.pro.enabled) return { ok: false, reason: 'coming-soon' };
      const res = await provider.purchase(cfg.pro.productId);
      if (res.ok) storage.set('pro', true); // In production, trust only a server-verified receipt.
      return res;
    },
    // Real-money coin packs. Returns { ok, receipt } once paid; the caller then credits coins with creditPack().
    // In production a server should verify the receipt and credit the wallet itself.
    async purchaseCoins(pack, packsEnabled) {
      if (!packsEnabled) return { ok: false, reason: 'coming-soon' };
      const res = await provider.purchase(pack.productId);
      track('coin_pack', { id: pack.id, ok: res.ok });
      return res;
    },
    track,
  };
  return api;
}
