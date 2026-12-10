// UI layer: routing, rendering and input. All rules, scoring, clocks and bots live in /core.
import * as E from '../core/index.js';
import { storage, PROGRESS_KEYS } from './storage.js';
import { pickProvider, pickSupabase } from './online.js';
import { createMonetization } from './monetization.js';
import { createConsent } from './consent.js';
import * as Snd from './sound.js';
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
    sessions: { play: null, watch: null, puzzles: null, review: null, tutorial: null }, cur: null, route: 'play',
    sim: { running: false, stop: false },
    tut: null, tutDone: [],
    online: null, onlineCfg: null, chatCfg: null, filter: null, sent: [],
    econ: null, cat: null, wallet: null, look: { vars: {}, text: {} }, shopPeriod: null,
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
    wallet: () => storage.set('wallet', S.wallet),
  };
  const botById = (id) => S.roster.find((b) => b.id === id);
  const tcById = (id) => S.tcs.controls.find((t) => t.id === id) || S.tcs.controls[1];
  const initials = (n) => n.replace(/[^A-Za-z]/g, '').slice(0, 2).replace(/^./, (c) => c.toUpperCase());
  const avatar = (bot, sm = false) => bot
    ? `<span class="av${sm ? ' sm' : ''}" style="background:hsl(${bot.hue} 42% 42%)">${esc(initials(bot.name))}</span>`
    : `<span class="av me${sm ? ' sm' : ''}">Y</span>`;
  const myTitle = () => (S.look.text.title ? `<span class="title-tag">${esc(S.look.text.title)}</span>` : '');
  const myName = (label = 'You') => `<span class="me-name">${esc(label)}</span>${myTitle()}`;
  const coinsHTML = (n) => `<span class="coin">${S.econ?.currency.symbol || ''}</span>${typeof n === 'number' ? n.toLocaleString('en-GB') : esc(n)}`;
  const fmtLeft = (ms) => {
    if (ms == null) return 'Permanent';
    const m = Math.max(0, Math.ceil(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
  };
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
    const [econ, cosmetics, tut, onlineCfg, chatCfg] = await Promise.all([loadJSON(m.economy.config), loadJSON(m.economy.cosmetics), loadJSON(m.tutorial), loadJSON(m.online), loadJSON(m.chat)]);
    S.onlineCfg = onlineCfg; S.chatCfg = chatCfg;
    S.filter = E.compileFilter(chatCfg);
    S.online = LOADING;
    if (!storage.get('chatName')) storage.set('chatName', `Player${Math.floor(1000 + Math.random() * 9000)}`);
    S.tut = tut;
    S.tutDone = storage.get('tutorial', []);
    S.econ = econ;
    S.cat = E.indexCatalogue(cosmetics);
    for (const x of modes) S.modes[x.id] = x;
    for (const x of boards) S.boards[x.id] = x;
    for (const x of tilesets) S.tilesets[x.id] = x;
    for (const x of themes) S.themes[x.id] = x;
    for (const x of skins) S.skins[x.id] = x;
    S.tcs = tcs;
    S.consent = createConsent(storage);
    S.monet = createMonetization(monCfg, storage, S.consent);
    $('brand-name').textContent = m.brand.name;
    document.title = m.brand.name;

    S.settings = { skin: null, theme: null, tc: 'blitz-5-5', variant: m.defaultMode, animations: true, coords: true, annotate: true, sound: true, ...storage.get('settings', {}) };
    S.roster = storage.get('roster') || E.createRoster(ROSTER_SIZE, E.randomSeed());
    const oldMe = storage.get('me') || {};
    S.me = { ratings: {}, games: {}, wins: 0, losses: 0, draws: 0, ...oldMe };
    for (const c of CATS) { S.me.ratings[c] ??= Math.round(oldMe.rating || 1200); S.me.games[c] ??= 0; }
    delete S.me.rating;
    S.history = storage.get('history', []);
    S.wallet = E.normaliseWallet(storage.get('wallet'));
    E.purgeExpired(S.wallet, S.cat, Date.now());
    const gifts = ['welcome', 'dailyLogin'].map((r) => earn(r)).filter((x) => x.ok);
    save.roster(); save.me(); save.wallet();
    if (gifts.length) toast(gifts.map((g) => `${g.label}: +${g.amount} ${S.econ.currency.name}`).join(' · '));

    applySkin(S.settings.skin);
    Fx.setAnimations(S.settings.animations !== false);
    $('opt-anim').checked = S.settings.animations !== false;
    Snd.setSound(S.settings.sound !== false); $('opt-sound').checked = S.settings.sound !== false;
    $('opt-coords').checked = S.settings.coords !== false;
    $('opt-annotate').checked = S.settings.annotate !== false;
    S.monet.renderSlots();
    $('foot-year').textContent = new Date().getFullYear();
    $('foot-cookies').addEventListener('click', () => S.consent.open(true));
    $('foot-privacy').addEventListener('click', () => showMsg('Privacy', '<p>Your ratings, coins, history and settings are kept in this browser\'s local storage. Clear your site data and they\'re gone.</p><p>If you sign in and turn on cloud saves, a copy of that progress is stored against your account. Chat messages you send are visible to other players.</p><p>We don\'t set tracking cookies, run analytics or show ads. If that changes, the cookie notice will ask you first.</p>'));
    renderSideMe(); renderLobby(); renderLeaderboard(); renderStore(); renderPrefs(); renderLearn();
    $('sim-mode').innerHTML = Object.values(S.modes).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');

    // An email sign-in link comes back with the session in the address; take it before the router sees it.
    const sbp = pickSupabase(S.onlineCfg, S.filter, storage);
    if (sbp && await sbp.handleRedirect(location.hash)) history.replaceState(null, '', `${location.pathname}${location.search}#account`);
    initOnline(sbp);
    window.addEventListener('hashchange', () => route(location.hash.slice(1)));
    route(location.hash.slice(1) || 'play');

    const text = await loadText(m.dictionaries.enable.file, (n) => setLoading(`Loading the word list… ${Math.round(n / 1024)} KB`));
    setLoading('Building the dictionary…');
    await sleep(20);
    S.dict = E.Dictionary.fromText(text, { maxLength: 15 });
    for (const k in S.ctxCache) S.ctxCache[k].dict = S.dict;
    setLoading('');
    renderDailyTeaser();
    renderLearn();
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
  // Site skin, then board theme, then equipped cosmetics: later layers win. Properties a layer no longer sets are removed.
  const painted = new Set();
  function paint() {
    const skin = resolveSkin(S.settings.skin);
    const theme = S.themes[S.settings.theme || skin.boardTheme] || S.themes.harbour;
    S.look = S.wallet ? E.equippedLook(S.wallet, S.cat, Date.now()) : { vars: {}, text: {} };
    const vars = { ...skin.tokens, ...theme.tokens, ...S.look.vars };
    const root = document.documentElement.style;
    for (const k of painted) if (!(k in vars)) root.removeProperty(`--${k}`);
    painted.clear();
    for (const [k, v] of Object.entries(vars)) { root.setProperty(`--${k}`, v); painted.add(k); }
    root.setProperty('color-scheme', skin.dark ? 'dark' : 'light');
    document.querySelectorAll('#skin-list .opt').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.id === (S.settings.skin || 'auto'))));
    document.querySelectorAll('#theme-list .opt, #store-themes .opt').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.id === theme.id)));
  }
  function applySkin() { paint(); }
  function applyBoardTheme(id) {
    S.settings.theme = (S.themes[id] || S.themes.harbour).id; save.settings();
    paint();
  }
  new MutationObserver(() => { if (!S.settings?.skin && S.skins.midnight) applySkin(null); }).observe(document.documentElement, { attributeFilter: ['data-theme'] });

  // ---------- routing ----------
  function route(name) {
    const valid = ['play', 'puzzles', 'watch', 'leaderboard', 'store', 'prefs', 'review', 'learn', 'tutorial', 'account'];
    if (!valid.includes(name)) name = 'play';
    S.route = name;
    document.querySelectorAll('#nav a').forEach((a) => a.setAttribute('aria-current', a.dataset.route === ({ review: 'play', tutorial: 'learn' }[name] || name) ? 'page' : 'false'));
    for (const v of document.querySelectorAll('.view')) v.hidden = true;
    const tv = S.sessions.watch;
    if (tv && name !== 'watch' && !tv.paused) pause(tv, true);

    if (name === 'leaderboard') { renderLeaderboard(); $('view-leaderboard').hidden = false; return; }
    if (name === 'store') { renderStore(); $('view-store').hidden = false; return; }
    if (name === 'prefs') { $('view-prefs').hidden = false; return; }
    if (name === 'learn') { renderLearn(); $('view-learn').hidden = false; return; }
    if (name === 'account') { renderAccount(); $('view-account').hidden = false; return; }
    if (!S.dict) { // engine not ready: show the lobby with a loading note
      $('view-lobby').hidden = false; return;
    }
    if (name === 'play') {
      const g = S.sessions.play;
      if (g && !g.game.over) show(g); else { renderLobby(); $('view-lobby').hidden = false; S.cur = null; }
      return;
    }
    if (name === 'review') { if (S.sessions.review) show(S.sessions.review); else route('play'); return; }
    if (name === 'tutorial') { show(S.sessions.tutorial || startLesson(nextLessonIndex())); return; }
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
    G.status = humanIdx === 0 ? 'Your move.' : `${esc(bot.name)} to move.`;
    S.sessions.play = G;
    G.chat = [];
    if (Math.random() < 0.7) botSay(G, 'greet', 1200 + Math.random() * 1500);
    S.monet.resetPerGame();
    S.settings.tc = tc.id; S.settings.variant = variant; save.settings();
    if (location.hash !== '#play') location.hash = 'play'; else route('play');
    Snd.play('start');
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
    G.status = '';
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
    G.status = 'Find the highest-scoring play.';
    S.sessions.puzzles = G;
    if (S.route === 'puzzles') show(G);
    return G;
  }

  // ---------- tutorial ----------
  const nextLessonIndex = () => { const i = S.tut.lessons.findIndex((l) => !S.tutDone.includes(l.id)); return i < 0 ? 0 : i; };
  function startLesson(i) {
    const lesson = S.tut.lessons[i];
    const ctx = makeCtx(S.tut.mode);
    const game = { board: E.lessonBoard(lesson, ctx), players: [{ id: 'me', name: 'You', type: 'human', rack: [...lesson.rack], score: 0 }], current: 0, log: [], bag: new Array(80).fill('?'), over: false, clock: null };
    const G = newSession('tutorial', { game, ctx, lesson, index: i, humanIdx: 0, solved: null, variant: S.tut.mode, example: undefined });
    G.status = lesson.goal.type === 'read' ? '' : 'Your move.';
    S.sessions.tutorial = G;
    if (S.route === 'tutorial') show(G);
    return G;
  }
  const lessonExample = (G) => (G.example === undefined ? (G.example = E.lessonExample(G.lesson, G.game.board, G.ctx)) : G.example);
  const md = (t) => esc(E.lessonText(t, tutRules())).replace(/\*([^*]+)\*/g, '<b>$1</b>');
  const tutRules = () => S.modes[S.tut.mode];
  const GOAL_MISS = {
    useLetter: (g) => `That is a word, but it does not use the ${g.letter}.`,
    premium: () => 'That is a word, but none of your new tiles sits on an L3, W2 or W3 square.',
    words: (g) => `That forms only one word. Find a spot where your tiles make at least ${g.min}.`,
    useWild: () => 'That is a word, but it does not use the wild tile.',
    allTiles: (g, G) => `That uses ${G.pending.length} tiles. Use all ${G.ctx.rules.rackSize}.`,
    best: (g, G) => `Good word, but there is a higher score than that. Try again, or press Show me.`,
  };
  function checkLesson(G) {
    const placements = G.pending.map(({ row, col, letter, blank }) => ({ row, col, letter, blank }));
    const res = E.analyzeMove(G.game.board, placements, G.ctx);
    if (!res.ok) { $('status').innerHTML = `<span class="err">${esc(res.error)}</span>`; return; }
    const goal = G.lesson.goal;
    if (!E.meetsGoal(goal, placements, res, G.ctx, goal.type === 'best' ? lessonExample(G)?.best : null)) {
      $('status').innerHTML = `<span class="err">${esc(GOAL_MISS[goal.type]?.(goal, G) || 'Not quite. Try again.')}</span>`;
      return;
    }
    G.fresh = new Map(placements.map((p, k) => [p.row * G.ctx.spec.size + p.col, k]));
    E.placeTiles(G.game.board, placements);
    G.game.players[0].score += res.score;
    G.game.players[0].rack = G.game.players[0].rack.filter((_, i) => !G.pending.some((p) => p.ri === i));
    G.pending = []; G.hint = null;
    completeLesson(G, `${res.words.map((w) => w.word).join(', ')} for ${res.score}${res.bonus ? `, including the ${res.bonus}-point bonus` : ''}.`);
  }
  function completeLesson(G, what) {
    G.solved = true;
    if (!S.tutDone.includes(G.lesson.id)) { S.tutDone.push(G.lesson.id); storage.set('tutorial', S.tutDone); }
    let extra = '';
    if (S.tut.lessons.every((l) => S.tutDone.includes(l.id))) {
      const r = earn(S.tut.reward);
      if (r.ok) { G.coins = [r]; save.wallet(); renderSideMe(); extra = ` Tutorial complete: +${r.amount} ${S.econ.currency.name}.`; }
    }
    G.status = `<span class="ok">${what ? `${esc(what)} ` : ''}${esc(E.lessonText(G.lesson.success, tutRules()))}${esc(extra)}</span>`;
    render(G, true);
    renderLearn();
  }
  function renderLesson(G) {
    const box = $('lesson-box');
    $('moves-wrap').hidden = G.kind === 'tutorial';
    if (G.kind !== 'tutorial') { box.hidden = true; return; }
    box.hidden = false;
    const L = S.tut.lessons;
    box.innerHTML = `<ol class="lesson-steps">${L.map((l, i) => `<li class="${S.tutDone.includes(l.id) ? 'done' : ''}${i === G.index ? ' cur' : ''}" title="${esc(l.title)}"></li>`).join('')}</ol>
      <h2>${esc(G.lesson.title)}</h2>${G.lesson.text.map((t) => `<p>${md(t)}</p>`).join('')}${coinLine(G)}`;
  }

  function openReview(h) {
    const ctx = makeCtx(h.variant, h.boardSeed);
    const players = h.players.map((p, i) => ({ id: p.bot ? `h${i}` : 'me', name: p.name, type: p.bot ? 'bot' : 'human', rack: [], score: h.scores[i] }));
    const game = { board: null, players, log: h.log, over: true, result: { reason: h.reason, winners: h.winners || [] }, current: 0, bag: [], clock: null };
    game.board = E.boardAfter(game, h.log.length, ctx);
    const G = newSession('review', { game, ctx, tc: tcById(h.tcId), variant: h.variant, humanIdx: h.humanIdx, viewIndex: h.log.length, entry: h, recorded: true });
    G.bots = h.players.map((p) => (p.bot ? { name: p.name, hue: p.hue, rating: p.rating } : null));
    G.status = '';
    S.sessions.review = G;
    location.hash = 'review';
    route('review');
  }

  // ---------- turn flow ----------
  const isHumanTurn = (G) => G && !G.game.over && G.viewIndex == null && (G.kind === 'puzzle' || G.kind === 'tutorial' ? G.solved == null : G.kind === 'game' && G.game.current === G.humanIdx);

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
    if (G.kind === 'game' && ev.type === 'play') {
      if (ev.player === G.humanIdx && ev.score >= 30 && Math.random() < 0.35) botSay(G, 'goodPlay', 1500);
      else if (ev.player !== G.humanIdx && ev.score >= 50 && Math.random() < 0.3) botSay(G, 'botBig', 900);
    }
    if (G === S.cur) {
      if (ev.type === 'play') Snd.play(ev.player === G.humanIdx ? 'play' : 'opponent', ev.placements.length);
      else if (ev.type === 'pass' || ev.type === 'exchange') Snd.play('pass');
      render(G, true);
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
      G.coins = [earn(out === 1 ? 'win' : out === 0 ? 'loss' : 'draw', cat), out === 1 ? earn('firstWinOfDay') : null].filter((x) => x?.ok);
      S.history.unshift({
        id: Date.now(), ts: Date.now(), variant: G.variant, tcId: G.tc.id, boardSeed: G.boardSeed, humanIdx: G.humanIdx,
        players: g.players.map((p, i) => (i === G.humanIdx ? { name: 'You', rating: G.myRatingBefore, bot: false } : { name: bot.name, rating: Math.round(G.botRatingBefore), hue: bot.hue, bot: true })),
        scores: g.players.map((p) => p.score), outcome: out, delta: G.delta, reason: g.result.reason, winners: g.result.winners,
        log: g.log.map(({ best, ...ev }) => (best ? { ...ev, best: { word: best.word, score: best.score } } : ev)),
      });
      S.history.length = Math.min(S.history.length, HISTORY_MAX);
      save.me(); save.roster(); save.history(); save.wallet();
      renderSideMe();
      G.status = out === 1 ? 'You won.' : out === 0 ? `${esc(bot.name)} won.` : 'Draw.';
      if (Math.random() < 0.85) botSay(G, out === 1 ? 'lose' : out === 0 ? 'win' : 'gg', 1200);
      if (G === S.cur) { render(G, false); setTimeout(() => Snd.play(out === 1 ? 'win' : out === 0 ? 'lose' : 'draw'), 350); }
      await S.monet.onGameEnd();
    } else if (G.kind === 'watch') {
      E.recordResult(G.bots[0], G.bots[1], g);
      save.roster();
      const [p0, p1] = g.players;
      G.status = `${esc(p0.name)} ${p0.score} – ${p1.score} ${esc(p1.name)}. Next game starts shortly.`;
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

  let slowTick = 0;
  function tick() {
    if (++slowTick % 10 === 0) {
      if (slowTick % 50 === 0) checkExpiry();
      if (S.route === 'store' && S.wallet) {
        const shop = E.shopPeriod(S.econ, Date.now());
        if (shop.period !== S.shopPeriod) renderStore(); else $('shop-reset').textContent = `New items in ${fmtLeft(shop.endsAt - Date.now())}`;
      }
    }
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
    if (G.kind === 'game' && !G.paused && !G.game.over && G.game.current === G.humanIdx) {
      const r = remainingFor(G, G.humanIdx), sec = Math.ceil(r / 1000);
      if (r > 0 && r < 10000 && sec !== G.lastBeep) { G.lastBeep = sec; Snd.play('lowtime'); }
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
    renderHead(G); renderBars(G); renderBoard(G, animate); renderRack(G); renderMoves(G); renderResult(G); renderPuzzleBox(G); renderLesson(G); renderGameChat(G); renderControls(G);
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
      el.classList.toggle('last', !!cell && fresh.has(i));
      if (cell) el.innerHTML = tileHTML(G, cell.letter, cell.blank, animate && fresh.has(i) ? 'drop' : '', animate && fresh.has(i) ? fresh.get(i) * 40 : 0);
      else if (p) el.innerHTML = tileHTML(G, p.letter, p.blank, `pending${i === G.justPlaced ? ' pop' : ''}`);
      else el.textContent = spec.labels[i];
    }
  }

  function renderHead(G) {
    const v = S.modes[G.variant || 'classic'];
    let ttl, sub;
    if (G.kind === 'tutorial') { ttl = 'Tutorial'; sub = `Lesson ${G.index + 1} of ${S.tut.lessons.length} · ${G.lesson.title}`; }
    else if (G.kind === 'puzzle') { ttl = G.daily ? 'Daily puzzle' : 'Puzzle training'; sub = `Puzzle rating ${G.puzzle.rating} · ${G.puzzle.bag} tiles left in the bag`; }
    else if (G.kind === 'watch') { ttl = 'Letterfield TV'; sub = `${G.tc.name} ${G.tc.label} · ${v.name} · live bot game`; }
    else if (G.kind === 'review') { ttl = 'Game review'; sub = `${G.tc.name} ${G.tc.label} · ${v.name} · ${new Date(G.entry.ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`; }
    else { ttl = `${G.tc.name} ${G.tc.label}`; sub = `${v.name} · Rated${G.ctx.rules.shuffleBoard ? ' · board shuffled' : ''}`; }
    $('panel-head').innerHTML = `<div class="ttl">${esc(ttl)}</div><div class="sub">${esc(sub)}</div>`;
  }

  function barHTML(G, i) {
    if (G.kind === 'tutorial') {
      return i === 0
        ? `<div class="who"><span class="av" style="background:var(--surface2);color:var(--ink)">?</span><span class="nm">Coach<span class="rt">Lesson ${G.index + 1} of ${S.tut.lessons.length}</span></span></div>`
        : `<div class="who">${avatar(null)}<span class="nm">${myName()}</span></div><span class="pts">${G.game.players[0].score}</span>`;
    }
    if (G.kind === 'puzzle') {
      return i === 0
        ? `<div class="who"><span class="av" style="background:var(--surface2);color:var(--ink)">P</span><span class="nm">Puzzle ${G.puzzle.seed % 100000}<span class="rt">(${G.puzzle.rating})</span></span></div>`
        : `<div class="who">${avatar(null)}<span class="nm">${myName()}<span class="rt">(${S.me.ratings.puzzle})</span></span></div>`;
    }
    const p = G.game.players[i], bot = G.bots[i];
    const rating = bot ? Math.round(bot.rating) : (G.kind === 'review' ? G.entry.players[i].rating : S.me.ratings[G.tc?.category || 'untimed']);
    const turn = !G.game.over && G.game.current === i;
    const clock = G.game.clock ? `<span class="clock" data-i="${i}">${fmtClock(remainingFor(G, i))}</span>` : '';
    const nm = bot ? esc(p.name) : G.kind === 'review' ? `<span class="me-name">You</span>` : myName();
    return `<div class="who">${avatar(bot)}<span class="nm">${nm}<span class="rt">(${rating})</span></span></div><span class="pts" data-i="${i}">${G.shown[i]}</span>${clock}`;
  }

  function renderBars(G) {
    const solo = G.kind === 'puzzle' || G.kind === 'tutorial';
    const top = solo ? 0 : G.humanIdx >= 0 ? 1 - G.humanIdx : 1;
    const bottom = solo ? 1 : G.humanIdx >= 0 ? G.humanIdx : 0;
    for (const [id, i] of [['pbar-top', top], ['pbar-bottom', bottom]]) {
      $(id).innerHTML = barHTML(G, i);
      $(id).classList.toggle('turn', !solo && !G.game.over && G.game.current === i);
    }
    if (solo) return;
    G.game.players.forEach((p, i) => {
      const target = G.viewIndex != null && G.viewIndex < G.game.log.length ? scoreAt(G, i, G.viewIndex) : p.score;
      const el = document.querySelector(`.pts[data-i="${i}"]`);
      if (G.shown[i] !== target) { Fx.countUp(el, G.shown[i], target); G.shown[i] = target; }
    });
    tick();
  }
  const scoreAt = (G, i, n) => G.game.log.slice(0, n).reduce((a, e) => a + (e.player === i ? e.score || 0 : 0), 0);

  function renderRack(G) {
    const show = G.humanIdx >= 0 && G.kind !== 'review' && G.game.players[G.humanIdx].rack.length + G.pending.length > 0;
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
      const mark = g?.mark ? `<span class="g ${g.id}" title="${g.label}">${esc(g.mark)}</span>` : '';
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
    const c = E.gradeCounts(G.game.log, i);
    return `<tr><td>${esc(G.game.players[i].name)}</td><td>${a.toFixed(1)}%</td><td>${c.inaccuracy}</td><td>${c.mistake}</td><td>${c.blunder}</td></tr>`;
  }

  function renderResult(G) {
    const box = $('result');
    if (!(G.game.over && G.kind !== 'puzzle')) { box.hidden = true; return; }
    box.hidden = false;
    const r = G.game.result, names = G.game.players.map((p) => p.name);
    const reason = { out: 'All tiles played', stalled: 'Scoreless turns', turns: 'Turn limit', time: 'Time forfeit', resign: 'Resignation' }[r.reason] || '';
    let head;
    if (G.humanIdx >= 0) {
      const out = G.kind === 'review' ? G.entry.outcome : E.outcomeFor(G.game, G.humanIdx);
      const delta = G.kind === 'review' ? G.entry.delta : G.delta;
      head = `<div class="head"><b>${out === 1 ? 'You won' : out === 0 ? 'You lost' : 'Draw'}</b>${delta != null ? `<span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${delta}</span>` : ''}</div>`;
    } else {
      head = `<div class="head"><b>${r.draw ? 'Draw' : `${esc(names[r.winners[0]])} won`}</b></div>`;
    }
    const scores = G.game.players.map((p) => p.score).join(' – ');
    const acc = accRow(G, 0) + accRow(G, 1);
    const table = acc ? `<table class="acc"><tr><th>Player</th><th>Accuracy</th><th title="Inaccuracies">?!</th><th title="Mistakes">?</th><th title="Blunders">??</th></tr>${acc}</table>` : '';
    box.innerHTML = `${head}<div class="sub">${esc(reason)} · ${scores}</div>${coinLine(G)}${table}`;
  }

  function renderPuzzleBox(G) {
    const box = $('puzzle-box');
    if (G.kind !== 'puzzle') { box.hidden = true; return; }
    box.hidden = false;
    const pz = G.puzzle;
    let html = `<div style="color:var(--muted)">Puzzle rating</div><div class="big">${S.me.ratings.puzzle}${G.delta != null ? ` <span class="delta ${G.delta >= 0 ? 'up' : 'down'}">${G.delta >= 0 ? '+' : ''}${G.delta}</span>` : ''}</div>`;
    html += coinLine(G);
    if (G.solved != null) html += `<table class="acc"><tr><th>Top plays</th><th>Score</th></tr>${pz.top.map((t) => `<tr><td>${esc(t.word)}</td><td>${t.score}</td></tr>`).join('')}</table>`;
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
    } else if (G.kind === 'tutorial') {
      const last = G.index === S.tut.lessons.length - 1, type = G.lesson.goal.type;
      if (G.solved) html = `<button class="btn primary wide" data-act="nextlesson">${last ? 'Play a game' : 'Next lesson'}</button><button class="btn wide" data-act="lessons">All lessons</button>`;
      else if (type === 'read') html = `<button class="btn primary wide" data-act="readdone">Got it</button><button class="btn wide" data-act="lessons">All lessons</button>`;
      else if (type === 'swap') html = `<button class="btn primary wide" data-act="swap">Swap</button><button class="btn" data-act="shuffle">Shuffle</button><button class="btn" data-act="lessons">Lessons</button><button class="btn" data-act="restart">Restart</button>`;
      else html = `<button class="btn primary wide" data-act="check" disabled>Check</button><button class="btn" data-act="recall">Recall</button><button class="btn" data-act="shuffle">Shuffle</button><button class="btn" data-act="showme">Show me</button>`;
    } else if (G.kind === 'puzzle') {
      html = G.solved == null
        ? `<button class="btn primary wide" data-act="submit" disabled>Submit</button><button class="btn" data-act="recall">Recall</button><button class="btn" data-act="shuffle">Shuffle</button><button class="btn" data-act="giveup">Show answer</button>`
        : `<button class="btn primary wide" data-act="nextpuzzle">Next puzzle</button>${G.daily ? '' : '<button class="btn wide" data-act="daily">Daily puzzle</button>'}`;
    }
    $('controls').innerHTML = html;
    updatePreview(G);
  }

  function updatePreview(G) {
    const btn = $('controls').querySelector('[data-act=play],[data-act=submit],[data-act=check]');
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
    $('coin-chip').innerHTML = coinsHTML(S.wallet.coins);
    $('coin-chip').title = `${S.wallet.coins} ${S.econ.currency.name}`;
    const st = S.online?.status?.() || {};
    const acct = S.online && S.online.kind !== 'none' && S.online.kind !== 'loading' ? `<a class="side-acct" href="#account">${st.signedIn ? esc(st.email || st.name || 'Signed in') : 'Sign in'}</a>` : '';
    $('side-me').innerHTML = `<b>${myName()}</b>${acct}${['bullet', 'blitz', 'rapid', 'puzzle'].map((c) => `<div class="rr"><span>${S.tcs.categories[c]}</span><span>${r[c]}</span></div>`).join('')}`;
  }

  function renderLobby() {
    if (!S.tcs) return;
    $('tc-grid').innerHTML = S.tcs.controls.map((t) => `<button class="tc" data-tc="${esc(t.id)}"><b>${esc(t.label)}</b><span>${esc(t.name)}</span></button>`).join('');
    const v = S.modes[S.settings.variant] || S.modes.classic;
    $('variants').innerHTML = Object.values(S.modes).map((m) => `<button class="chip" role="radio" aria-checked="${m.id === v.id}" data-variant="${esc(m.id)}">${esc(m.name)}</button>`).join('') + `<p class="variant-note" style="flex-basis:100%">${esc(v.description)}</p>`;
    const tc = tcById(S.settings.tc);
    $('bot-list').tBodies[0].innerHTML = [...S.roster].sort((a, b) => a.rating - b.rating).map((b) =>
      `<tr data-bot="${esc(b.id)}" tabindex="0"><td><span class="who">${avatar(b, true)}${esc(b.name)}</span></td><td class="n">${Math.round(b.rating)}</td><td class="go">${esc(tc.label)} ${esc(tc.name)}</td></tr>`).join('');
    $('mini-lb').innerHTML = [...S.roster].sort((a, b) => b.rating - a.rating).slice(0, 5).map((b) => `<tr><td><span class="who">${avatar(b, true)}${esc(b.name)}</span></td><td class="n">${Math.round(b.rating)}</td></tr>`).join('');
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
    $('daily-teaser').innerHTML = `<h3>Daily puzzle</h3><div style="font-weight:600">${esc(date)}</div><div style="color:var(--muted)">${done ? (done.solved ? 'Solved' : 'Attempted') : 'Not attempted'}</div>`;
  }

  function renderLeaderboard() {
    const meCat = CATS.slice(0, 5).reduce((a, c) => (S.me.games[c] > S.me.games[a] ? c : a), 'blitz');
    const rows = [...S.roster.map((b) => ({ b, r: b.rating })), { me: true, r: S.me.ratings[meCat] }].sort((x, y) => y.r - x.r);
    const body = $('leaderboard').tBodies[0];
    Fx.flip(body, 'tr', (el) => el.dataset.id, () => {
      body.innerHTML = rows.map((x, i) => {
        if (x.me) return `<tr class="me" data-id="me"><td>${i + 1}</td><td><span class="who">${avatar(null, true)}${myName()} <span style="color:var(--muted);font-weight:400">${esc(S.tcs.categories[meCat])}</span></span></td><td class="n">${x.r}</td><td class="n">–</td><td class="n">${S.me.games[meCat]}</td><td class="n">${S.me.wins}–${S.me.losses}–${S.me.draws}</td></tr>`;
        const b = x.b, d = Math.round(b.rating - b.strength);
        return `<tr data-id="${esc(b.id)}"><td>${i + 1}</td><td><span class="who">${avatar(b, true)}${esc(b.name)}</span></td><td class="n">${Math.round(b.rating)}${d ? `<span class="dl ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d}</span>` : ''}</td><td class="n">${b.strength}</td><td class="n">${b.games}</td><td class="n">${b.wins}–${b.losses}–${b.draws}</td></tr>`;
      }).join('');
    });
  }

  // ---------- coins and cosmetics ----------
  function earn(reason, category) {
    const res = E.award(S.wallet, S.econ, reason, { now: Date.now(), day: todaySeed(), category, pro: S.monet.isPro() && !S.monet.config.everythingFree });
    return res.ok ? res : { ...res, reason };
  }
  function coinLine(G) {
    if (!G.coins?.length) return '';
    const total = G.coins.reduce((a, c) => a + c.amount, 0);
    return `<div class="coins-won">${coinsHTML(`+${total}`)} <span>${G.coins.map((c) => `${esc(c.label)} ${c.amount}`).join(' · ')}</span></div>`;
  }
  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }
  // Rentals that run out are removed and their slots reset; called on a timer.
  function checkExpiry() {
    if (!S.wallet) return;
    const gone = E.purgeExpired(S.wallet, S.cat, Date.now());
    if (!gone.length) return;
    save.wallet(); paint(); renderSideMe();
    if (S.route === 'store') renderStore();
    if (S.cur) renderBars(S.cur);
    const names = gone.map((id) => S.cat.byId.get(id)?.name || id);
    toast(`${names.join(', ')} expired. ${gone.length > 1 ? 'Those slots are' : 'That slot is'} back to the default look.`);
  }

  const RARITY = { common: 'Common', rare: 'Rare', epic: 'Epic' };
  const styleVars = (vars = {}) => Object.entries(vars).map(([k, v]) => `--${k}:${v}`).join(';');
  function previewHTML(item) {
    const slot = S.cat.slotById.get(item.slot);
    const st = esc(styleVars(item.vars));
    const tiles = (w) => [...w].map((c) => `<span class="pv-tile">${c}<sub>${S.tilesets['standard-en'].tiles[c]?.value ?? ''}</sub></span>`).join('');
    let body;
    if (slot.group === 'Tiles') body = `<div class="pv-rack">${tiles('WORD')}</div>`;
    else if (slot.group === 'Board') body = `<div class="pv-board"><i></i><i data-k="L2"></i><i data-k="L3"></i><i data-k="start"></i><i data-k="W2"></i><i data-k="W3"></i><i class="pv-last"><span class="pv-tile">A</span></i><i><span class="pv-tile pv-pend">T</span></i><i class="pv-ghost" data-g="E"></i><i></i></div>`;
    else if (slot.group === 'Table') body = `<div class="pv-table"><span class="clock on">4:32</span><span class="clock on low">0:08.4</span><div class="pv-rack sm">${tiles('ABC')}</div></div>`;
    else if (slot.group === 'Profile') body = `<div class="pv-prof"><span class="av me">Y</span><span class="me-name">You</span>${item.text ? `<span class="title-tag">${esc(item.text)}</span>` : S.look.text.title && item.slot !== 'title' ? myTitle() : ''}</div>`;
    else body = `<div class="pv-site"><span class="btn primary">Play</span><span class="chip" aria-checked="true">Blitz</span></div>`;
    return `<div class="pv" style="${st}">${body}</div>`;
  }

  function itemCard(item, now) {
    const w = S.wallet, price = E.priceOf(item, S.econ), slot = S.cat.slotById.get(item.slot);
    const own = E.isOwned(w, item.id, now), on = w.equipped[item.slot] === item.id;
    const hours = item.hours ?? S.econ.rental.hoursByRarity[item.rarity] ?? S.econ.rental.defaultHours;
    let btn;
    if (on) btn = `<button class="btn" data-unequip="${esc(item.slot)}">Equipped · ${fmtLeft(w.owned[item.id].expiresAt - now)}</button>`;
    else if (own) btn = `<button class="btn primary" data-equip="${esc(item.id)}">Equip · ${fmtLeft(w.owned[item.id].expiresAt - now)} left</button>`;
    else btn = `<button class="btn primary" data-buy="${esc(item.id)}" ${w.coins < price ? 'disabled' : ''}>${coinsHTML(price)}</button>`;
    return `<div class="item r-${esc(item.rarity)}">${previewHTML(item)}<div class="item-meta"><div class="tn">${esc(item.name)}</div><div class="tp">${esc(slot.name)} · ${RARITY[item.rarity] || ''} · ${hours == null ? 'permanent' : `${hours} h`}</div></div>${btn}</div>`;
  }

  function renderStore() {
    if (!S.wallet) return;
    const now = Date.now(), w = S.wallet, cur = S.econ.currency;
    const shop = E.shopFor(S.cat, S.econ, now);
    S.shopPeriod = shop.period;
    $('wallet-card').innerHTML = `<div><div class="wallet-bal">${coinsHTML(w.coins)}</div><div class="tp">${esc(cur.name[0].toUpperCase() + cur.name.slice(1))} · earned ${w.lifetime.earned.toLocaleString('en-GB')} · spent ${w.lifetime.spent.toLocaleString('en-GB')}</div></div><div class="tp">Today: ${w.today.day === todaySeed() ? w.today.earned : 0} of ${S.econ.dailyCap} from games and puzzles</div>`;
    $('shop-reset').textContent = `New items in ${fmtLeft(shop.endsAt - now)}`;
    $('shop-items').innerHTML = shop.items.map((id) => itemCard(S.cat.byId.get(id), now)).join('');
    $('shop-bundles').innerHTML = shop.bundles.map((id) => {
      const b = S.cat.bundleById.get(id);
      const worth = b.items.reduce((a, x) => a + E.priceOf(S.cat.byId.get(x), S.econ), 0);
      return `<div class="bundle"><div class="bundle-head"><div><div class="tn">${esc(b.name)}</div><div class="tp">${esc(b.description)}</div></div><div class="tp">${b.items.length} items · ${b.hours} h${b.always ? '' : ' · featured today'}</div></div>
        <div class="bundle-items">${b.items.map((x) => { const it = S.cat.byId.get(x); return `<div class="bi">${previewHTML(it)}<span>${esc(it.name)}<small>${esc(S.cat.slotById.get(it.slot).name)}</small></span></div>`; }).join('')}</div>
        <div class="bundle-foot"><span class="tp"><s>${coinsHTML(worth)}</s> separately</span><button class="btn primary" data-bundle="${esc(b.id)}" ${w.coins < b.price ? 'disabled' : ''}>${coinsHTML(b.price)}</button></div></div>`;
    }).join('');
    // The twenty customisation slots and what fills each one now.
    const owned = (slot) => S.cat.items.filter((it) => it.slot === slot && E.isOwned(w, it.id, now));
    $('look-count').textContent = `${Object.keys(w.equipped).length} of ${S.cat.slots.length} customised`;
    let group = '';
    $('look-table').innerHTML = `<thead><tr><th>Slot</th><th>Equipped</th><th class="n">Resets in</th></tr></thead><tbody>${S.cat.slots.map((sl) => {
      const id = w.equipped[sl.id], it = id && S.cat.byId.get(id), mine = owned(sl.id);
      const head = sl.group !== group ? `<tr class="grp"><td colspan="3">${esc((group = sl.group))}</td></tr>` : '';
      const sel = mine.length
        ? `<select data-slot="${esc(sl.id)}" aria-label="${esc(sl.name)}"><option value="">Default</option>${mine.map((m) => `<option value="${esc(m.id)}" ${m.id === id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`
        : '<span class="tp">Default</span>';
      return `${head}<tr><td>${esc(sl.name)}</td><td>${sel}</td><td class="n">${it ? fmtLeft(w.owned[id].expiresAt - now) : '–'}</td></tr>`;
    }).join('')}</tbody>`;
    $('earn-table').innerHTML = `<thead><tr><th>How</th><th class="n">${esc(cur.name[0].toUpperCase() + cur.name.slice(1))}</th><th>Limit</th></tr></thead><tbody>${Object.entries(S.econ.earn).map(([k, r]) => {
      const amt = typeof r.coins === 'number' ? r.coins : CATS.filter((c) => r.coins[c] != null).map((c) => `${S.tcs.categories[c]} ${r.coins[c]}`).join(' · ');
      return `<tr><td>${esc(r.label)}</td><td class="n">${esc(String(amt))}</td><td class="tp">${r.once ? 'Once' : r.oncePerDay ? 'Once a day' : 'Daily cap'}</td></tr>`;
    }).join('')}</tbody>`;
    const packsOn = S.econ.coinPacks.enabled;
    $('coin-packs').innerHTML = S.econ.coinPacks.items.map((p) => `<div class="pack"><div class="tn">${esc(p.name)}</div><div class="wallet-bal">${coinsHTML(p.coins)}</div><div class="tp">${p.bonus ? `+${p.bonus} bonus` : '&nbsp;'}</div><button class="btn${packsOn ? ' primary' : ''}" data-pack="${esc(p.id)}">${packsOn ? esc(p.priceLabel) : 'Coming soon'}</button></div>`).join('');
    $('ledger').innerHTML = w.ledger.slice(0, 12).map((e) => `<li><span>${esc(e.label || e.reason || e.id)}<small>${new Date(e.ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}${e.kind === 'expired' ? ' · reset to default' : ''}</small></span><span class="amt ${e.amount > 0 ? 'up' : e.amount < 0 ? 'down' : ''}">${e.amount ? `${e.amount > 0 ? '+' : ''}${e.amount}` : 'Expired'}</span></li>`).join('');

    const sw = ['cell', 'L2', 'L3', 'W2', 'W3'];
    const themes = Object.values(S.themes).map((t) => {
      const open = S.monet.themeUnlocked(t);
      return `<button class="opt" data-id="${esc(t.id)}" aria-pressed="false" ${open ? '' : 'disabled'}><div class="swatch" >${sw.map((k) => `<i style="background:${esc(t.tokens[k])}"></i>`).join('')}</div><div><div class="tn">${esc(t.name)}</div><div class="tp">${open ? 'Free' : 'Locked'}</div></div></button>`;
    }).join('');
    $('store-themes').innerHTML = themes;
    $('theme-list').innerHTML = themes;
    $('powerup-list').innerHTML = Object.values(S.monet.config.powerUps).map((p) =>
      `<li><span>${esc(p.label)}<small>${esc(p.description)}</small></span><span class="badge${p.enabled ? ' on' : ''}">${p.enabled ? 'Free' : 'Coming soon'}</span></li>`).join('');
    paint();
  }

  $('view-store').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const now = Date.now();
    let res = null;
    if (b.dataset.buy) {
      const it = S.cat.byId.get(b.dataset.buy);
      if (!(await confirmBox(`Buy ${it.name}?`, `<p>${coinsHTML(E.priceOf(it, S.econ))} for ${S.cat.slotById.get(it.slot).name.toLowerCase()}. It lasts ${it.hours ?? S.econ.rental.hoursByRarity[it.rarity]} hours, then resets to the default look.</p>`, 'Buy'))) return;
      res = E.buyItem(S.wallet, S.cat, S.econ, it.id, Date.now());
    } else if (b.dataset.bundle) {
      const bd = S.cat.bundleById.get(b.dataset.bundle);
      if (!(await confirmBox(`Buy ${bd.name}?`, `<p>${coinsHTML(bd.price)} for ${bd.items.length} items, each lasting ${bd.hours} hours. Everything in the bundle is listed; nothing is random.</p>`, 'Buy'))) return;
      res = E.buyBundle(S.wallet, S.cat, S.econ, bd.id, Date.now());
    } else if (b.dataset.equip) res = E.equip(S.wallet, S.cat, S.cat.byId.get(b.dataset.equip).slot, b.dataset.equip, now);
    else if (b.dataset.unequip) res = E.equip(S.wallet, S.cat, b.dataset.unequip, null, now);
    else if (b.dataset.pack) {
      const pack = S.econ.coinPacks.items.find((p) => p.id === b.dataset.pack);
      const pay = await S.monet.purchaseCoins(pack, S.econ.coinPacks.enabled);
      if (pay.ok) res = E.creditPack(S.wallet, S.econ, pack.id, { now, receipt: pay.receipt });
      else { showMsg('Coin packs', '<p>Coin packs are not on sale yet. Earn coins by playing games and solving puzzles.</p>'); return; }
    }
    if (!res) return;
    if (!res.ok) { showMsg('Store', `<p>${esc(res.error)}</p>`); return; }
    if (b.dataset.buy || b.dataset.bundle || b.dataset.pack) Snd.play('coin');
    save.wallet(); renderStore(); renderSideMe();
  });
  $('look-table').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-slot]');
    if (!sel) return;
    E.equip(S.wallet, S.cat, sel.dataset.slot, sel.value || null, Date.now());
    save.wallet(); renderStore(); renderSideMe();
  });

  function renderPrefs() {
    const prev = (s) => {
      const t = s.tokens, b = S.themes[s.boardTheme].tokens;
      return `<div class="skin-prev" style="background:${t.bg}"><div class="sp-side" style="background:${t.side}"><i style="background:${t.ink}"></i><i style="background:${t.accent};opacity:1"></i><i style="background:${t.ink}"></i><i style="background:${t.ink}"></i></div><div class="sp-main"><div class="sp-board" style="background:radial-gradient(circle at 50% 50%, ${b.start} 0 5px, transparent 6px),linear-gradient(90deg, ${b.cellLine} 1px, transparent 1px) 0 0/10px 10px,linear-gradient(${b.cellLine} 1px, transparent 1px) 0 0/10px 10px,${b.cell};box-shadow:0 0 0 3px ${b.board}"></div><div class="sp-panel" style="background:${t.surface}"><i style="background:${t.accent}"></i></div></div></div>`;
    };
    const opts = Object.values(S.skins).map((s) => `<button class="opt" data-id="${esc(s.id)}" aria-pressed="false">${prev(s)}<div><div class="tn">${esc(s.name)}</div><div class="tp">${esc(s.description)}</div></div></button>`).join('');
    $('skin-list').innerHTML = opts + `<button class="opt" data-id="auto" aria-pressed="false"><div class="skin-prev" style="grid-template-columns:1fr 1fr"><div style="background:${S.skins.midnight.tokens.bg}"></div><div style="background:${S.skins.daylight.tokens.bg}"></div></div><div><div class="tn">System</div><div class="tp">Follows your device setting.</div></div></button>`;
    applySkin(S.settings.skin);
  }

  // ---------- online: account, cloud save, chat ----------
  const LOADING = { kind: 'loading', status: () => ({ signedIn: false, canSync: false, canChat: false, canRead: false, note: '' }), loadSave: async () => null, writeSave: async () => false, subscribeChat: () => () => {}, postChat: async () => ({ ok: false }) };
  const chatName = () => storage.get('chatName') || 'Player';
  async function initOnline(sbp) {
    S.online = sbp || (await pickProvider(S.onlineCfg, S.filter, storage));
    S.online.onChange?.(() => { renderAccount(); renderSideMe(); startLobbyChat(); maybeSync(); });
    renderAccount(); renderSideMe(); startLobbyChat(); maybeSync();
  }

  // Cloud save: optional, and only while signed in. The newer copy wins: the account's when this device
  // has not saved since, otherwise this device's, which is then written back.
  let syncTimer = null, unsyncListen = null;
  async function pushSave() { if (await S.online.writeSave(storage.snapshot())) storage.set('cloudSyncedAt', Date.now()); }
  async function maybeSync() {
    const st = S.online.status();
    if (!storage.get('cloudSync') || !st.signedIn || !st.canSync) { unsyncListen?.(); unsyncListen = null; return; }
    if (unsyncListen) return;
    const remote = await S.online.loadSave().catch(() => null);
    if (remote?.data && (remote.updatedAt || 0) > storage.get('cloudSyncedAt', 0)) { storage.restore(remote.data); storage.set('cloudSyncedAt', Date.now()); reloadProgress(); toast('Progress loaded from your account.'); }
    else await pushSave();
    unsyncListen = storage.onChange((k) => { if (PROGRESS_KEYS.includes(k)) { clearTimeout(syncTimer); syncTimer = setTimeout(pushSave, 3000); } });
  }
  async function setCloudSync(on) {
    if (!on) { storage.set('cloudSync', false); unsyncListen?.(); unsyncListen = null; renderAccount(); return; }
    const remote = await S.online.loadSave().catch(() => null);
    if (remote?.data) {
      const when = remote.updatedAt ? new Date(remote.updatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'earlier';
      const load = await confirmBox('Progress found on your account', `<p>Your account has progress saved on ${esc(when)}. Load it here? That replaces the ratings, coins, items and history on this device.</p><p>Choose Cancel to keep this device's progress and save it to your account instead.</p>`, 'Load it');
      if (load) { storage.restore(remote.data); reloadProgress(); }
      else await pushSave();
    }
    storage.set('cloudSync', true);
    storage.set('cloudSyncedAt', Date.now());
    if (!remote?.data) await pushSave();
    unsyncListen?.(); unsyncListen = null;
    await maybeSync();
    renderAccount();
  }
  function reloadProgress() {
    const me = storage.get('me') || {};
    S.me = { ratings: {}, games: {}, wins: 0, losses: 0, draws: 0, ...me };
    for (const c of CATS) { S.me.ratings[c] ??= 1200; S.me.games[c] ??= 0; }
    S.wallet = E.normaliseWallet(storage.get('wallet'));
    S.history = storage.get('history', []);
    S.tutDone = storage.get('tutorial', []);
    S.roster = storage.get('roster') || S.roster;
    S.settings = { ...S.settings, ...storage.get('settings', {}) };
    paint(); renderSideMe(); renderLobby(); renderLeaderboard(); renderLearn(); renderStore();
  }

  function renderAccount() {
    const o = S.online || LOADING, st = o.status(), el = $('account-body');
    if (!el) return;
    let html = '';
    if (o.kind === 'loading') html = '<div class="card"><p class="tp">Checking for online services…</p></div>';
    else if (o.kind === 'none') html = '<div class="card"><p>Accounts are not set up on this copy of the game. Everything works without one: your progress is saved in this browser.</p></div>';
    else if (o.kind === 'artifact') {
      html = st.signedIn
        ? `<div class="card acct"><div><div class="tp">Signed in with your Claude account</div><div class="acct-id">${esc(st.name || 'You')}</div>${st.email ? `<div class="tp">${esc(st.email)}</div>` : ''}</div></div>`
        : '<div class="card"><p>Sign in to claude.ai to use your account here.</p></div>';
    } else if (o.kind === 'supabase') {
      html = st.signedIn
        ? `<div class="card acct"><div><div class="tp">Signed in</div><div class="acct-id">${esc(st.email)}</div></div><button class="btn" data-acct="signout">Sign out</button></div>`
        : `<form class="card acct-form" id="acct-form" novalidate>
            <label>Email<input type="email" id="acct-email" autocomplete="email" required></label>
            <button class="btn primary" data-acct="link">Email me a sign-in link</button>
            <details><summary>Use a password instead</summary>
              <label>Password<input type="password" id="acct-pw" minlength="8" autocomplete="current-password"></label>
              <div class="row-btns"><button class="btn" data-acct="pw">Sign in</button><button class="btn" data-acct="signup">Create account</button></div>
            </details>
            <p class="acct-msg" id="acct-msg" role="status"></p></form>`;
    }
    if (st.signedIn) {
      html += `<h2 class="sec">Cloud save</h2><div class="card toggles"><label class="toggle"><input type="checkbox" id="opt-sync" ${storage.get('cloudSync') && st.canSync ? 'checked' : ''} ${st.canSync ? '' : 'disabled'}><span>Save progress to my account<small>Ratings, coins, items, game history and tutorial progress follow you to any device where you sign in.${st.canSync ? '' : ' Not available at your access level here.'}</small></span></label></div>`;
    }
    html += `<h2 class="sec">Chat name</h2><form class="card name-form" id="name-form"><input id="chat-name" maxlength="24" value="${esc(chatName())}" aria-label="Chat name"><button class="btn">Save</button><p class="acct-msg" id="name-msg" role="status"></p></form>`;
    if (st.note) html += `<p class="tp">${esc(st.note)}</p>`;
    html += '<p class="tp">Signing in is optional. Your email address is never shown to other players: in chat you appear under your chat name. Chat blocks racial slurs; ordinary swearing is allowed.</p>';
    el.innerHTML = html;
  }
  $('account-body').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-acct]');
    if (!b) return;
    e.preventDefault();
    const o = S.online, msg = (t, bad = false) => { const m = $('acct-msg'); if (m) { m.textContent = t; m.classList.toggle('err', bad); } };
    const email = $('acct-email')?.value.trim(), pw = $('acct-pw')?.value || '';
    const act = b.dataset.acct;
    if (act !== 'signout' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '')) { msg('Enter a valid email address.', true); return; }
    if ((act === 'pw' || act === 'signup') && pw.length < 8) { msg('Passwords need at least 8 characters.', true); return; }
    b.disabled = true;
    try {
      if (act === 'link') { await o.signInLink(email); msg(`Check ${email} for a sign-in link. It brings you back here signed in.`); }
      if (act === 'pw') await o.signInPassword(email, pw);
      if (act === 'signup') { const r = await o.signUp(email, pw); if (r.confirm) msg(`Account created. Confirm it from the email sent to ${email}, then sign in.`); }
      if (act === 'signout') { storage.set('cloudSync', false); await o.signOut(); }
    } catch (err) { msg(err.message || 'Something went wrong.', true); }
    b.disabled = false;
  });
  $('account-body').addEventListener('change', (e) => { if (e.target.id === 'opt-sync') setCloudSync(e.target.checked); });
  $('account-body').addEventListener('submit', (e) => {
    if (e.target.id !== 'name-form') return;
    e.preventDefault();
    const name = $('chat-name').value.replace(/\s+/g, ' ').trim(), m = $('name-msg');
    const ok = name.length >= 2 && E.checkMessage(name, S.filter).ok;
    m.textContent = ok ? 'Saved.' : name.length < 2 ? 'Use at least 2 characters.' : 'That name is not allowed.';
    m.classList.toggle('err', !ok);
    if (ok) { storage.set('chatName', name); startLobbyChat(); }
  });

  // Every message is checked before it is sent (and again on the server where there is one).
  function vet(text) {
    const r = E.checkMessage(text, S.filter);
    if (!r.ok) return { ok: false, error: r.reason === 'slur' ? 'Not sent: that message contains a racial slur. Swearing is fine; slurs are not.' : r.reason === 'too-long' ? `Messages can be up to ${S.filter.maxLength} characters.` : '' };
    const { messages, perSeconds } = S.chatCfg.rateLimit;
    S.sent = S.sent.filter((t) => now() - t < perSeconds * 1000);
    if (S.sent.length >= messages) return { ok: false, error: 'Slow down a little: too many messages at once.' };
    S.sent.push(now());
    return { ok: true };
  }
  function renderChatLog(el, msgs) {
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    el.innerHTML = msgs.map((m) => `<div class="cm${m.mine ? ' mine' : ''}${m.bot ? ' bot' : ''}"><b>${esc(m.name)}</b> <span>${esc(m.text)}</span></div>`).join('');
    if (atBottom) el.scrollTop = el.scrollHeight;
  }
  const chatError = (id, text) => { const el = $(id); el.textContent = text; el.hidden = !text; };

  let lobbyUnsub = null;
  function startLobbyChat() {
    lobbyUnsub?.(); lobbyUnsub = null;
    const st = S.online.status(), card = $('lobby-chat');
    card.hidden = !S.onlineCfg.chat.lobbyEnabled || !st.canRead;
    if (card.hidden) return;
    $('lobby-form').hidden = !st.canChat;
    $('lobby-who').innerHTML = st.canChat ? `Posting as <a href="#account">${esc(chatName())}</a>` : esc(st.note);
    lobbyUnsub = S.online.subscribeChat((msgs) => {
      if (!msgs) { chatError('lobby-err', 'Chat cannot be reached right now.'); return; }
      chatError('lobby-err', '');
      renderChatLog($('lobby-log'), msgs);
    });
  }
  $('lobby-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('lobby-input'), text = input.value.trim();
    if (!text) return;
    const v = vet(text);
    if (!v.ok) { chatError('lobby-err', v.error); return; }
    chatError('lobby-err', '');
    input.value = '';
    const res = await S.online.postChat(chatName(), text, S.chatCfg.historyPerPerson);
    if (!res.ok) { chatError('lobby-err', res.error || 'Not sent.'); input.value = text; }
  });

  // In-game chat with the bot opponent. Bots answer with a few stock lines.
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  function botSay(G, kind, delay = 1000) {
    const lines = S.chatCfg.botLines[kind];
    if (!lines || !S.onlineCfg.chat.gameChatEnabled) return;
    setTimeout(() => {
      if (S.sessions.play !== G) return;
      const bot = G.bots[1 - G.humanIdx];
      G.chat.push({ name: bot.name, text: pick(lines), bot: true });
      if (G === S.cur) { renderGameChat(G); Snd.play('chat'); }
    }, delay);
  }
  function renderGameChat(G) {
    const box = $('game-chat');
    box.hidden = !(G.kind === 'game' && S.onlineCfg?.chat.gameChatEnabled);
    if (box.hidden) return;
    renderChatLog($('game-log'), G.chat || []);
  }
  $('game-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const G = S.cur, input = $('game-input'), text = input.value.trim();
    if (!G || G.kind !== 'game' || !text) return;
    const v = vet(text);
    if (!v.ok) { chatError('game-err', v.error); return; }
    chatError('game-err', '');
    input.value = '';
    G.chat.push({ name: 'You', text, mine: true });
    renderGameChat(G);
    const t = text.toLowerCase();
    const kind = /\bgg\b|good game/.test(t) ? 'gg' : /\bgl\b|good luck|\bglhf\b/.test(t) ? 'luck' : /thank|cheers|\bty\b|\bta\b/.test(t) ? 'thanks' : Math.random() < 0.5 ? 'reply' : null;
    if (kind) botSay(G, kind, 1000 + Math.random() * 2000);
  });

  // ---------- learn: tutorial list and rule book ----------
  function renderLearn() {
    if (!S.tut || !S.tcs) return;
    const L = S.tut.lessons, done = L.filter((l) => S.tutDone.includes(l.id)).length;
    $('tut-progress').textContent = `${done} of ${L.length} done`;
    $('lesson-list').innerHTML = L.map((l, i) => `<button class="lesson${S.tutDone.includes(l.id) ? ' done' : ''}" data-lesson="${i}"><span class="ln">${S.tutDone.includes(l.id) ? '✓' : i + 1}</span><span><b>${esc(l.title)}</b><small>${esc(E.lessonText(l.text[0], tutRules()).replace(/\*/g, ''))}</small></span></button>`).join('');
    const reward = S.econ?.earn[S.tut.reward];
    $('tut-reward').textContent = reward && !S.wallet?.claims[S.tut.reward] ? `Finish every lesson to earn ${reward.coins} ${S.econ.currency.name}.` : '';
    renderRulebook();
  }

  function renderRulebook() {
    const std = S.modes.classic, layout = S.boards[std.board], spec = E.compileBoard(layout), ts = S.tilesets[std.tileset];
    const tileset = E.compileTileset(ts), total = tileset.bag.length, wilds = ts.tiles[ts.wild]?.count || 0;
    const tc = S.tcs.controls, cats = S.tcs.categories;
    const pocket = S.modes.sprint, wildfire = S.modes.wildfire;
    const kindName = { L2: 'Double letter (L2)', L3: 'Triple letter (L3)', W2: 'Double word (W2)', W3: 'Triple word (W3)', start: `Centre star – the first word must cover it; it doubles the word` };
    const counts = {};
    spec.kinds.forEach((k) => { if (k) counts[k] = (counts[k] || 0) + 1; });
    const mini = `<div class="rb-board" style="--n:${spec.size}">${spec.kinds.map((k) => `<i${k ? ` data-k="${k}"` : ''}></i>`).join('')}</div>`;
    const legend = `<ul class="rb-legend">${['L2', 'L3', 'W2', 'W3', 'start'].filter((k) => counts[k]).map((k) => `<li><i data-k="${k}"></i>${esc(kindName[k])} <span class="tp">× ${counts[k]}</span></li>`).join('')}</ul>`;
    const tiles = Object.entries(ts.tiles).filter(([c]) => c !== ts.wild).map(([c, t]) => `<div class="rb-tile"><span class="pv-tile">${c}<sub>${t.value}</sub></span><small>× ${t.count}</small></div>`).join('') + `<div class="rb-tile"><span class="pv-tile"></span><small>× ${wilds} wild</small></div>`;

    // A worked example, scored by the same numbers the engine uses: QUIET across the centre row.
    const row = Math.floor(spec.start / spec.size), word = 'QUIET', col0 = (spec.start % spec.size) - 2;
    let sum = 0, mult = 1;
    const parts = [...word].map((ch, k) => {
      const i = row * spec.size + col0 + k, v = tileset.valueOf(ch), lm = spec.letterMult[i];
      sum += v * lm; mult *= spec.wordMult[i];
      return lm > 1 ? `${ch} ${v} × ${lm} = ${v * lm}` : spec.wordMult[i] > 1 ? `${ch} ${v} (on the star)` : `${ch} ${v}`;
    });
    const example = `<p class="rb-example">Example first move: <b>${word}</b> across the centre row from ${String.fromCharCode(65 + col0)}${row + 1}.<br>Letters: ${parts.join(', ')}. Total ${sum}.${mult > 1 ? `<br>The star doubles the word: ${sum} × ${mult} = <b>${sum * mult} points</b>.` : ''}</p>`;

    const grades = E.GRADES.map((g, i) => {
      const hi = i === 0 ? null : E.GRADES[i - 1].min;
      const range = i === 0 ? 'the best score available' : g.min === -Infinity ? `below ${Math.round(hi * 100)}% of the best` : `${Math.round(g.min * 100)}% to ${Math.round(hi * 100)}% of the best`;
      return `<tr><td>${esc(g.label)}${g.mark ? ` <b>${esc(g.mark)}</b>` : ''}</td><td>${esc(range)}</td></tr>`;
    }).join('');
    const fmtTC = (t) => (t.initial ? `${t.initial / 60} minute${t.initial === 60 ? '' : 's'} each${t.increment ? `, plus ${t.increment} second${t.increment > 1 ? 's' : ''} per move` : ', no increment'}` : 'No clock');
    const wc = S.dict?.wordCount;

    const sections = [
      ['aim', 'The aim', `<p>Two players take turns building words on a shared board, crossword-style. Every play scores points, and the player with the higher total when the game ends wins. Rated games are always one against one.</p>`],
      ['equipment', 'Board and tiles', `<div class="rb-two">${mini}<div><p>The Standard board, ${esc(layout.name)}, is ${spec.size} × ${spec.size} squares.</p>${legend}</div></div>
        <p>The bag holds ${total} tiles. Each shows a letter and its value. The ${wilds} wild tiles are blank: a wild can stand for any letter, chosen when it is played, and always scores 0. Once played, it keeps that letter for the rest of the game.</p><div class="rb-tiles">${tiles}</div>`],
      ['setup', 'Starting the game', `<p>Each player draws ${std.rackSize} tiles at random and keeps them on a rack the opponent cannot see. Who moves first is decided at random.</p>`],
      ['turn', 'On your turn', `<p>You must do one of these:</p><ul>
        <li><b>Play</b> – place tiles to form words and score them. Then draw from the bag until you hold ${std.rackSize} tiles again, or the bag is empty.</li>
        <li><b>Swap</b> – return any number of tiles to the bag and draw the same number. This scores nothing and ends your turn. It is only allowed while the bag holds at least ${std.exchangeMinBag} tiles.</li>
        <li><b>Pass</b> – score nothing and end your turn.</li></ul><p>You may also resign at any time, on either player's turn. Resigning loses the game.</p>`],
      ['placing', 'Placing tiles', `<ul>
        <li>All tiles placed in one turn go in a single row or a single column.</li>
        <li>Together with any tiles already in that line, they must form one unbroken line with no gaps.</li>
        <li>The first word of the game must cover the centre star.</li>
        <li>After that, every play must join the tiles already on the board: at least one word you form must include a tile that was there before.</li>
        <li>Every word of ${std.minWordLength} or more letters that your tiles create, across and down, must be in the word list. If any one is not, the play is not allowed and you can try again; there is no penalty.</li></ul>`],
      ['scoring', 'Scoring', `<ul>
        <li>A word scores the sum of its letter values. Wild tiles count 0.</li>
        <li>A tile placed this turn on <b>L2</b> or <b>L3</b> counts double or triple its value.</li>
        <li>If a tile placed this turn sits on <b>W2</b>, <b>W3</b> or the centre star, the whole word counts double or triple. Two word squares in one word multiply: two W2s make ×4.</li>
        <li>Bonus squares only count on the turn a tile is first placed on them.</li>
        <li>Every word formed in a turn is scored in full, including the bonus squares under the new tiles in each one.</li>
        <li>Use all ${std.rackSize} tiles in one turn and you add a full-rack bonus of <b>${std.fullRackBonus}</b> points (${pocket.fullRackBonus} in ${esc(pocket.name)} and ${wildfire.fullRackBonus} in ${esc(wildfire.name)}).</li></ul>${example}`],
      ['end', 'End of the game', `<p>The game ends when:</p><ul>
        <li>the bag is empty and a player has played all their tiles (they <b>go out</b>);</li>
        <li>there have been ${std.maxScorelessTurns} scoreless turns in a row – passes and swaps (${pocket.maxScorelessTurns} in ${esc(pocket.name)});</li>
        <li>in ${esc(pocket.name)}, ${pocket.turnLimit} turns have been played in all;</li>
        <li>a player runs out of time, or resigns. They lose, whatever the score.</li></ul>
        <p>When a player goes out, each opponent loses the value of the tiles left on their rack and the player who went out gains that amount. If the game ends any other way, every player loses the value of their own remaining tiles. The higher score then wins; equal scores are a draw.</p>`],
      ['variants', 'Variants', `<div class="scroll"><table class="lb"><thead><tr><th>Variant</th><th>Board</th><th class="n">Rack bonus</th><th>What changes</th></tr></thead><tbody>${Object.values(S.modes).map((m) => `<tr><td><b>${esc(m.name)}</b></td><td>${esc(S.boards[m.board].name)} ${S.boards[m.board].size}×${S.boards[m.board].size}</td><td class="n">${m.fullRackBonus}</td><td class="wrap">${esc(m.description)}</td></tr>`).join('')}</tbody></table></div>`],
      ['clocks', 'Time controls', `<p>Timed games use chess-style clocks. Each player has a bank of time that runs only during their own turn. The increment is added to your clock after each move you make. If your clock reaches zero, you lose on time.</p>
        <div class="scroll"><table class="lb"><thead><tr><th>Control</th><th>Category</th><th>Time</th></tr></thead><tbody>${tc.map((t) => `<tr><td><b>${esc(t.label)}</b></td><td>${esc(cats[t.category])}</td><td class="wrap">${esc(fmtTC(t))}</td></tr>`).join('')}</tbody></table></div>`],
      ['ratings', 'Ratings', `<p>Ratings use the Elo system. You have a separate rating for each category – ${['bullet', 'blitz', 'rapid', 'classical', 'untimed', 'puzzle'].map((c) => esc(cats[c])).join(', ')} – and each starts at 1200.</p>
        <ul><li>After a game, your rating moves by up to 40 points for your first 10 games in that category, then by up to 24.</li>
        <li>How much you gain or lose depends on the gap between the ratings: beating a stronger opponent earns more than beating a weaker one.</li>
        <li>A question mark after a rating means fewer than 5 games have been played at it.</li>
        <li>Puzzles are rated too: each puzzle has a rating, and solving it counts as a win against it.</li>
        <li>Each bot plays at a hidden strength. Its rating is what it has earned from results, so the two can differ.</li></ul>`],
      ['review', 'Review and accuracy', `<p>With computer analysis on, every move is compared with the highest-scoring play available at that moment.</p>
        <div class="scroll"><table class="lb"><thead><tr><th>Grade</th><th>Your score was</th></tr></thead><tbody>${grades}</tbody></table></div>
        <p>A swap or pass counts as good when the best play was worth under 8 points, and as a blunder otherwise. Accuracy is the average, across your moves, of your score as a share of the best score, capped at 100%.</p>`],
      ['words', 'The word list', `<p>Words are checked against ENABLE, a public-domain English word list${wc ? ` of ${wc.toLocaleString('en-GB')} words` : ''} from 2 to 15 letters. Every entry is plain lower-case letters, so names, hyphenated words and words with apostrophes are never allowed.</p>`],
      ['coins', 'Coins and the store', `<p>Coins are earned by playing games and puzzles and by finishing this tutorial; see the Store for amounts. They buy cosmetic items only. Nothing in the store changes how the game is played or scored.</p>`],
    ];
    $('rb-toc').innerHTML = sections.map(([id, title], i) => `<button data-sec="${id}">${i + 1}. ${esc(title)}</button>`).join('');
    $('rulebook').innerHTML = sections.map(([id, title, html], i) => `<section id="rb-${id}"><h2>${i + 1}. ${esc(title)}</h2>${html}</section>`).join('');
  }
  $('lesson-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lesson]');
    if (!b) return;
    startLesson(+b.dataset.lesson);
    location.hash = 'tutorial';
  });
  $('rb-toc').addEventListener('click', (e) => { const b = e.target.closest('[data-sec]'); if (b) $(`rb-${b.dataset.sec}`).scrollIntoView({ behavior: 'smooth', block: 'start' }); });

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
    Snd.play('place');
    renderBoard(G, false); renderRack(G); updatePreview(G);
  }

  $('board').addEventListener('click', (e) => {
    const G = S.cur, el = e.target.closest('.cell');
    if (!el || !isHumanTurn(G)) return;
    const i = +el.dataset.i;
    if (G.game.board.cells[i]) return;
    const k = G.pending.findIndex((p) => p.row * G.ctx.spec.size + p.col === i);
    if (k >= 0) { G.pending.splice(k, 1); Snd.play('pick'); renderBoard(G, false); renderRack(G); renderControls(G); return; }
    if (G.selected != null) placeAt(G, i, G.selected);
    else $('status').textContent = 'Select a tile first.';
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
    if (e.key === 'Enter') { $('controls').querySelector('[data-act=play]:not(:disabled),[data-act=submit]:not(:disabled),[data-act=check]:not(:disabled)')?.click(); return; }
    if (!/^[a-z]$/i.test(e.key) || G.game.board.cells[i] || G.pending.some((p) => p.row * size + p.col === i)) return;
    const L = e.key.toUpperCase(), used = new Set(G.pending.map((p) => p.ri)), rack = G.game.players[G.humanIdx].rack;
    let ri = rack.findIndex((ch, j) => ch === L && !used.has(j)), blank = false;
    if (ri < 0) { ri = rack.findIndex((ch, j) => ch === '?' && !used.has(j)); blank = true; }
    if (ri < 0) return;
    G.pending.push({ row: Math.floor(i / size), col: i % size, letter: L, blank, ri });
    G.justPlaced = i; Snd.play('place');
    renderBoard(G, false); renderRack(G); updatePreview(G);
    $('board').children[Math.min(size * size - 1, i + 1)]?.focus();
  });

  $('rack').addEventListener('click', (e) => {
    const G = S.cur, el = e.target.closest('.rtile');
    if (!el || !G || G.humanIdx < 0) return;
    const ri = +el.dataset.ri;
    G.selected = G.selected === ri ? null : ri;
    if (G.selected != null) Snd.play('pick');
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
    if (!res.ok) { Snd.play('illegal'); $('status').innerHTML = `<span class="err">${esc(res.error)}</span>`; return; }
    afterAction(G, res.event);
  }

  function submitPuzzle(G, giveUp = false) {
    const pz = G.puzzle;
    let score = 0;
    if (!giveUp) {
      const res = E.analyzeMove(G.game.board, G.pending, G.ctx);
      if (!res.ok) { Snd.play('illegal'); $('status').innerHTML = `<span class="err">${esc(res.error)}</span>`; return; }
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
    G.coins = G.solved ? [earn('puzzleSolved'), G.daily ? earn('dailyPuzzle') : null].filter((x) => x?.ok) : [];
    save.wallet(); renderSideMe();
    Snd.play(G.solved ? 'win' : 'lose');
    if (G.solved) {
      G.status = `<span class="ok">Correct. ${score} is the top score.</span>`;
      G.fresh = new Map(G.pending.map((p, k) => [p.row * G.ctx.spec.size + p.col, k]));
      E.placeTiles(G.game.board, G.pending.map(({ row, col, letter, blank }) => ({ row, col, letter, blank })));
      G.pending = [];
      render(G, true);
    } else {
      G.pending = [];
      G.hint = pz.best;
      G.status = giveUp ? `Solution: <b>${esc(pz.best.word)}</b> for ${pz.best.score}.` : `<span class="err">${score} points. Best: ${esc(pz.best.word)} for ${pz.best.score}.</span>`;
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
    if (act === 'recall') { if (G.pending.length) Snd.play('recall'); G.pending = []; G.selected = null; renderBoard(G, false); renderRack(G); renderControls(G); }
    if (act === 'shuffle') { Snd.play('shuffle'); shuffleRack(G); }
    if (act === 'pass' && isHumanTurn(G)) humanAct(G, { type: 'pass' });
    if (act === 'resign') confirmBox('Resign?', '<p>This counts as a loss.</p>', 'Resign').then((ok) => { if (ok && !G.game.over) { clearTimeout(G.timer); afterAction(G, E.resign(G.game, G.humanIdx).event); } });
    if (act === 'hint' && isHumanTurn(G) && S.monet.canUse('hint')) {
      G.pending = []; G.selected = null;
      const m = E.bestMove(G.game, G.ctx, G.game.players[G.humanIdx].rack);
      S.monet.consume('hint'); G.hint = m;
      G.status = m ? `Hint: <b>${esc(m.word)}</b> for ${m.score}.` : 'No playable word. Consider a swap.';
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
    if (act === 'check' && isHumanTurn(G)) checkLesson(G);
    if (act === 'readdone' && isHumanTurn(G)) completeLesson(G, '');
    if (act === 'restart') show(startLesson(G.index));
    if (act === 'lessons') location.hash = 'learn';
    if (act === 'nextlesson') {
      if (G.index === S.tut.lessons.length - 1) { S.sessions.tutorial = null; location.hash = 'play'; }
      else show(startLesson(G.index + 1));
    }
    if (act === 'showme' && isHumanTurn(G)) {
      G.pending = []; G.selected = null;
      const m = lessonExample(G);
      G.hint = m;
      G.status = m ? `Try <b>${esc(m.word)}</b> – the faded tiles show where it goes. Place it yourself, then press Check.` : 'No example for this lesson.';
      render(G, false);
    }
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
      if (dlg.returnValue === 'ok' && chosen.size && isHumanTurn(G) && G.kind === 'tutorial') {
        const fresh = 'EARTOINSLD';
        const p = G.game.players[0];
        p.rack = p.rack.map((ch, i) => (chosen.has(i) ? fresh[Math.floor(Math.random() * fresh.length)] : ch));
        G.dealt = 0;
        completeLesson(G, `You swapped ${chosen.size} tile${chosen.size > 1 ? 's' : ''}.`);
        return;
      }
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
    $('seek-title').textContent = 'Seeking opponent';
    $('seek-sub').textContent = `${tc.label} · ${S.modes[S.settings.variant].name} · around ${mine}`;
    $('dlg-seek').showModal();
    await sleep(900);
    $('seek-title').textContent = `Opponent found: ${bot.name} (${Math.round(bot.rating)})`;
    await sleep(500);
    $('dlg-seek').close();
    startGame({ tcId, bot });
  }
  $('tc-grid').addEventListener('click', (e) => { const b = e.target.closest('.tc'); if (b) seekAndPlay(b.dataset.tc); });
  $('variants').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (b) { S.settings.variant = b.dataset.variant; save.settings(); renderLobby(); } });
  const pickBot = (e) => { const r = e.target.closest('tr[data-bot]'); if (r && S.dict) startGame({ bot: botById(r.dataset.bot) }); };
  $('bot-list').addEventListener('click', pickBot);
  $('bot-list').addEventListener('keydown', (e) => { if (e.key === 'Enter') pickBot(e); });
  $('recent').addEventListener('click', (e) => { const li = e.target.closest('li[data-h]'); if (li) openReview(S.history[+li.dataset.h]); });

  $('skin-list').addEventListener('click', (e) => {
    const b = e.target.closest('.opt'); if (!b) return;
    S.settings.skin = b.dataset.id === 'auto' ? null : b.dataset.id;
    S.settings.theme = null; save.settings();
    applySkin(S.settings.skin);
  });
  for (const id of ['theme-list', 'store-themes']) $(id).addEventListener('click', (e) => { const b = e.target.closest('.opt'); if (b && !b.disabled) applyBoardTheme(b.dataset.id); });
  $('opt-anim').addEventListener('change', (e) => { S.settings.animations = e.target.checked; Fx.setAnimations(e.target.checked); save.settings(); });
  $('opt-sound').addEventListener('change', (e) => { S.settings.sound = e.target.checked; Snd.setSound(e.target.checked); save.settings(); if (e.target.checked) Snd.play('place'); });
  $('opt-coords').addEventListener('change', (e) => { S.settings.coords = e.target.checked; save.settings(); $('frame').classList.toggle('nocoords', !e.target.checked); });
  $('opt-annotate').addEventListener('change', (e) => { S.settings.annotate = e.target.checked; save.settings(); });
  $('btn-reset-me').addEventListener('click', async () => {
    if (!(await confirmBox('Reset ratings and history?', '<p>All ratings return to 1200 and game history is deleted.</p>', 'Reset'))) return;
    S.me = { ratings: Object.fromEntries(CATS.map((c) => [c, 1200])), games: Object.fromEntries(CATS.map((c) => [c, 0])), wins: 0, losses: 0, draws: 0 };
    S.history = []; save.me(); save.history(); renderSideMe(); renderLobby(); renderLeaderboard();
  });
  $('btn-pro').addEventListener('click', async () => {
    const res = await S.monet.purchasePro();
    showMsg('Letterfield Pro', res.ok ? '<p>Pro is now active.</p>' : '<p>Pro is not on sale yet. All features are currently free.</p>');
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
