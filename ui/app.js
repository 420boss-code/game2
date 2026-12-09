// UI layer: routing, rendering and input. All rules, scoring, clocks and bots live in /core.
import * as E from '../core/index.js';
import { storage } from './storage.js';
import { createMonetization } from './monetization.js';
import * as Fx from './anim.js';

{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const now = () => performance.now();
  const ROSTER_SIZE = 16, HISTORY_MAX = 15;
  const CATS = ['bullet', 'blitz', 'rapid', 'classical', 'untimed', 'puzzle'];

  const S = {
    manifest: null, modes: {}, boards: {}, tilesets: {}, themes: {}, skins: {}, tcs: null, dict: null, monet: null,
    roster: [], me: null, settings: null, history: [], ctxCache: {},
    sessions: { play: null, watch: null, puzzles: null, review: null }, cur: null, route: 'play',
    sim: { running: false, stop: false },
  };

  // ---------- loading ----------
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
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress(got); }
    return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
  }

  function makeCtx(variantId, boardSeed) {
    const rules = S.modes[variantId] || S.modes.classic;
    const key = rules.shuffleBoard ? null : rules.id;
    if (key && S.ctxCache[key]) return S.ctxCache[key];
    let layout = S.boards[rules.board];
    if (rules.shuffleBoard) layout = E.shuffleLayout(layout, boardSeed);
    const ctx = { rules, spec: E.compileBoard(layout), tileset: E.compileTileset(S.tilesets[rules.tileset]), dict: S.dict };
    if (key) S.ctxCache[key] = ctx;
    return ctx;
  }

  const save = {
    roster: () => storage.set('roster', S.roster), me: () => storage.set('me', S.me),
    settings: () => storage.set('settings', S.settings), history: () => storage.set('history', S.history),
  };
  const botById = (id) => S.roster.find((b) => b.id === id);
  const tcById = (id) => S.tcs.controls.find((t) => t.id === id) || S.tcs.controls[1];
  const tier = (r) => (r < 1000 ? ['Novice', 0] : r < 1400 ? ['Club', 1] : r < 1800 ? ['Expert', 2] : r < 2100 ? ['Master', 4] : ['Legend', 4]);
  const tierHTML = (r) => { const [t, k] = tier(r); return `<span class="tier t${k}">${t}</span>`; };
  const initials = (n) => n.replace(/[^A-Za-z]/g, '').slice(0, 2).replace(/^./, (c) => c.toUpperCase());
  const avatar = (bot, sm = false) => bot
    ? `<span class="av${sm ? ' sm' : ''}" style="background:hsl(${bot.hue} 42% 42%)">${esc(initials(bot.name))}</span>`
    : `<span class="av${sm ? ' sm' : ''}" style="background:var(--accent);color:var(--accentInk)">Y</span>`;
  const fmtClock = (ms) => {
    ms = Math.max(0, ms);
    if (ms < 10000) return `0:0${(ms / 1000).toFixed(1)}`;
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const todaySeed = () => { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };

  // ---------- boot ----------
  async function boot() {
    const m = (S.manifest = await loadJSON('config/manifest.json'));
    const [modes, boards, tilesets, themes, skins, tcs, monCfg] = await Promise.all([
      Promise.all(m.modes.map((id) => loadJSON(`config/rules/${id}.json`))),
      Promise.all(m.boards.map((id) => loadJSON(`config/boards/${id}.json`))),
      Promise.all(m.tilesets.map((id) => loadJSON(`config/tilesets/${id}.json`))),
      Promise.all(m.themes.map((id) => loadJSON(`config/themes/${id}.json`))),
      Promise.all(m.skins.map((id) => loadJSON(`config/skins/${id}.json`))),
      loadJSON('config/timecontrols.json'),
      loadJSON('config/monetization.json'),
    ]);
    for (const x of modes) S.modes[x.id] = x;
    for (const x of boards) S.boards[x.id] = x;
    for (const x of tilesets) S.tilesets[x.id] = x;
    for (const x of themes) S.themes[x.id] = x;
    for (const x of skins) S.skins[x.id] = x;
    S.tcs = tcs;
    S.monet = createMonetization(monCfg, storage);
    $('brand-name').textContent = m.brand.name;
    document.title = m.brand.name;

    S.settings = { skin: null, theme: null, tc: 'blitz-5-5', variant: m.defaultMode, animations: true, coords: true, annotate: true, ...storage.get('settings', {}) };
    S.roster = storage.get('roster') || E.createRoster(ROSTER_SIZE, E.randomSeed());
    const oldMe = storage.get('me') || {};
    S.me = { ratings: {}, games: {}, wins: 0, losses: 0, draws: 0, ...oldMe };
    for (const c of CATS) { S.me.ratings[c] ??= Math.round(oldMe.rating || 1200); S.me.games[c] ??= 0; }
    delete S.me.rating;
    S.history = storage.get('history', []);
    save.roster(); save.me();

    applySkin(S.settings.skin);
    Fx.setAnimations(S.settings.animations !== false);
    $('opt-anim').checked = S.settings.animations !== false;
    $('opt-coords').checked = S.settings.coords !== false;
    $('opt-annotate').checked = S.settings.annotate !== false;
    S.monet.renderSlots();
    renderSideMe(); renderLobby(); renderLeaderboard(); renderStore(); renderPrefs();
    $('sim-mode').innerHTML = Object.values(S.modes).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');

    window.addEventListener('hashchange', () => route(location.hash.slice(1)));
    route(location.hash.slice(1) || 'play');

    const text = await loadText(m.dictionaries.enable.file, (n) => setLoading(`Loading the word list… ${Math.round(n / 1024)} KB`));
    setLoading('Building the dictionary…');
    await sleep(20);
    S.dict = E.Dictionary.fromText(text, { maxLength: 15 });
    for (const k in S.ctxCache) S.ctxCache[k].dict = S.dict;
    setLoading('');
    renderDailyTeaser();
    route(S.route);
    setInterval(tick, 100);
  }
  function setLoading(msg) {
    S.loading = msg;
    $('status').textContent = msg;
    $('lobby-note').hidden = !msg; $('lobby-note').textContent = msg;
  }

  // ---------- appearance ----------
  function resolveSkin(id) {
    if (id && S.skins[id]) return S.skins[id];
    const forced = document.documentElement.dataset.theme;
    const light = forced ? forced === 'light' : matchMedia('(prefers-color-scheme: light)').matches;
    return S.skins[light ? 'daylight' : 'midnight'];
  }
  function applySkin(id) {
    const skin = resolveSkin(id);
    const root = document.documentElement.style;
    for (const [k, v] of Object.entries(skin.tokens)) root.setProperty(`--${k}`, v);
    root.setProperty('color-scheme', skin.dark ? 'dark' : 'light');
    applyBoardTheme(S.settings.theme || skin.boardTheme, false);
    document.querySelectorAll('#skin-list .opt').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.id === (id || 'auto'))));
  }
  function applyBoardTheme(id, remember = true) {
    const t = S.themes[id] || S.themes.harbour;
    for (const [k, v] of Object.entries(t.tokens)) document.documentElement.style.setProperty(`--${k}`, v);
    if (remember) { S.settings.theme = t.id; save.settings(); }
    document.querySelectorAll('#theme-list .opt, #store-themes .opt').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.id === t.id)));
  }
  new MutationObserver(() => { if (!S.settings?.skin && S.skins.midnight) applySkin(null); }).observe(document.documentElement, { attributeFilter: ['data-theme'] });

  // ---------- routing ----------
  function route(name) {
    const valid = ['play', 'puzzles', 'watch', 'leaderboard', 'store', 'prefs', 'review'];
    if (!valid.includes(name)) name = 'play';
    S.route = name;
    document.querySelectorAll('#nav a').forEach((a) => a.setAttribute('aria-current', a.dataset.route === (name === 'review' ? 'play' : name) ? 'page' : 'false'));
    for (const v of document.querySelectorAll('.view')) v.hidden = true;
    const tv = S.sessions.watch;
    if (tv && name !== 'watch' && !tv.paused) pause(tv, true);

    if (name === 'leaderboard') { renderLeaderboard(); $('view-leaderboard').hidden = false; return; }
    if (name === 'store') { $('view-store').hidden = false; return; }
    if (name === 'prefs') { $('view-prefs').hidden = false; return; }
    if (!S.dict) { // engine not ready: show the lobby with a loading note
      $('view-lobby').hidden = false; return;
    }
    if (name === 'play') {
      const g = S.sessions.play;
      if (g && !g.game.over) show(g); else { renderLobby(); $('view-lobby').hidden = false; S.cur = null; }
      return;
    }
    if (name === 'review') { if (S.sessions.review) show(S.sessions.review); else route('play'); return; }
    if (name === 'puzzles') { show(S.sessions.puzzles || startPuzzle(!storage.get(`daily.${todaySeed()}`))); return; }
    if (name === 'watch') {
      if (!tv) startTV(); else { show(tv); if (tv.pausedByRoute) pause(tv, false); }
    }
  }

  // ---------- sessions ----------
  function newSession(kind, o) {
    return {
      kind, pending: [], selected: null, hint: null, fresh: new Map(), dealt: o.game.players[o.humanIdx ?? 0]?.rack?.length || 0,
      prevRackLen: 0, shown: [0, 0], justPlaced: -1, viewIndex: null, turnStart: now(), timer: null, paused: false, speed: 1,
      status: '', recorded: false, humanIdx: -1, bots: [null, null], tc: null, ...o,
    };
  }

  function show(G) {
    S.cur = G;
    $('view-arena').hidden = false;
    buildBoard(G);
    render(G, false);
    Fx.rippleBoard($('board'), G.ctx.spec.size, G.ctx.spec.start);
  }

  function startGame({ tcId = S.settings.tc, variant = S.settings.variant, bot }) {
    const old = S.sessions.play;
    if (old) clearTimeout(old.timer);
    const tc = tcById(tcId);
    const boardSeed = E.randomSeed();
    const ctx = makeCtx(variant, boardSeed);
    const humanIdx = Math.random() < 0.5 ? 0 : 1;
    const players = [0, 1].map((i) => (i === humanIdx ? { id: 'me', name: 'You', type: 'human' } : { id: bot.id, name: bot.name, type: 'bot' }));
    const game = E.createGame({ ctx, seed: E.randomSeed(), players, timeControl: tc.initial ? tc : null });
    const G = newSession('game', { game, ctx, tc, variant, boardSeed, humanIdx, annotate: S.settings.annotate !== false });
    G.bots[1 - humanIdx] = bot;
    G.myRatingBefore = S.me.ratings[tc.category];
    G.botRatingBefore = bot.rating;
    G.status = humanIdx === 0 ? 'You move first. Pick a tile, then a square – or click a square and type.' : `${esc(bot.name)} moves first.`;
    S.sessions.play = G;
    S.monet.resetPerGame();
    S.settings.tc = tc.id; S.settings.variant = variant; save.settings();
    if (location.hash !== '#play') location.hash = 'play'; else route('play');
    scheduleBot(G);
  }

  function startTV() {
    const pool = [...S.roster].sort(() => Math.random() - 0.5);
    const [a, b] = pool;
    const variant = Object.keys(S.modes)[Math.floor(Math.random() * Object.keys(S.modes).length)];
    const tc = tcById('blitz-5-5');
    const boardSeed = E.randomSeed();
    const ctx = makeCtx(variant, boardSeed);
    const game = E.createGame({ ctx, seed: E.randomSeed(), timeControl: tc, players: [a, b].map((x) => ({ id: x.id, name: x.name, type: 'bot' })) });
    const old = S.sessions.watch;
    const G = newSession('watch', { game, ctx, tc, variant, boardSeed, bots: [a, b], annotate: true, speed: old?.speed || 4 });
    if (old) clearTimeout(old.timer);
    G.status = `Live: ${esc(a.name)} against ${esc(b.name)}.`;
    S.sessions.watch = G;
    if (S.route === 'watch') show(G);
    scheduleBot(G);
    return G;
  }

  function startPuzzle(daily) {
    const ctx = makeCtx('classic');
    const seed = daily ? todaySeed() : E.randomSeed();
    const pz = E.makePuzzle(ctx, seed);
    const game = { board: pz.board, players: [{ id: 'me', name: 'You', type: 'human', rack: pz.rack.slice(), score: 0 }], current: 0, log: [], bag: new Array(pz.bag).fill('?'), over: false, clock: null };
    const G = newSession('puzzle', { game, ctx, puzzle: pz, daily, humanIdx: 0, solved: null, attempted: false });
    G.status = 'Find the highest-scoring play with this rack.';
    S.sessions.puzzles = G;
    if (S.route === 'puzzles') show(G);
    return G;
  }

  function openReview(h) {
    const ctx = makeCtx(h.variant, h.boardSeed);
    const players = h.players.map((p, i) => ({ id: p.bot ? `h${i}` : 'me', name: p.name, type: p.bot ? 'bot' : 'human', rack: [], score: h.scores[i] }));
    const game = { board: null, players, log: h.log, over: true, result: { reason: h.reason, winners: h.winners || [] }, current: 0, bag: [], clock: null };
    game.board = E.boardAfter(game, h.log.length, ctx);
    const G = newSession('review', { game, ctx, tc: tcById(h.tcId), variant: h.variant, humanIdx: h.humanIdx, viewIndex: h.log.length, entry: h, recorded: true });
    G.bots = h.players.map((p) => (p.bot ? { name: p.name, hue: p.hue, rating: p.rating } : null));
    G.status = 'Step through the game with the arrows or by clicking moves.';
    S.sessions.review = G;
    location.hash = 'review';
    route('review');
  }

  // ---------- turn flow ----------
  const isHumanTurn = (G) => G && !G.game.over && G.viewIndex == null && (G.kind === 'puzzle' ? G.solved == null : G.kind === 'game' && G.game.current === G.humanIdx);

  function thinkMs(G) {
    const cat = G.tc?.category || 'untimed';
    const [lo, hi] = S.tcs.botThinkSeconds[cat] || [1, 3];
    let ms = (lo + Math.random() * (hi - lo)) * 1000;
    if (G.game.clock) ms = Math.min(ms, G.game.clock.remaining[G.game.current] * 0.12 + G.game.clock.increment * 0.8);
    return Math.max(400, ms);
  }

  function scheduleBot(G) {
    clearTimeout(G.timer);
    if (G.game.over) { gameOver(G); return; }
    if (G.paused || G.game.players[G.game.current].type !== 'bot') return;
    const think = thinkMs(G);
    G.timer = setTimeout(() => botMove(G, think), think / G.speed);
  }

  function botMove(G, think) {
    if (G.game.over || G.paused) return;
    const bot = G.bots[G.game.current];
    const action = E.chooseBotAction(bot, G.game, G.ctx);
    let res = E.applyAction(G.game, action, G.ctx, { elapsed: think, annotate: G.annotate });
    if (!res.ok) res = E.applyAction(G.game, { type: 'pass' }, G.ctx, { elapsed: think, annotate: G.annotate });
    afterAction(G, res.event);
  }

  function afterAction(G, ev) {
    const size = G.ctx.spec.size;
    G.fresh = new Map(ev.type === 'play' ? ev.placements.map((p, k) => [p.row * size + p.col, k]) : []);
    if (G.humanIdx >= 0 && ev.player === G.humanIdx && (ev.type === 'play' || ev.type === 'exchange')) {
      const used = ev.type === 'play' ? ev.placements.length : ev.count;
      G.dealt = Math.max(0, G.game.players[G.humanIdx].rack.length - (G.prevRackLen - used));
    }
    G.pending = []; G.selected = null; G.hint = null; G.justPlaced = -1;
    G.turnStart = now();
    const who = esc(G.game.players[ev.player].name);
    if (ev.type === 'play') G.status = `${who} played <b>${ev.words.map((w) => esc(w.word)).join(', ')}</b> for ${ev.score}${ev.bonus ? ` – full-rack bonus ${ev.bonus}` : ''}.`;
    else if (ev.type === 'exchange') G.status = `${who} swapped ${ev.count} tile${ev.count > 1 ? 's' : ''}.`;
    else if (ev.type === 'pass') G.status = `${who} passed.`;
    else if (ev.type === 'time') G.status = `${who} ran out of time.`;
    else if (ev.type === 'resign') G.status = `${who} resigned.`;
    if (G === S.cur) {
      render(G, true);
      if (ev.type === 'play') {
        const last = ev.placements[ev.placements.length - 1];
        const cellEl = $('board').children[last.row * size + last.col];
        setTimeout(() => {
          if (G !== S.cur || !cellEl.isConnected) return;
          Fx.floatText($('frame'), cellEl, `+${ev.score}`, ev.score >= 50);
          if (ev.bonus) Fx.burst($('frame'), cellEl, 22);
        }, ev.placements.length * 70 + 120);
      }
    }
    if (G.game.over) gameOver(G); else scheduleBot(G);
  }

  async function gameOver(G) {
    if (G.recorded) return;
    G.recorded = true;
    clearTimeout(G.timer);
    const g = G.game;
    if (G.kind === 'game') {
      const bot = G.bots[1 - G.humanIdx], cat = G.tc.category;
      const out = E.outcomeFor(g, G.humanIdx);
      const k = S.me.games[cat] < 10 ? 40 : 24;
      [S.me.ratings[cat], bot.rating] = E.updateElo(S.me.ratings[cat], bot.rating, out, k);
      S.me.ratings[cat] = Math.round(S.me.ratings[cat]);
      S.me.games[cat]++; bot.games++;
      if (out === 1) { S.me.wins++; bot.losses++; } else if (out === 0) { S.me.losses++; bot.wins++; } else { S.me.draws++; bot.draws++; }
      G.delta = S.me.ratings[cat] - G.myRatingBefore;
      S.history.unshift({
        id: Date.now(), ts: Date.now(), variant: G.variant, tcId: G.tc.id, boardSeed: G.boardSeed, humanIdx: G.humanIdx,
        players: g.players.map((p, i) => (i === G.humanIdx ? { name: 'You', rating: G.myRatingBefore, bot: false } : { name: bot.name, rating: Math.round(G.botRatingBefore), hue: bot.hue, bot: true })),
        scores: g.players.map((p) => p.score), outcome: out, delta: G.delta, reason: g.result.reason, winners: g.result.winners,
        log: g.log.map(({ best, ...ev }) => (best ? { ...ev, best: { word: best.word, score: best.score } } : ev)),
      });
      S.history.length = Math.min(S.history.length, HISTORY_MAX);
      save.me(); save.roster(); save.history();
      renderSideMe();
      G.status = out === 1 ? 'You won. Step through the moves to review the game.' : out === 0 ? `${esc(bot.name)} won. Step through the moves to see where it turned.` : 'A draw.';
      if (G === S.cur) { render(G, false); if (out === 1) Fx.burst($('frame'), $('board'), 30); }
      await S.monet.onGameEnd();
    } else if (G.kind === 'watch') {
      E.recordResult(G.bots[0], G.bots[1], g);
      save.roster();
      const [p0, p1] = g.players;
      G.status = `Final: ${esc(p0.name)} ${p0.score} – ${p1.score} ${esc(p1.name)}. Next match in a few seconds…`;
      if (G === S.cur) render(G, false);
      setTimeout(() => { if (S.sessions.watch === G && !G.paused) startTV(); }, 6000 / Math.min(G.speed, 2));
    }
  }

  function pause(G, on, byRoute = true) {
    if (on === G.paused) return;
    G.paused = on;
    G.pausedByRoute = on && byRoute;
    if (on) { clearTimeout(G.timer); G.pausedAt = now(); } else if (G.kind === 'watch' && G.game.over) { startTV(); return; } else { G.turnStart += now() - (G.pausedAt || now()); scheduleBot(G); }
    if (G === S.cur) renderControls(G);
  }

  function remainingFor(G, i) {
    const c = G.game.clock;
    if (!c) return null;
    let r = c.remaining[i];
    if (!G.game.over && G.game.current === i && G.viewIndex == null) r -= ((G.paused ? G.pausedAt : now()) - G.turnStart) * G.speed;
    return r;
  }

  function tick() {
    for (const G of [S.sessions.play, S.sessions.watch]) {
      if (!G || G.game.over || !G.game.clock || G.paused) continue;
      if (remainingFor(G, G.game.current) <= 0) { clearTimeout(G.timer); afterAction(G, E.flag(G.game, G.game.current).event); }
    }
    const G = S.cur;
    if (!G?.game.clock) return;
    for (const el of document.querySelectorAll('.clock[data-i]')) {
      const i = +el.dataset.i, r = remainingFor(G, i);
      el.textContent = fmtClock(r);
      el.classList.toggle('on', !G.game.over && G.game.current === i);
      el.classList.toggle('low', !G.game.over && r < 20000 && G.game.current === i);
    }
  }

  // ---------- arena rendering ----------
  function buildBoard(G) {
    const { size } = G.ctx.spec;
    const el = $('board');
    $('frame').style.setProperty('--n', size);
    el.style.setProperty('--n', size);
    let html = '';
    for (let i = 0; i < size * size; i++) html += `<button class="cell" role="gridcell" data-i="${i}" data-k="${G.ctx.spec.kinds[i]}" aria-label="${String.fromCharCode(65 + (i % size))}${Math.floor(i / size) + 1}"></button>`;
    el.innerHTML = html;
    $('coord-cols').innerHTML = Array.from({ length: size }, (_, c) => `<span>${String.fromCharCode(65 + c)}</span>`).join('');
    $('coord-rows').innerHTML = Array.from({ length: size }, (_, r) => `<span>${r + 1}</span>`).join('');
    $('frame').classList.toggle('nocoords', S.settings.coords === false);
  }

  function tileHTML(G, letter, blank, cls = '', delay = 0) {
    const v = blank ? '' : `<sub>${G.ctx.tileset.valueOf(letter)}</sub>`;
    return `<span class="tile${blank ? ' wild' : ''} ${cls}"${delay ? ` style="--d:${delay}ms"` : ''}>${letter}${v}</span>`;
  }

  function render(G, animate) {
    renderHead(G); renderBars(G); renderBoard(G, animate); renderRack(G); renderMoves(G); renderResult(G); renderPuzzleBox(G); renderControls(G);
    $('review-nav').hidden = !(G.game.over || G.kind === 'review');
    $('status').innerHTML = S.loading || G.status;
  }

  function renderBoard(G, animate) {
    const { spec } = G.ctx;
    let cells = G.game.board.cells, fresh = G.fresh;
    if (G.viewIndex != null && G.viewIndex !== G.game.log.length) {
      cells = E.boardAfter(G.game, G.viewIndex, G.ctx).cells;
      const ev = G.game.log[G.viewIndex - 1];
      fresh = new Map(ev?.type === 'play' ? ev.placements.map((p, k) => [p.row * spec.size + p.col, k]) : []);
      animate = false;
    } else if (G.viewIndex != null) {
      const ev = G.game.log[G.viewIndex - 1];
      fresh = new Map(ev?.type === 'play' ? ev.placements.map((p, k) => [p.row * spec.size + p.col, k]) : []);
    }
    const pend = new Map(G.pending.map((p) => [p.row * spec.size + p.col, p]));
    const ghost = new Map((G.hint?.placements || []).map((p) => [p.row * spec.size + p.col, p.letter]));
    for (const el of $('board').children) {
      const i = +el.dataset.i, cell = cells[i], p = pend.get(i);
      el.classList.toggle('ghost', ghost.has(i) && !cell && !p);
      if (ghost.has(i)) el.dataset.g = ghost.get(i); else delete el.dataset.g;
      if (cell) el.innerHTML = tileHTML(G, cell.letter, cell.blank, fresh.has(i) ? `fresh${animate ? ' drop' : ''}` : '', animate && fresh.has(i) ? fresh.get(i) * 70 : 0);
      else if (p) el.innerHTML = tileHTML(G, p.letter, p.blank, `pending${i === G.justPlaced ? ' pop' : ''}`);
      else el.textContent = spec.labels[i];
    }
  }

  function renderHead(G) {
    const v = S.modes[G.variant || 'classic'];
    let ttl, sub;
    if (G.kind === 'puzzle') { ttl = G.daily ? 'Daily puzzle' : 'Puzzle training'; sub = `Puzzle rating ${G.puzzle.rating} · ${G.puzzle.bag} tiles left in the bag`; }
    else if (G.kind === 'watch') { ttl = 'Letterfield TV'; sub = `${G.tc.name} ${G.tc.label} · ${v.name} · live bot game`; }
    else if (G.kind === 'review') { ttl = 'Game review'; sub = `${G.tc.name} ${G.tc.label} · ${v.name} · ${new Date(G.entry.ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`; }
    else { ttl = `${G.tc.name} ${G.tc.label}`; sub = `${v.name} · Rated${G.ctx.rules.shuffleBoard ? ' · board shuffled' : ''}`; }
    $('panel-head').innerHTML = `<div class="ttl">${esc(ttl)}</div><div class="sub">${esc(sub)}</div>`;
  }

  function barHTML(G, i) {
    if (G.kind === 'puzzle') {
      return i === 0
        ? `<div class="who"><span class="av" style="background:var(--surface2);color:var(--ink)">?</span><div><div class="nm">Puzzle #${G.puzzle.seed % 100000}</div><div class="rt">${G.puzzle.rating} · ${tierHTML(G.puzzle.rating)}</div></div></div>`
        : `<div class="who">${avatar(null)}<div><div class="nm">You</div><div class="rt">Puzzles ${S.me.ratings.puzzle}</div></div></div>`;
    }
    const p = G.game.players[i], bot = G.bots[i];
    const rating = bot ? Math.round(bot.rating) : (G.kind === 'review' ? G.entry.players[i].rating : S.me.ratings[G.tc?.category || 'untimed']);
    const turn = !G.game.over && G.game.current === i;
    const clock = G.game.clock ? `<span class="clock" data-i="${i}">${fmtClock(remainingFor(G, i))}</span>` : '';
    return `<div class="who">${avatar(bot)}<div><div class="nm">${esc(p.name)}</div><div class="rt">${rating}</div></div></div><span class="pts" data-i="${i}">${G.shown[i]}</span>${clock}`;
  }

  function renderBars(G) {
    const top = G.kind === 'puzzle' ? 0 : G.humanIdx >= 0 ? 1 - G.humanIdx : 1;
    const bottom = G.kind === 'puzzle' ? 1 : G.humanIdx >= 0 ? G.humanIdx : 0;
    for (const [id, i] of [['pbar-top', top], ['pbar-bottom', bottom]]) {
      $(id).innerHTML = barHTML(G, i);
      $(id).classList.toggle('turn', G.kind !== 'puzzle' && !G.game.over && G.game.current === i);
    }
    if (G.kind === 'puzzle') return;
    G.game.players.forEach((p, i) => {
      const target = G.viewIndex != null && G.viewIndex < G.game.log.length ? scoreAt(G, i, G.viewIndex) : p.score;
      const el = document.querySelector(`.pts[data-i="${i}"]`);
      if (G.shown[i] !== target) { Fx.countUp(el, G.shown[i], target); G.shown[i] = target; }
    });
    tick();
  }
  const scoreAt = (G, i, n) => G.game.log.slice(0, n).reduce((a, e) => a + (e.player === i ? e.score || 0 : 0), 0);

  function renderRack(G) {
    const show = G.humanIdx >= 0 && G.kind !== 'review';
    $('rack-row').hidden = !show;
    if (!show) return;
    const used = new Set(G.pending.map((p) => p.ri));
    const rack = G.game.players[G.humanIdx].rack, dealFrom = rack.length - G.dealt;
    $('rack').innerHTML = rack.map((ch, i) =>
      `<button class="rtile${used.has(i) ? ' hidden' : ''}${i >= dealFrom ? ' deal' : ''}"${i >= dealFrom ? ` style="--d:${(i - dealFrom) * 70}ms"` : ''} data-ri="${i}" aria-pressed="${G.selected === i}" aria-label="${ch === '?' ? 'Wild tile' : ch}">${ch === '?' ? '' : ch}<sub>${ch === '?' ? '' : G.ctx.tileset.valueOf(ch)}</sub></button>`).join('');
    G.dealt = 0; G.prevRackLen = rack.length;
  }

  function evLabel(ev) {
    if (ev.type === 'play') return ev.words[0].word;
    if (ev.type === 'exchange') return `Swap ${ev.count}`;
    return { pass: 'Pass', time: 'Time', resign: 'Resigned' }[ev.type] || ev.type;
  }

  function renderMoves(G) {
    const L = G.game.log, showGrades = G.game.over || G.kind === 'review';
    const cell = (k) => {
      const ev = L[k];
      if (!ev) return '';
      const g = showGrades ? E.grade(ev) : null;
      const cur = G.viewIndex === k + 1 ? ' cur' : '';
      const mark = g ? `<span class="g ${g.id}" title="${g.label}">${esc(g.mark)}</span>` : '';
      return `<button class="mv${showGrades ? ' click' : ''}${cur}" data-k="${k}"><span class="w">${esc(evLabel(ev))}${mark}</span><span class="p">${ev.type === 'play' ? ev.score : ''}</span></button>`;
    };
    let rows = '';
    for (let i = 0; i < L.length; i += 2) rows += `<tr><td class="n">${i / 2 + 1}.</td><td>${cell(i)}</td><td>${cell(i + 1)}</td></tr>`;
    const body = $('moves').tBodies[0];
    body.innerHTML = rows;
    const wrap = $('panel-body');
    const cur = body.querySelector('.cur');
    if (cur) cur.scrollIntoView({ block: 'nearest' }); else if (!showGrades) wrap.scrollTop = wrap.scrollHeight;
  }

  function accRow(G, i) {
    const a = E.accuracy(G.game.log, i);
    if (a == null) return '';
    return `<span>${esc(G.game.players[i].name)}</span><b>${a.toFixed(1)}%</b><div class="bar"><i style="width:${a}%"></i></div>`;
  }

  function renderResult(G) {
    const box = $('result');
    if (!(G.game.over && G.kind !== 'puzzle')) { box.hidden = true; return; }
    box.hidden = false;
    const r = G.game.result, names = G.game.players.map((p) => p.name);
    const reason = { out: 'All tiles played', stalled: 'Six scoreless turns', turns: 'Turn limit reached', time: 'Won on time', resign: 'Won by resignation' }[r.reason] || '';
    let head;
    if (G.humanIdx >= 0) {
      const out = G.kind === 'review' ? G.entry.outcome : E.outcomeFor(G.game, G.humanIdx);
      const delta = G.kind === 'review' ? G.entry.delta : G.delta;
      head = `<div class="head"><b>${out === 1 ? 'You won' : out === 0 ? 'You lost' : 'Draw'}</b>${delta != null ? `<span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${delta}</span>` : ''}</div>`;
    } else {
      head = `<div class="head"><b>${r.draw ? 'Draw' : `${esc(names[r.winners[0]])} won`}</b></div>`;
    }
    const scores = G.game.players.map((p) => p.score).join(' – ');
    const counts = G.humanIdx >= 0 ? E.gradeCounts(G.game.log, G.humanIdx) : null;
    const gc = counts ? `<div class="gcount">${E.GRADES.map((g) => (counts[g.id] ? `<span><span class="g ${g.id}">${esc(g.mark)}</span> ${counts[g.id]} ${g.label.toLowerCase()}</span>` : '')).join('')}</div>` : '';
    const acc = accRow(G, 0) + accRow(G, 1);
    box.innerHTML = `${head}<div class="sub" style="color:var(--muted);font-size:13px">${esc(reason)} · ${scores}</div>${acc ? `<div class="acc">${acc}</div>` : ''}${gc}`;
  }

  function renderPuzzleBox(G) {
    const box = $('puzzle-box');
    if (G.kind !== 'puzzle') { box.hidden = true; return; }
    box.hidden = false;
    const pz = G.puzzle;
    let html = `<div>Your puzzle rating</div><div class="big">${S.me.ratings.puzzle}${G.delta != null ? ` <span class="delta ${G.delta >= 0 ? 'up' : 'down'}">${G.delta >= 0 ? '+' : ''}${G.delta}</span>` : ''}</div>`;
    if (G.solved != null) html += `<div>Top plays: ${pz.top.map((t) => `<b>${esc(t.word)}</b> ${t.score}`).join(' · ')}</div>`;
    box.innerHTML = html;
  }

  function renderControls(G) {
    let html = '';
    if (G.kind === 'game' && !G.game.over) {
      const mine = isHumanTurn(G);
      const swapOK = mine && G.game.bag.length >= G.ctx.rules.exchangeMinBag;
      html = `<button class="btn primary wide" data-act="play" disabled>Play word</button>
        <button class="btn" data-act="recall" ${mine ? '' : 'disabled'}>Recall</button><button class="btn" data-act="shuffle">Shuffle</button><button class="btn" data-act="swap" ${swapOK ? '' : 'disabled'}>Swap</button>
        <button class="btn" data-act="pass" ${mine ? '' : 'disabled'}>Pass</button><button class="btn" data-act="hint" ${mine && S.monet.canUse('hint') ? '' : 'disabled'}>Hint</button><button class="btn danger" data-act="resign">Resign</button>`;
    } else if (G.kind === 'game' || G.kind === 'review') {
      html = `<button class="btn primary wide" data-act="rematch">${G.kind === 'review' ? 'Play this opponent again' : 'Rematch'}</button><button class="btn wide" data-act="lobby">New game</button>`;
    } else if (G.kind === 'watch') {
      html = `<button class="btn" data-act="pause">${G.paused ? 'Resume' : 'Pause'}</button>
        <label class="speed">Speed <select data-act="speed">${[1, 2, 4, 8].map((s) => `<option value="${s}" ${G.speed === s ? 'selected' : ''}>${s}×</option>`).join('')}</select></label>
        <button class="btn" data-act="nextmatch">Next match</button>`;
    } else if (G.kind === 'puzzle') {
      html = G.solved == null
        ? `<button class="btn primary wide" data-act="submit" disabled>Submit</button><button class="btn" data-act="recall">Recall</button><button class="btn" data-act="shuffle">Shuffle</button><button class="btn" data-act="giveup">Show answer</button>`
        : `<button class="btn primary wide" data-act="nextpuzzle">Next puzzle</button>${G.daily ? '' : '<button class="btn wide" data-act="daily">Daily puzzle</button>'}`;
    }
    $('controls').innerHTML = html;
    updatePreview(G);
  }

  function updatePreview(G) {
    const btn = $('controls').querySelector('[data-act=play],[data-act=submit]');
    if (!btn || !isHumanTurn(G) || !G.pending.length) return;
    const res = E.analyzeMove(G.game.board, G.pending, G.ctx);
    if (res.ok) {
      btn.disabled = false;
      $('status').innerHTML = `<span class="ok">${res.words.map((w) => esc(w.word)).join(', ')} · ${res.score} points${res.bonus ? ' with full-rack bonus' : ''}</span>`;
    } else $('status').innerHTML = `<span class="err">${esc(res.error)}</span>`;
  }

  // ---------- lobby, leaderboard, store, prefs ----------
  function renderSideMe() {
    const r = S.me.ratings;
    $('side-me').innerHTML = `<b>You</b>${['bullet', 'blitz', 'rapid', 'puzzle'].map((c) => `<div class="rr"><span>${S.tcs.categories[c]}</span><span>${r[c]}</span></div>`).join('')}`;
  }

  function renderLobby() {
    if (!S.tcs) return;
    $('tc-grid').innerHTML = S.tcs.controls.map((t) => `<button class="tc" data-tc="${esc(t.id)}"><b>${esc(t.label)}</b><span>${esc(t.name)}</span></button>`).join('');
    const v = S.modes[S.settings.variant] || S.modes.classic;
    $('variants').innerHTML = Object.values(S.modes).map((m) => `<button class="chip" role="radio" aria-checked="${m.id === v.id}" data-variant="${esc(m.id)}">${esc(m.name)}</button>`).join('') + `<p class="variant-note" style="flex-basis:100%">${esc(v.description)}</p>`;
    const tc = tcById(S.settings.tc);
    $('bot-list').innerHTML = [...S.roster].sort((a, b) => a.rating - b.rating).map((b) =>
      `<button class="bot" data-bot="${esc(b.id)}">${avatar(b)}<div><div class="nm">${esc(b.name)}</div><div class="sub">${tierHTML(b.rating)} · ${esc(tc.label)}</div></div><span class="rt">${Math.round(b.rating)}</span></button>`).join('');
    const r = S.me.ratings, g = S.me.games;
    $('ratings-card').innerHTML = `<h3>Your ratings</h3><div class="ratings">${CATS.map((c) => `<div class="rating"><span>${S.tcs.categories[c]}</span><b>${r[c]}${g[c] < 5 ? '?' : ''}</b><small>${g[c]} ${c === 'puzzle' ? 'solved' : 'games'}</small></div>`).join('')}</div>`;
    renderDailyTeaser();
    $('recent').innerHTML = S.history.map((h, i) => {
      const opp = h.players[1 - h.humanIdx], res = h.outcome === 1 ? 'w' : h.outcome === 0 ? 'l' : 'd';
      return `<li data-h="${i}"><span class="res ${res}">${res.toUpperCase()}</span><span>vs ${esc(opp.name)} <span style="color:var(--muted)">· ${esc(tcById(h.tcId).label)} ${esc(S.modes[h.variant]?.name || '')}</span></span><span class="sc">${h.scores[h.humanIdx]}–${h.scores[1 - h.humanIdx]}</span></li>`;
    }).join('');
  }

  function renderDailyTeaser() {
    const done = storage.get(`daily.${todaySeed()}`);
    const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    $('daily-teaser').innerHTML = `<div class="mini" aria-hidden="true">${'tw.tt.w.t..tw.t.ttw..t.w.'.split('').map((c) => `<i class="${c === '.' ? '' : c}"></i>`).join('')}</div><div><h3 style="margin:0;color:var(--ink)">Daily puzzle</h3><div style="color:var(--muted);font-size:14px">${esc(date)}${done ? ` · ${done.solved ? 'solved' : 'attempted'}` : ' · find the best play'}</div></div>`;
  }

  function renderLeaderboard() {
    const meCat = CATS.slice(0, 5).reduce((a, c) => (S.me.games[c] > S.me.games[a] ? c : a), 'blitz');
    const rows = [...S.roster.map((b) => ({ b, r: b.rating })), { me: true, r: S.me.ratings[meCat] }].sort((x, y) => y.r - x.r);
    const body = $('leaderboard').tBodies[0];
    Fx.flip(body, 'tr', (el) => el.dataset.id, () => {
      body.innerHTML = rows.map((x, i) => {
        if (x.me) return `<tr class="me" data-id="me"><td>${i + 1}</td><td><span class="who">${avatar(null, true)}You <span class="tier">${esc(S.tcs.categories[meCat])}</span></span></td><td>${tierHTML(x.r)}</td><td class="n">${x.r}</td><td class="n">–</td><td class="n">${S.me.games[meCat]}</td><td class="n">${S.me.wins}–${S.me.losses}–${S.me.draws}</td></tr>`;
        const b = x.b, d = Math.round(b.rating - b.strength);
        return `<tr data-id="${esc(b.id)}"><td>${i + 1}</td><td><span class="who">${avatar(b, true)}${esc(b.name)}</span></td><td>${tierHTML(b.rating)}</td><td class="n">${Math.round(b.rating)}${d ? `<span class="dl ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d}</span>` : ''}</td><td class="n">${b.strength}</td><td class="n">${b.games}</td><td class="n">${b.wins}–${b.losses}–${b.draws}</td></tr>`;
      }).join('');
    });
  }

  function renderStore() {
    const sw = ['cell', 'L2', 'L3', 'W2', 'W3'];
    const themes = Object.values(S.themes).map((t) => {
      const open = S.monet.themeUnlocked(t);
      return `<button class="opt" data-id="${esc(t.id)}" aria-pressed="false" ${open ? '' : 'disabled'}><div class="swatch" style="outline:3px solid ${esc(t.tokens.board)}">${sw.map((k) => `<i style="background:${esc(t.tokens[k])}"></i>`).join('')}</div><div><div class="tn">${esc(t.name)}</div><div class="tp">${open ? 'Free during early access' : 'Locked'}</div></div></button>`;
    }).join('');
    $('store-themes').innerHTML = themes;
    $('theme-list').innerHTML = themes;
    $('powerup-list').innerHTML = Object.values(S.monet.config.powerUps).map((p) =>
      `<li><span>${esc(p.label)}<small>${esc(p.description)}</small></span><span class="badge${p.enabled ? ' on' : ''}">${p.enabled ? 'Free' : 'Coming soon'}</span></li>`).join('');
  }

  function renderPrefs() {
    const prev = (s) => {
      const t = s.tokens, b = S.themes[s.boardTheme].tokens;
      return `<div class="skin-prev" style="background:${t.bg}"><div class="sp-side" style="background:${t.side}"><i style="background:${t.ink}"></i><i style="background:${t.accent};opacity:1"></i><i style="background:${t.ink}"></i><i style="background:${t.ink}"></i></div><div class="sp-main"><div class="sp-board" style="background:radial-gradient(circle at 50% 50%, ${b.start} 0 5px, transparent 6px),linear-gradient(90deg, ${b.cellLine} 1px, transparent 1px) 0 0/10px 10px,linear-gradient(${b.cellLine} 1px, transparent 1px) 0 0/10px 10px,${b.cell};box-shadow:0 0 0 3px ${b.board}"></div><div class="sp-panel" style="background:${t.surface}"><i style="background:${t.accent}"></i></div></div></div>`;
    };
    const opts = Object.values(S.skins).map((s) => `<button class="opt" data-id="${esc(s.id)}" aria-pressed="false">${prev(s)}<div><div class="tn">${esc(s.name)}</div><div class="tp">${esc(s.description)}</div></div></button>`).join('');
    $('skin-list').innerHTML = opts + `<button class="opt" data-id="auto" aria-pressed="false"><div class="skin-prev" style="grid-template-columns:1fr 1fr"><div style="background:${S.skins.midnight.tokens.bg}"></div><div style="background:${S.skins.daylight.tokens.bg}"></div></div><div><div class="tn">Automatic</div><div class="tp">Midnight or Daylight, following your device's light or dark setting.</div></div></button>`;
    applySkin(S.settings.skin);
  }

  // ---------- input: board and rack ----------
  async function pickWild() {
    const dlg = $('dlg-wild');
    if (!$('wild-letters').children.length) $('wild-letters').innerHTML = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `<button value="${c}">${c}</button>`).join('');
    dlg.returnValue = '';
    dlg.showModal();
    return new Promise((res) => dlg.addEventListener('close', () => res(/^[A-Z]$/.test(dlg.returnValue) ? dlg.returnValue : null), { once: true }));
  }

  async function placeAt(G, i, ri) {
    const ch = G.game.players[G.humanIdx].rack[ri];
    let letter = ch, blank = false;
    if (ch === '?') { letter = await pickWild(); blank = true; if (!letter) return; }
    const size = G.ctx.spec.size;
    G.pending.push({ row: Math.floor(i / size), col: i % size, letter, blank, ri });
    G.selected = null; G.hint = null; G.justPlaced = i;
    renderBoard(G, false); renderRack(G); updatePreview(G);
  }

  $('board').addEventListener('click', (e) => {
    const G = S.cur, el = e.target.closest('.cell');
    if (!el || !isHumanTurn(G)) return;
    const i = +el.dataset.i;
    if (G.game.board.cells[i]) return;
    const k = G.pending.findIndex((p) => p.row * G.ctx.spec.size + p.col === i);
    if (k >= 0) { G.pending.splice(k, 1); renderBoard(G, false); renderRack(G); renderControls(G); return; }
    if (G.selected != null) placeAt(G, i, G.selected);
    else { Fx.shake($('rack')); $('status').textContent = 'Pick a tile from your rack first.'; }
  });

  $('board').addEventListener('keydown', (e) => {
    const G = S.cur, el = e.target.closest('.cell');
    if (!el || !G) return;
    const i = +el.dataset.i, size = G.ctx.spec.size;
    const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: size, ArrowUp: -size };
    if (moves[e.key] != null) { e.preventDefault(); $('board').children[Math.min(size * size - 1, Math.max(0, i + moves[e.key]))]?.focus(); return; }
    if (!isHumanTurn(G)) return;
    if (e.key === 'Backspace' || e.key === 'Delete') {
      const k = G.pending.findIndex((p) => p.row * size + p.col === i);
      if (k >= 0) { G.pending.splice(k, 1); renderBoard(G, false); renderRack(G); renderControls(G); }
      return;
    }
    if (e.key === 'Enter') { $('controls').querySelector('[data-act=play]:not(:disabled),[data-act=submit]:not(:disabled)')?.click(); return; }
    if (!/^[a-z]$/i.test(e.key) || G.game.board.cells[i] || G.pending.some((p) => p.row * size + p.col === i)) return;
    const L = e.key.toUpperCase(), used = new Set(G.pending.map((p) => p.ri)), rack = G.game.players[G.humanIdx].rack;
    let ri = rack.findIndex((ch, j) => ch === L && !used.has(j)), blank = false;
    if (ri < 0) { ri = rack.findIndex((ch, j) => ch === '?' && !used.has(j)); blank = true; }
    if (ri < 0) { Fx.shake($('rack')); return; }
    G.pending.push({ row: Math.floor(i / size), col: i % size, letter: L, blank, ri });
    G.justPlaced = i;
    renderBoard(G, false); renderRack(G); updatePreview(G);
    $('board').children[Math.min(size * size - 1, i + 1)]?.focus();
  });

  $('rack').addEventListener('click', (e) => {
    const G = S.cur, el = e.target.closest('.rtile');
    if (!el || !G || G.humanIdx < 0) return;
    const ri = +el.dataset.ri;
    G.selected = G.selected === ri ? null : ri;
    renderRack(G);
  });

  function shuffleRack(G) {
    G.pending = []; G.selected = null;
    const r = G.game.players[G.humanIdx].rack, perm = r.map((_, i) => i);
    for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    const old = r.slice();
    [...$('rack').children].forEach((el, i) => { el.dataset.k = i; });
    Fx.flip($('rack'), '.rtile', (el) => el.dataset.k, () => {
      perm.forEach((from, j) => { r[j] = old[from]; });
      renderBoard(G, false); renderRack(G);
      [...$('rack').children].forEach((el, j) => { el.dataset.k = perm[j]; });
    });
    renderControls(G);
  }

  function humanAct(G, action) {
    const elapsed = G.game.clock ? (now() - G.turnStart) : 0;
    const res = E.applyAction(G.game, action, G.ctx, { elapsed, annotate: G.annotate });
    if (!res.ok) { $('status').innerHTML = `<span class="err">${esc(res.error)}</span>`; Fx.shake($('board')); return; }
    afterAction(G, res.event);
  }

  function submitPuzzle(G, giveUp = false) {
    const pz = G.puzzle;
    let score = 0;
    if (!giveUp) {
      const res = E.analyzeMove(G.game.board, G.pending, G.ctx);
      if (!res.ok) { $('status').innerHTML = `<span class="err">${esc(res.error)}</span>`; Fx.shake($('board')); return; }
      score = res.score;
    }
    G.solved = score >= pz.best.score;
    const before = S.me.ratings.puzzle;
    [S.me.ratings.puzzle] = E.updateElo(before, pz.rating, G.solved ? 1 : 0, S.me.games.puzzle < 10 ? 40 : 20);
    S.me.ratings.puzzle = Math.round(S.me.ratings.puzzle);
    if (G.solved) S.me.games.puzzle++;
    G.delta = S.me.ratings.puzzle - before;
    save.me(); renderSideMe();
    if (G.daily) storage.set(`daily.${todaySeed()}`, { solved: G.solved, score });
    if (G.solved) {
      G.status = `<span class="ok">Correct – ${score} is the top score.</span>`;
      G.fresh = new Map(G.pending.map((p, k) => [p.row * G.ctx.spec.size + p.col, k]));
      E.placeTiles(G.game.board, G.pending.map(({ row, col, letter, blank }) => ({ row, col, letter, blank })));
      G.pending = [];
      render(G, true);
      Fx.burst($('frame'), $('board'), 26);
    } else {
      G.pending = [];
      G.hint = pz.best;
      G.status = giveUp ? `The best play was <b>${esc(pz.best.word)}</b> for ${pz.best.score}, shown on the board.` : `<span class="err">${score} points – the best was ${esc(pz.best.word)} for ${pz.best.score}.</span> It is outlined on the board.`;
      render(G, false);
    }
  }

  $('controls').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    const G = S.cur;
    if (!b || !G || b.tagName === 'SELECT') return;
    const act = b.dataset.act;
    const strip = () => G.pending.map(({ row, col, letter, blank }) => ({ row, col, letter, blank }));
    if (act === 'play' && isHumanTurn(G)) humanAct(G, { type: 'play', placements: strip() });
    if (act === 'recall') { G.pending = []; G.selected = null; renderBoard(G, false); renderRack(G); renderControls(G); }
    if (act === 'shuffle') shuffleRack(G);
    if (act === 'pass' && isHumanTurn(G)) humanAct(G, { type: 'pass' });
    if (act === 'resign') confirmBox('Resign this game?', '<p>It counts as a loss for your rating.</p>', 'Resign').then((ok) => { if (ok && !G.game.over) { clearTimeout(G.timer); afterAction(G, E.resign(G.game, G.humanIdx).event); } });
    if (act === 'hint' && isHumanTurn(G) && S.monet.canUse('hint')) {
      G.pending = []; G.selected = null;
      const m = E.bestMove(G.game, G.ctx, G.game.players[G.humanIdx].rack);
      S.monet.consume('hint'); G.hint = m;
      G.status = m ? `Hint: <b>${esc(m.word)}</b> for ${m.score} – outlined on the board.` : 'No word fits this rack. Try a swap.';
      render(G, false);
    }
    if (act === 'swap' && isHumanTurn(G)) openSwap(G);
    if (act === 'rematch') {
      const opp = G.kind === 'review' ? S.roster.find((x) => x.name === G.entry.players[1 - G.humanIdx].name) : G.bots[1 - G.humanIdx];
      if (opp) startGame({ tcId: G.tc.id, variant: G.variant, bot: opp }); else location.hash = 'play';
    }
    if (act === 'lobby') { S.sessions.play = G.kind === 'game' ? null : S.sessions.play; location.hash = 'play'; route('play'); }
    if (act === 'pause') pause(G, !G.paused, false);
    if (act === 'nextmatch') startTV();
    if (act === 'submit' && isHumanTurn(G)) submitPuzzle(G);
    if (act === 'giveup' && isHumanTurn(G)) submitPuzzle(G, true);
    if (act === 'nextpuzzle') show(startPuzzle(false));
    if (act === 'daily') show(startPuzzle(true));
  });
  $('controls').addEventListener('change', (e) => {
    const G = S.cur;
    if (e.target.dataset.act === 'speed' && G?.kind === 'watch') {
      const elapsed = (now() - G.turnStart) * G.speed;
      G.speed = Number(e.target.value);
      G.turnStart = now() - elapsed / G.speed;
      scheduleBot(G);
    }
  });

  function openSwap(G) {
    G.pending = []; renderBoard(G, false); renderRack(G);
    const rack = G.game.players[G.humanIdx].rack, chosen = new Set();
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
      if (dlg.returnValue === 'ok' && chosen.size && isHumanTurn(G)) humanAct(G, { type: 'exchange', tiles: [...chosen].map((i) => rack[i]) });
    }, { once: true });
  }

  // review stepping
  function step(G, where) {
    if (!G || !(G.game.over || G.kind === 'review')) return;
    const n = G.game.log.length, cur = G.viewIndex ?? n;
    G.viewIndex = { first: 0, prev: Math.max(0, cur - 1), next: Math.min(n, cur + 1), last: n }[where] ?? cur;
    const ev = G.game.log[G.viewIndex - 1];
    if (ev) {
      const g = E.grade(ev);
      G.status = `${esc(G.game.players[ev.player].name)}: ${esc(evLabel(ev))}${ev.type === 'play' ? ` for ${ev.score}` : ''}${g ? ` – <b>${g.label}</b>` : ''}${ev.best && g?.id !== 'best' ? `. Best was ${esc(ev.best.word)} for ${ev.best.score}.` : '.'}`;
    } else G.status = 'Start of the game.';
    renderBoard(G, G.viewIndex > 0 && where !== 'first'); renderBars(G); renderMoves(G);
    $('status').innerHTML = G.status;
  }
  $('review-nav').addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (b) step(S.cur, b.dataset.step); });
  $('moves').addEventListener('click', (e) => {
    const b = e.target.closest('.mv.click'); const G = S.cur;
    if (!b || !G) return;
    G.viewIndex = +b.dataset.k;
    step(G, 'next');
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input,select,dialog,.board')) return;
    if (e.key === 'ArrowLeft') step(S.cur, 'prev');
    if (e.key === 'ArrowRight') step(S.cur, 'next');
  });

  // ---------- lobby and page events ----------
  async function seekAndPlay(tcId) {
    if (!S.dict) return;
    const tc = tcById(tcId);
    const mine = S.me.ratings[tc.category];
    const near = [...S.roster].sort((a, b) => Math.abs(a.rating - mine) - Math.abs(b.rating - mine)).slice(0, 3);
    const bot = near[Math.floor(Math.random() * near.length)];
    $('seek-title').textContent = `Finding a ${tc.name.toLowerCase()} opponent…`;
    $('seek-sub').textContent = `${tc.label} · ${S.modes[S.settings.variant].name} · around ${mine}`;
    $('dlg-seek').showModal();
    await sleep(Fx.motionOK() ? 1100 : 300);
    $('seek-title').textContent = `${bot.name} (${Math.round(bot.rating)})`;
    await sleep(Fx.motionOK() ? 600 : 100);
    $('dlg-seek').close();
    startGame({ tcId, bot });
  }
  $('tc-grid').addEventListener('click', (e) => { const b = e.target.closest('.tc'); if (b) seekAndPlay(b.dataset.tc); });
  $('variants').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (b) { S.settings.variant = b.dataset.variant; save.settings(); renderLobby(); } });
  $('bot-list').addEventListener('click', (e) => { const b = e.target.closest('.bot'); if (b && S.dict) startGame({ bot: botById(b.dataset.bot) }); });
  $('recent').addEventListener('click', (e) => { const li = e.target.closest('li[data-h]'); if (li) openReview(S.history[+li.dataset.h]); });

  $('skin-list').addEventListener('click', (e) => {
    const b = e.target.closest('.opt'); if (!b) return;
    S.settings.skin = b.dataset.id === 'auto' ? null : b.dataset.id;
    S.settings.theme = null; save.settings();
    applySkin(S.settings.skin);
  });
  for (const id of ['theme-list', 'store-themes']) $(id).addEventListener('click', (e) => { const b = e.target.closest('.opt'); if (b && !b.disabled) applyBoardTheme(b.dataset.id); });
  $('opt-anim').addEventListener('change', (e) => { S.settings.animations = e.target.checked; Fx.setAnimations(e.target.checked); save.settings(); });
  $('opt-coords').addEventListener('change', (e) => { S.settings.coords = e.target.checked; save.settings(); $('frame').classList.toggle('nocoords', !e.target.checked); });
  $('opt-annotate').addEventListener('change', (e) => { S.settings.annotate = e.target.checked; save.settings(); });
  $('btn-reset-me').addEventListener('click', async () => {
    if (!(await confirmBox('Reset your ratings and history?', '<p>All your ratings go back to 1200 and your recent games are cleared.</p>', 'Reset'))) return;
    S.me = { ratings: Object.fromEntries(CATS.map((c) => [c, 1200])), games: Object.fromEntries(CATS.map((c) => [c, 0])), wins: 0, losses: 0, draws: 0 };
    S.history = []; save.me(); save.history(); renderSideMe(); renderLobby(); renderLeaderboard();
  });
  $('btn-pro').addEventListener('click', async () => {
    const res = await S.monet.purchasePro();
    showMsg('Pro is on the way', res.ok ? '<p>Thank you – Pro is now active.</p>' : '<p>Everything is free during early access: no ads, every theme, unlimited hints and full game review. The upgrade will appear here when it launches.</p>');
  });

  $('btn-sim').addEventListener('click', async () => {
    if (S.sim.running) { S.sim.stop = true; return; }
    if (!S.dict) return;
    const n = Number($('sim-count').value), ctx = makeCtx($('sim-mode').value, E.randomSeed());
    S.sim = { running: true, stop: false };
    $('btn-sim').textContent = 'Stop';
    $('sim-progress').hidden = false;
    const t0 = now();
    let done = 0;
    await E.runLeague(S.roster, n, ctx, {
      seed: E.randomSeed(), shouldStop: () => S.sim.stop, yieldFn: () => sleep(0),
      onGame: ({ a, b, scores }) => {
        done++;
        $('sim-bar').style.width = `${(done / n) * 100}%`;
        $('sim-text').textContent = `${done}/${n} · ${a.name} ${scores[0]}–${scores[1]} ${b.name}`;
        if (done % 5 === 0 || done === n) renderLeaderboard();
      },
    });
    save.roster(); renderLeaderboard(); renderLobby();
    $('sim-text').textContent = `${done} games in ${((now() - t0) / 1000).toFixed(1)} s`;
    $('btn-sim').textContent = 'Simulate';
    S.sim.running = false;
  });
  $('btn-new-roster').addEventListener('click', () => {
    if (S.sim.running) return;
    S.roster = E.createRoster(ROSTER_SIZE, E.randomSeed());
    save.roster(); renderLeaderboard(); renderLobby();
  });
  $('btn-reset-ratings').addEventListener('click', () => {
    if (S.sim.running) return;
    for (const b of S.roster) Object.assign(b, { rating: b.strength, games: 0, wins: 0, losses: 0, draws: 0 });
    save.roster(); renderLeaderboard(); renderLobby();
  });

  function showMsg(title, html) {
    $('msg-title').textContent = title;
    $('msg-body').innerHTML = html;
    $('msg-btns').innerHTML = '<button class="btn primary" value="ok">OK</button>';
    $('dlg-msg').showModal();
  }
  function confirmBox(title, html, okLabel) {
    $('msg-title').textContent = title;
    $('msg-body').innerHTML = html;
    $('msg-btns').innerHTML = `<button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">${esc(okLabel)}</button>`;
    const dlg = $('dlg-msg');
    dlg.returnValue = '';
    dlg.showModal();
    return new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  }

  boot().catch((err) => { console.error(err); $('status').textContent = `Could not start: ${err.message}`; $('view-arena').hidden = false; });
}
