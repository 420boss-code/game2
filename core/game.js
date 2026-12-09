// Game state machine. State is plain JSON-serialisable data; actions mutate it and return an event.
// Designed so the same code can run authoritatively on a server later.
import { makeRng } from './rng.js';
import { createBoardState, placeTiles } from './board.js';
import { analyzeMove, rackValue } from './scoring.js';
import { bestMove } from './bot.js';

export function createGame({ ctx, players, seed, timeControl = null, meta = {} }) {
  const rng = makeRng(seed);
  const bag = ctx.tileset.bag.slice();
  for (let i = bag.length - 1; i > 0; i--) { const j = rng.int(i + 1); [bag[i], bag[j]] = [bag[j], bag[i]]; }
  const state = {
    version: 1, seed, rngState: rng.state(), mode: ctx.rules.id,
    board: createBoardState(ctx.spec), bag,
    players: players.map((p) => ({ ...p, rack: [], score: 0 })),
    current: 0, turn: 0, scoreless: 0, over: false, result: null, log: [], meta,
    // Chess-style clock: seconds → ms per player, plus an increment added after each move.
    clock: timeControl && timeControl.initial ? { initial: timeControl.initial * 1000, increment: (timeControl.increment || 0) * 1000, remaining: players.map(() => timeControl.initial * 1000) } : null,
  };
  for (const p of state.players) refill(state, p, ctx.rules.rackSize);
  return state;
}

function refill(state, player, rackSize) {
  while (player.rack.length < rackSize && state.bag.length) player.rack.push(state.bag.pop());
}

function takeFromRack(rack, tiles) {
  const copy = rack.slice();
  for (const t of tiles) { const i = copy.indexOf(t); if (i < 0) return null; copy.splice(i, 1); }
  return copy;
}

/**
 * action: {type:'play', placements} | {type:'exchange', tiles:[...]} | {type:'pass'} | {type:'resign'}
 * opts.elapsed: ms the mover spent (deducted from their clock). opts.annotate: record the best available play for review.
 */
export function applyAction(state, action, ctx, { elapsed = 0, annotate = false } = {}) {
  if (state.over) return { ok: false, error: 'The game is over.' };
  const p = state.players[state.current];
  const { rules } = ctx;
  let event;
  if (action.type === 'resign') return endByForfeit(state, state.current, 'resign');
  if (state.clock) {
    if (state.clock.remaining[state.current] - elapsed <= 0) return flag(state, state.current);
  }
  const best = annotate ? bestMove(state, ctx, p.rack) : undefined;

  if (action.type === 'play') {
    const res = analyzeMove(state.board, action.placements, ctx);
    if (!res.ok) return res;
    const used = action.placements.map((t) => (t.blank ? '?' : t.letter));
    const left = takeFromRack(p.rack, used);
    if (!left) return { ok: false, error: 'Those tiles are not on your rack.' };
    placeTiles(state.board, action.placements);
    p.rack = left; p.score += res.score;
    refill(state, p, rules.rackSize);
    state.scoreless = 0;
    event = { type: 'play', player: state.current, placements: action.placements, words: res.words.map((w) => ({ word: w.word, score: w.score })), bonus: res.bonus, score: res.score };
  } else if (action.type === 'exchange') {
    if (state.bag.length < rules.exchangeMinBag) return { ok: false, error: `Exchanges need at least ${rules.exchangeMinBag} tiles in the bag.` };
    if (!action.tiles?.length) return { ok: false, error: 'Choose tiles to exchange.' };
    const left = takeFromRack(p.rack, action.tiles);
    if (!left) return { ok: false, error: 'Those tiles are not on your rack.' };
    p.rack = left;
    refill(state, p, rules.rackSize);
    const rng = makeRng(state.rngState);
    for (const t of action.tiles) state.bag.splice(rng.int(state.bag.length + 1), 0, t);
    state.rngState = rng.state();
    state.scoreless++;
    event = { type: 'exchange', player: state.current, count: action.tiles.length, score: 0 };
  } else if (action.type === 'pass') {
    state.scoreless++;
    event = { type: 'pass', player: state.current, score: 0 };
  } else return { ok: false, error: 'Unknown action.' };

  if (annotate) event.best = best ? { word: best.word, score: best.score, placements: best.placements } : null;
  if (state.clock) {
    state.clock.remaining[state.current] += state.clock.increment - elapsed;
    event.clock = state.clock.remaining[state.current];
  }
  event.elapsed = elapsed;
  state.log.push(event);
  state.turn++;
  checkEnd(state, ctx, p);
  if (!state.over) state.current = (state.current + 1) % state.players.length;
  return { ok: true, event, state };
}

function checkEnd(state, ctx, mover) {
  const { rules, tileset } = ctx;
  const wentOut = mover.rack.length === 0 && state.bag.length === 0;
  const stalled = state.scoreless >= rules.maxScorelessTurns;
  const timeUp = rules.turnLimit && state.turn >= rules.turnLimit;
  if (!wentOut && !stalled && !timeUp) return;
  const adjustments = state.players.map(() => 0);
  state.players.forEach((pl, i) => {
    const v = rackValue(pl.rack, tileset);
    if (rules.endgame.subtractOwnRack && pl !== mover) adjustments[i] -= v;
    if (wentOut && rules.endgame.goOutGainsOpponentRacks && pl !== mover) adjustments[state.players.indexOf(mover)] += v;
    if (!wentOut && pl === mover && rules.endgame.subtractOwnRack) adjustments[i] -= v;
  });
  state.players.forEach((pl, i) => { pl.score += adjustments[i]; });
  const best = Math.max(...state.players.map((pl) => pl.score));
  const winners = state.players.map((pl, i) => (pl.score === best ? i : -1)).filter((i) => i >= 0);
  state.over = true;
  state.result = { reason: wentOut ? 'out' : stalled ? 'stalled' : 'turns', adjustments, winners, draw: winners.length > 1 };
}

export function unseenTiles(state, ctx, viewer) {
  const counts = {};
  for (const ch of ctx.tileset.bag) counts[ch] = (counts[ch] || 0) + 1;
  for (const cell of state.board.cells) if (cell) { const k = cell.blank ? '?' : cell.letter; counts[k]--; }
  for (const ch of state.players[viewer].rack) counts[ch]--;
  return counts;
}

/** End the game because a player's clock ran out. */
export function flag(state, playerIdx) {
  if (state.clock) state.clock.remaining[playerIdx] = 0;
  return endByForfeit(state, playerIdx, 'time');
}

function endByForfeit(state, loser, reason) {
  const winners = state.players.map((_, i) => i).filter((i) => i !== loser);
  state.over = true;
  state.result = { reason, loser, adjustments: state.players.map(() => 0), winners, draw: false };
  const event = { type: reason, player: loser, score: 0 };
  state.log.push(event);
  return { ok: true, event, state };
}

/** 1 = first player won, 0 = lost, 0.5 = draw (from the first player's view). */
export function outcomeFor(state, idx = 0) {
  const r = state.result;
  if (!r) return null;
  if (r.draw) return 0.5;
  return r.winners.includes(idx) ? 1 : 0;
}

/** Rebuild the board after the first n logged events (for move-by-move review). */
export function boardAfter(state, n, ctx) {
  const b = createBoardState(ctx.spec);
  for (const ev of state.log.slice(0, n)) if (ev.type === 'play') placeTiles(b, ev.placements);
  return b;
}

/** A player resigns (allowed on either player's turn, as in chess). */
export function resign(state, playerIdx) {
  if (state.over) return { ok: false, error: 'The game is over.' };
  return endByForfeit(state, playerIdx, 'resign');
}
