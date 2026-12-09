// UI layer only: reads config, renders state and forwards player input to the engine in /core.
import * as E from '../core/index.js';
import { storage } from './storage.js';
import { createMonetization } from './monetization.js';
import * as A from './anim.js';

{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ROSTER_SIZE = 12;

  const S = {
    manifest: null, modes: {}, boards: {}, tilesets: {}, themes: {}, ctxCache: {}, dict: null, monet: null,
    roster: [], me: null, settings: null,
    game: null, ctx: null, view: null, pending: [], selected: null, hint: null, fresh: new Map(), dealt: 0, prevRackLen: 0, shown: [0, 0], justPlaced: -1,
    paused: false, botTimer: null, sim: { running: false, stop: false },
  };

  async function loadJSON(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`Could not load ${path}`);
    return r.json();
  }

  async function loadText(path, onProgress) {
    const r = await fetch(path);
    if (!r.ok || !r.body) throw new Error(`Could not load ${path}`);
    const reader = r.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length; onProgress(got);
    }
    return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
  }

  function ctxFor(modeId) {
    if (!S.ctxCache[modeId]) {
      const rules = S.modes[modeId];
      S.ctxCache[modeId] = { rules, spec: E.compileBoard(S.boards[rules.board]), tileset: E.compileTileset(S.tilesets[rules.tileset]), dict: S.dict };
    }
    return S.ctxCache[modeId];
  }

  const saveRoster = () => storage.set('roster', S.roster);
  const saveMe = () => storage.set('me', S.me);
  const saveSettings = () => storage.set('settings', S.settings);
  const botById = (id) => S.roster.find((b) => b.id === id);
  const status = (html) => { $('status').innerHTML = html; };

  // ---------- boot ----------
  async function boot() {
    const m = (S.manifest = await loadJSON('config/manifest.json'));
    const [modes, boards, tilesets, themes, monCfg] = await Promise.all([
      Promise.all(m.modes.map((id) => loadJSON(`config/rules/${id}.json`))),
      Promise.all(m.boards.map((id) => loadJSON(`config/boards/${id}.json`))),
      Promise.all(m.tilesets.map((id) => loadJSON(`config/tilesets/${id}.json`))),
      Promise.all(m.themes.map((id) => loadJSON(`config/themes/${id}.json`))),
      loadJSON('config/monetization.json'),
    ]);
    for (const x of modes) S.modes[x.id] = x;
    for (const x of boards) S.boards[x.id] = x;
    for (const x of tilesets) S.tilesets[x.id] = x;
    for (const x of themes) S.themes[x.id] = x;
    S.monet = createMonetization(monCfg, storage);
    S.monet.renderSlots();

    $('brand-name').textContent = m.brand.name;
    $('brand-tag').textContent = m.brand.tagline;
    document.title = m.brand.name;

    S.roster = storage.get('roster') || E.createRoster(ROSTER_SIZE, E.randomSeed());
    S.me = storage.get('me') || { rating: 1200, games: 0, wins: 0, losses: 0, draws: 0 };
    S.settings = { mode: m.defaultMode, theme: m.defaultTheme, opponent: null, animations: true, ...storage.get('settings', {}) };
    A.setAnimations(S.settings.animations !== false);
    $('opt-anim').checked = S.settings.animations !== false;
    if (!S.modes[S.settings.mode]) S.settings.mode = m.defaultMode;
    if (!S.themes[S.settings.theme]) S.settings.theme = m.defaultTheme;
    if (!botById(S.settings.opponent)) S.settings.opponent = [...S.roster].sort((a, b) => Math.abs(a.rating - 1300) - Math.abs(b.rating - 1300))[0].id;
    saveRoster();

    applyTheme(S.settings.theme);
    fillSelects();
    renderMe(); renderLeague(); renderExtras();

    const file = m.dictionaries.enable.file;
    const text = await loadText(file, (n) => status(`Loading the word list… ${Math.round(n / 1024)} KB`));
    status('Building the dictionary…');
    await sleep(20);
    S.dict = E.Dictionary.fromText(text, { maxLength: 15 });
    startHumanGame();
  }

  // ---------- selects, theme ----------
  function fillSelects() {
    const modeOpts = Object.values(S.modes).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    $('opt-mode').innerHTML = modeOpts; $('sim-mode').innerHTML = modeOpts;
    $('opt-mode').value = S.settings.mode; $('sim-mode').value = S.settings.mode;
    $('opt-theme').innerHTML = Object.values(S.themes).map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    $('opt-theme').value = S.settings.theme;
    fillBotSelects();
    updateModeNote();
  }

  function fillBotSelects() {
    const sorted = [...S.roster].sort((a, b) => a.rating - b.rating);
    const opts = sorted.map((b) => `<option value="${esc(b.id)}">${esc(b.name)} · ${Math.round(b.rating)}</option>`).join('');
    for (const id of ['opt-opponent', 'watch-a', 'watch-b']) { const v = $(id).value; $(id).innerHTML = opts; if (botById(v)) $(id).value = v; }
    $('opt-opponent').value = S.settings.opponent;
    if (!$('watch-a').value || $('watch-a').value === $('watch-b').value) { $('watch-a').value = sorted[sorted.length - 1].id; $('watch-b').value = sorted[0].id; }
  }

  function updateModeNote() {
    const r = S.modes[$('opt-mode').value];
    $('mode-note').textContent = `${r.description} Full-rack bonus ${r.fullRackBonus}.`;
  }

  function applyTheme(id) {
    const t = S.themes[id];
    for (const [k, v] of Object.entries(t.tokens)) document.documentElement.style.setProperty(`--${k}`, v);
    S.settings.theme = id; saveSettings();
    $('opt-theme').value = id;
    document.querySelectorAll('.theme').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.id === id)));
  }

  // ---------- games ----------
  function resetTurnState() { S.pending = []; S.selected = null; S.hint = null; S.fresh = new Map(); S.shown = [0, 0]; S.dealt = S.ctx.rules.rackSize; S.prevRackLen = 0; S.justPlaced = -1; }

  function startHumanGame() {
    stopWatching(false);
    const bot = botById($('opt-opponent').value) || S.roster[0];
    S.settings.mode = $('opt-mode').value; S.settings.opponent = bot.id; saveSettings();
    S.ctx = ctxFor(S.settings.mode);
    S.game = E.createGame({ ctx: S.ctx, seed: E.randomSeed(), players: [{ id: 'me', name: 'You', type: 'human' }, { id: bot.id, name: bot.name, type: 'bot' }] });
    S.view = { kind: 'human', bots: [null, bot] };
    resetTurnState();
    S.monet.resetPerGame();
    $('actions').hidden = false; $('watch-actions').hidden = true; $('rack').parentElement.hidden = false;
    buildBoard(); render(); A.rippleBoard($('board'), S.ctx.spec.size, S.ctx.spec.start);
    status(`Your move against ${esc(bot.name)}. Pick a tile, then a square – or click a square and type.`);
  }

  function startWatch() {
    const a = botById($('watch-a').value), b = botById($('watch-b').value);
    if (!a || !b || a === b) { showMsg('Pick two different bots', '<p>Choose two different bots to watch.</p>'); return; }
    stopWatching(false);
    S.ctx = ctxFor($('sim-mode').value);
    S.game = E.createGame({ ctx: S.ctx, seed: E.randomSeed(), players: [{ id: a.id, name: a.name, type: 'bot' }, { id: b.id, name: b.name, type: 'bot' }] });
    S.view = { kind: 'watch', bots: [a, b] };
    resetTurnState(); S.paused = false;
    $('btn-watch-pause').textContent = 'Pause';
    $('actions').hidden = true; $('watch-actions').hidden = false; $('rack').parentElement.hidden = true;
    buildBoard(); render(); A.rippleBoard($('board'), S.ctx.spec.size, S.ctx.spec.start);
    status(`Watching ${esc(a.name)} against ${esc(b.name)}.`);
    $('table').scrollIntoView({ behavior: 'smooth', block: 'start' });
    scheduleBot();
  }

  function stopWatching(restart = true) {
    clearTimeout(S.botTimer);
    if (restart && S.view?.kind === 'watch') startHumanGame();
  }

  function isMyTurn() {
    return S.view?.kind === 'human' && !S.game.over && S.game.players[S.game.current].type === 'human';
  }

  function scheduleBot() {
    clearTimeout(S.botTimer);
    if (S.game.over) { finishGame(); return; }
    if (S.game.players[S.game.current].type !== 'bot' || S.paused) return;
    const delay = S.view.kind === 'watch' ? Number($('watch-speed').value) : 700;
    const game = S.game;
    S.botTimer = setTimeout(() => { if (game === S.game) botTurn(); }, delay);
  }

  function botTurn() {
    const bot = S.view.bots[S.game.current];
    const action = E.chooseBotAction(bot, S.game, S.ctx);
    let res = E.applyAction(S.game, action, S.ctx);
    if (!res.ok) res = E.applyAction(S.game, { type: 'pass' }, S.ctx);
    afterAction(res.event);
    scheduleBot();
  }

  function afterAction(ev) {
    const size = S.ctx.spec.size;
    S.fresh = new Map(ev.type === 'play' ? ev.placements.map((p, k) => [p.row * size + p.col, k]) : []);
    if (S.view.kind === 'human' && ev.player === 0 && ev.type !== 'pass') {
      const used = ev.type === 'play' ? ev.placements.length : ev.count;
      S.dealt = Math.max(0, S.game.players[0].rack.length - (S.prevRackLen - used));
    }
    S.pending = []; S.selected = null; S.hint = null; S.justPlaced = -1;
    render(true);
    if (ev.type === 'play') {
      const last = ev.placements[ev.placements.length - 1];
      const cellEl = $('board').children[last.row * size + last.col];
      setTimeout(() => {
        A.floatText($('table'), cellEl, `+${ev.score}`, ev.score >= 50);
        if (ev.bonus) { A.burst($('table'), cellEl, 22); A.floatText($('table'), $('board'), 'Full rack!', true); }
      }, ev.placements.length * 70 + 120);
    }
    const who = S.game.players[ev.player].name;
    if (ev.type === 'play') status(`${esc(who)} played <b>${ev.words.map((w) => esc(w.word)).join(', ')}</b> for ${ev.score}${ev.bonus ? ` (incl. ${ev.bonus} full-rack bonus)` : ''}.`);
    else if (ev.type === 'exchange') status(`${esc(who)} swapped ${ev.count} tile${ev.count > 1 ? 's' : ''}.`);
    else status(`${esc(who)} passed.`);
  }

  async function finishGame() {
    const g = S.game;
    if (g.recorded) return;
    g.recorded = true;
    const [p0, p1] = g.players;
    const scoreA = p0.score > p1.score ? 1 : p0.score < p1.score ? 0 : 0.5;
    const reason = { out: 'A player used every tile.', stalled: 'Too many scoreless turns in a row.', turns: 'The turn limit was reached.' }[g.result.reason];
    const rows = g.players.map((p, i) => `<span>${esc(p.name)} ${g.result.adjustments[i] ? `<small>(${g.result.adjustments[i] > 0 ? '+' : ''}${g.result.adjustments[i]} rack)</small>` : ''}</span><b>${p.score}</b>`).join('');
    if (S.view.kind === 'human') {
      const bot = S.view.bots[1];
      const before = S.me.rating;
      [S.me.rating, bot.rating] = E.updateElo(S.me.rating, bot.rating, scoreA, 32);
      S.me.games++; bot.games++;
      if (scoreA === 1) { S.me.wins++; bot.losses++; } else if (scoreA === 0) { S.me.losses++; bot.wins++; } else { S.me.draws++; bot.draws++; }
      saveMe(); saveRoster(); renderMe(); renderLeague(); fillBotSelects();
      const title = scoreA === 1 ? 'You win' : scoreA === 0 ? `${bot.name} wins` : 'A draw';
      const d = Math.round(S.me.rating - before);
      status(`Game over. ${esc(title)}.`);
      await S.monet.onGameEnd();
      if (scoreA === 1) A.burst($('table'), $('board'), 30);
      showMsg(title, `<p>${reason}</p><div class="result-grid">${rows}</div><p>Your rating: ${Math.round(S.me.rating)} (${d >= 0 ? '+' : ''}${d}).</p>`);
    } else {
      const [a, b] = S.view.bots;
      E.recordResult(a, b, g);
      saveRoster(); renderLeague(); fillBotSelects();
      status(`Match over: ${esc(p0.name)} ${p0.score} – ${p1.score} ${esc(p1.name)}. Ratings updated.`);
      await S.monet.onGameEnd();
    }
  }

  // ---------- rendering ----------
  function buildBoard() {
    const { size } = S.ctx.spec;
    const el = $('board');
    el.style.setProperty('--n', size);
    let html = '';
    for (let i = 0; i < size * size; i++) {
      const r = Math.floor(i / size), c = i % size;
      html += `<button class="cell" role="gridcell" data-i="${i}" data-k="${S.ctx.spec.kinds[i]}" aria-label="Row ${r + 1}, column ${c + 1}"></button>`;
    }
    el.innerHTML = html;
  }

  function tileHTML(letter, blank, cls = '', delay = 0) {
    const v = blank ? '' : `<sub>${S.ctx.tileset.valueOf(letter)}</sub>`;
    return `<span class="tile${blank ? ' wild' : ''} ${cls}"${delay ? ` style="--d:${delay}ms"` : ''}>${letter}${v}</span>`;
  }

  function render(animate = false) {
    const { spec } = S.ctx, cells = S.game.board.cells;
    const pend = new Map(S.pending.map((p) => [p.row * spec.size + p.col, p]));
    const ghost = new Map((S.hint?.placements || []).map((p) => [p.row * spec.size + p.col, p.letter]));
    for (const el of $('board').children) {
      const i = +el.dataset.i, cell = cells[i], p = pend.get(i);
      el.classList.toggle('ghost', ghost.has(i) && !cell && !p);
      if (ghost.has(i)) el.dataset.g = ghost.get(i); else delete el.dataset.g;
      if (cell) el.innerHTML = tileHTML(cell.letter, cell.blank, S.fresh.has(i) ? `fresh${animate ? ' drop' : ''}` : '', animate && S.fresh.has(i) ? S.fresh.get(i) * 70 : 0);
      else if (p) el.innerHTML = tileHTML(p.letter, p.blank, `pending${i === S.justPlaced ? ' pop' : ''}`);
      else el.textContent = spec.labels[i];
    }
    renderPlayers(); renderRack(); renderLog(); renderTracker(); updatePreview();
  }

  function renderPlayers() {
    $('players').innerHTML = S.game.players.map((p, i) => {
      const bot = S.view.bots[i];
      const colour = bot ? `hsl(${bot.hue} 65% 60%)` : 'var(--accent)';
      const rating = bot ? Math.round(bot.rating) : Math.round(S.me.rating);
      const turn = !S.game.over && S.game.current === i;
      return `<div class="pl${turn ? ' turn' : ''}"><span class="dot" style="background:${colour}"></span><div><div class="nm">${esc(p.name)}</div><div class="sub">Rating ${rating} · ${p.rack.length} tiles</div></div><span class="sc">${S.shown[i]}</span></div>`;
    }).join('') + `<div class="sub" style="grid-column:1/-1;font-size:13px;opacity:.75">${S.game.bag.length} tiles in the bag · ${esc(S.ctx.rules.name)} on ${esc(S.ctx.spec.name)}</div>`;
    const scs = $('players').querySelectorAll('.sc');
    S.game.players.forEach((p, i) => { if (S.shown[i] !== p.score) { A.countUp(scs[i], S.shown[i], p.score); S.shown[i] = p.score; } });
  }

  function renderRack() {
    if (S.view.kind !== 'human') return;
    const used = new Set(S.pending.map((p) => p.ri));
    const rack = S.game.players[0].rack, dealFrom = rack.length - S.dealt;
    $('rack').innerHTML = rack.map((ch, i) =>
      `<button class="rtile${used.has(i) ? ' hidden' : ''}${i >= dealFrom ? ' deal' : ''}"${i >= dealFrom ? ` style="--d:${(i - dealFrom) * 70}ms"` : ''} data-ri="${i}" aria-pressed="${S.selected === i}" aria-label="${ch === '?' ? 'Wild tile' : ch}">${ch === '?' ? '' : ch}<sub>${ch === '?' ? '' : S.ctx.tileset.valueOf(ch)}</sub></button>`).join('');
    S.dealt = 0; S.prevRackLen = rack.length;
    const mine = isMyTurn();
    for (const id of ['btn-recall', 'btn-shuffle', 'btn-swap', 'btn-pass', 'btn-hint']) $(id).disabled = !mine;
    $('btn-swap').disabled = !mine || S.game.bag.length < S.ctx.rules.exchangeMinBag;
    $('btn-hint').disabled = !mine || !S.monet.canUse('hint');
  }

  function renderLog() {
    const names = S.game.players.map((p) => p.name);
    $('log').innerHTML = S.game.log.map((ev, n) => {
      const what = ev.type === 'play' ? esc(ev.words.map((w) => w.word).join(', ')) : ev.type === 'exchange' ? `Swapped ${ev.count}` : 'Passed';
      return `<li><span class="t">${n + 1}</span><span class="w">${what} <span class="who">${esc(names[ev.player])}</span></span><span class="p">${ev.score}</span></li>`;
    }).reverse().join('');
  }

  function renderTracker() {
    const pu = S.monet.config.powerUps.tileTracker;
    $('tracker').hidden = !pu.enabled;
    if (!pu.enabled) return;
    const viewer = S.view.kind === 'human' ? 0 : S.game.current;
    const counts = E.unseenTiles(S.game, S.ctx, viewer);
    $('tracker-body').innerHTML = Object.keys(counts).sort().map((k) => `<span class="${counts[k] ? '' : 'z'}">${k === '?' ? 'Wild' : k} ${counts[k]}</span>`).join('');
  }

  function updatePreview() {
    $('btn-play').disabled = true;
    if (!isMyTurn() || !S.pending.length) return;
    const res = E.analyzeMove(S.game.board, S.pending, S.ctx);
    if (res.ok) {
      $('btn-play').disabled = false;
      status(`<span class="ok">${res.words.map((w) => esc(w.word)).join(', ')} · ${res.score} points${res.bonus ? ' with full-rack bonus' : ''}</span>`);
    } else status(`<span class="err">${esc(res.error)}</span>`);
  }

  function renderMe() {
    const m = S.me;
    $('me-card').innerHTML = `<span>Your rating <b>${Math.round(m.rating)}</b></span><span>${m.wins}W ${m.losses}L${m.draws ? ` ${m.draws}D` : ''}</span>`;
  }

  function renderLeague() {
    const rows = [...S.roster].sort((a, b) => b.rating - a.rating).map((b, i) => {
      const d = Math.round(b.rating - b.strength);
      const delta = d ? `<span class="delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d}</span>` : '';
      return `<tr data-id="${esc(b.id)}"><td>${i + 1}</td><td><span class="dot" style="background:hsl(${b.hue} 65% 55%)"></span>${esc(b.name)}</td><td class="n">${b.strength}</td><td class="n">${Math.round(b.rating)}${delta}</td><td class="n">${b.wins}–${b.losses}–${b.draws}</td></tr>`;
    });
    const body = $('leaderboard').tBodies[0];
    A.flip(body, 'tr', (el) => el.dataset.id, () => { body.innerHTML = rows.join(''); });
  }

  function renderExtras() {
    const swatchKeys = ['cell', 'L2', 'L3', 'W2', 'W3'];
    $('theme-list').innerHTML = Object.values(S.themes).map((t) => {
      const open = S.monet.themeUnlocked(t);
      return `<button class="theme" data-id="${esc(t.id)}" aria-pressed="${t.id === S.settings.theme}" ${open ? '' : 'disabled'}><div class="swatch">${swatchKeys.map((k) => `<i style="background:${esc(t.tokens[k])}"></i>`).join('')}</div><div class="tn">${esc(t.name)}</div><div class="tp">${open ? 'Free' : 'Locked'}</div></button>`;
    }).join('');
    $('powerup-list').innerHTML = Object.entries(S.monet.config.powerUps).map(([, p]) =>
      `<li><span>${esc(p.label)}<small>${esc(p.description)}</small></span><span class="badge${p.enabled ? ' on' : ''}">${p.enabled ? 'Free' : 'Coming soon'}</span></li>`).join('');
  }

  // ---------- player input ----------
  async function pickWild() {
    const dlg = $('dlg-wild');
    if (!$('wild-letters').children.length) $('wild-letters').innerHTML = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `<button value="${c}">${c}</button>`).join('');
    dlg.returnValue = '';
    dlg.showModal();
    return new Promise((res) => dlg.addEventListener('close', () => res(/^[A-Z]$/.test(dlg.returnValue) ? dlg.returnValue : null), { once: true }));
  }

  async function placeAt(i, ri) {
    const ch = S.game.players[0].rack[ri];
    let letter = ch, blank = false;
    if (ch === '?') { letter = await pickWild(); blank = true; if (!letter) return; }
    const size = S.ctx.spec.size;
    S.pending.push({ row: Math.floor(i / size), col: i % size, letter, blank, ri });
    S.selected = null; S.hint = null; S.justPlaced = i;
    render();
  }

  $('board').addEventListener('click', (e) => {
    const el = e.target.closest('.cell');
    if (!el || !isMyTurn()) return;
    const i = +el.dataset.i;
    if (S.game.board.cells[i]) return;
    const k = S.pending.findIndex((p) => p.row * S.ctx.spec.size + p.col === i);
    if (k >= 0) { S.pending.splice(k, 1); render(); return; }
    if (S.selected != null) placeAt(i, S.selected);
    else { A.shake($('rack')); status('Pick a tile from your rack first.'); }
  });

  $('board').addEventListener('keydown', async (e) => {
    const el = e.target.closest('.cell');
    if (!el || !isMyTurn()) return;
    const i = +el.dataset.i, size = S.ctx.spec.size;
    const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: size, ArrowUp: -size };
    if (moves[e.key] != null) { e.preventDefault(); $('board').children[Math.min(size * size - 1, Math.max(0, i + moves[e.key]))]?.focus(); return; }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      const k = S.pending.findIndex((p) => p.row * size + p.col === i);
      if (k >= 0) { S.pending.splice(k, 1); render(); }
      return;
    }
    if (!/^[a-z]$/i.test(e.key) || S.game.board.cells[i] || S.pending.some((p) => p.row * size + p.col === i)) return;
    const L = e.key.toUpperCase(), used = new Set(S.pending.map((p) => p.ri)), rack = S.game.players[0].rack;
    let ri = rack.findIndex((ch, j) => ch === L && !used.has(j));
    let blank = false;
    if (ri < 0) { ri = rack.findIndex((ch, j) => ch === '?' && !used.has(j)); blank = true; }
    if (ri < 0) return;
    S.pending.push({ row: Math.floor(i / size), col: i % size, letter: L, blank, ri });
    S.justPlaced = i;
    render();
    $('board').children[Math.min(size * size - 1, i + 1)]?.focus();
  });

  $('rack').addEventListener('click', (e) => {
    const el = e.target.closest('.rtile');
    if (!el || !isMyTurn()) return;
    const ri = +el.dataset.ri;
    S.selected = S.selected === ri ? null : ri;
    renderRack();
  });

  $('btn-play').addEventListener('click', () => {
    if (!isMyTurn()) return;
    const res = E.applyAction(S.game, { type: 'play', placements: S.pending.map(({ row, col, letter, blank }) => ({ row, col, letter, blank })) }, S.ctx);
    if (!res.ok) { status(`<span class="err">${esc(res.error)}</span>`); A.shake($('board')); return; }
    afterAction(res.event); scheduleBot();
  });
  $('btn-recall').addEventListener('click', () => { S.pending = []; S.selected = null; render(); });
  $('btn-shuffle').addEventListener('click', () => {
    S.pending = []; S.selected = null;
    const r = S.game.players[0].rack, perm = r.map((_, i) => i);
    for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    const old = r.slice();
    [...$('rack').children].forEach((el, i) => { el.dataset.k = i; });
    A.flip($('rack'), '.rtile', (el) => el.dataset.k, () => {
      perm.forEach((from, j) => { r[j] = old[from]; });
      render();
      [...$('rack').children].forEach((el, j) => { el.dataset.k = perm[j]; });
    });
  });
  $('btn-pass').addEventListener('click', () => {
    if (!isMyTurn()) return;
    afterAction(E.applyAction(S.game, { type: 'pass' }, S.ctx).event); scheduleBot();
  });
  $('btn-hint').addEventListener('click', () => {
    if (!isMyTurn() || !S.monet.canUse('hint')) return;
    S.pending = []; S.selected = null;
    const m = E.bestMove(S.game, S.ctx, S.game.players[0].rack);
    S.monet.consume('hint');
    S.hint = m;
    render();
    status(m ? `Hint: <b>${esc(m.word)}</b> for ${m.score} – shown in outline on the board.` : 'No word is possible with this rack. Try a swap.');
  });

  $('btn-swap').addEventListener('click', () => {
    if (!isMyTurn()) return;
    S.pending = []; render();
    const rack = S.game.players[0].rack, chosen = new Set();
    $('swap-rack').innerHTML = rack.map((ch, i) => `<button type="button" class="rtile" data-ri="${i}" aria-pressed="false">${ch === '?' ? '' : ch}</button>`).join('');
    $('swap-rack').onclick = (e) => {
      const b = e.target.closest('.rtile'); if (!b) return;
      const i = +b.dataset.ri; chosen.has(i) ? chosen.delete(i) : chosen.add(i);
      b.setAttribute('aria-pressed', String(chosen.has(i)));
    };
    const dlg = $('dlg-swap');
    dlg.returnValue = '';
    dlg.showModal();
    dlg.addEventListener('close', () => {
      if (dlg.returnValue !== 'ok' || !chosen.size) return;
      const res = E.applyAction(S.game, { type: 'exchange', tiles: [...chosen].map((i) => rack[i]) }, S.ctx);
      if (!res.ok) { status(`<span class="err">${esc(res.error)}</span>`); return; }
      afterAction(res.event); scheduleBot();
    }, { once: true });
  });

  // ---------- panel ----------
  $('setup').addEventListener('submit', (e) => { e.preventDefault(); startHumanGame(); });
  $('opt-mode').addEventListener('change', updateModeNote);
  $('opt-theme').addEventListener('change', (e) => applyTheme(e.target.value));
  $('theme-list').addEventListener('click', (e) => { const b = e.target.closest('.theme'); if (b && !b.disabled) applyTheme(b.dataset.id); });

  for (const tab of document.querySelectorAll('[role=tab]')) {
    tab.addEventListener('click', () => {
      for (const t of document.querySelectorAll('[role=tab]')) {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        $(t.getAttribute('aria-controls')).hidden = !on;
      }
    });
  }

  $('btn-pro').addEventListener('click', async () => {
    const res = await S.monet.purchasePro();
    showMsg('Pro is on the way', res.ok ? '<p>Thank you – Pro is now active.</p>' : '<p>Everything is free during early access: no ads, every theme and unlimited hints. The upgrade will appear here when it launches.</p>');
  });

  $('opt-anim').addEventListener('change', (e) => { S.settings.animations = e.target.checked; A.setAnimations(e.target.checked); saveSettings(); });
  $('btn-watch').addEventListener('click', startWatch);
  $('btn-watch-stop').addEventListener('click', () => stopWatching(true));
  $('btn-watch-pause').addEventListener('click', () => {
    S.paused = !S.paused;
    $('btn-watch-pause').textContent = S.paused ? 'Resume' : 'Pause';
    if (!S.paused) scheduleBot(); else clearTimeout(S.botTimer);
  });

  $('btn-sim').addEventListener('click', async () => {
    if (S.sim.running) { S.sim.stop = true; return; }
    if (!S.dict) return;
    const n = Number($('sim-count').value), ctx = ctxFor($('sim-mode').value);
    S.sim = { running: true, stop: false };
    $('btn-sim').textContent = 'Stop';
    $('sim-progress').hidden = false;
    const t0 = performance.now();
    let done = 0;
    await E.runLeague(S.roster, n, ctx, {
      seed: E.randomSeed(),
      shouldStop: () => S.sim.stop,
      yieldFn: () => sleep(0),
      onGame: ({ a, b, scores }) => {
        done++;
        $('sim-bar').style.width = `${(done / n) * 100}%`;
        $('sim-text').textContent = `${done} / ${n}`;
        $('sim-recent').textContent = `Latest: ${a.name} ${scores[0]} – ${scores[1]} ${b.name}`;
        if (done % 5 === 0 || done === n) renderLeague();
      },
    });
    saveRoster(); renderLeague(); fillBotSelects();
    $('sim-text').textContent = `${done} games in ${((performance.now() - t0) / 1000).toFixed(1)} s`;
    $('btn-sim').textContent = 'Simulate';
    S.sim.running = false;
  });

  $('btn-new-roster').addEventListener('click', () => {
    if (S.sim.running) return;
    S.roster = E.createRoster(ROSTER_SIZE, E.randomSeed());
    S.settings.opponent = [...S.roster].sort((a, b) => Math.abs(a.rating - 1300) - Math.abs(b.rating - 1300))[0].id;
    saveRoster(); saveSettings(); fillBotSelects(); renderLeague();
    $('opt-opponent').value = S.settings.opponent;
    if (S.dict) startHumanGame();
  });
  $('btn-reset-ratings').addEventListener('click', () => {
    if (S.sim.running) return;
    for (const b of S.roster) Object.assign(b, { rating: b.strength, games: 0, wins: 0, losses: 0, draws: 0 });
    saveRoster(); renderLeague(); fillBotSelects();
  });

  function showMsg(title, html) {
    $('msg-title').textContent = title;
    $('msg-body').innerHTML = html;
    $('dlg-msg').showModal();
  }

  boot().catch((err) => { console.error(err); status(`<span class="err">Could not start: ${esc(err.message)}</span>`); });
}
