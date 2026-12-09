// Bots whose playing strength is driven by a hidden "strength Elo".
// Strength controls: vocabulary size, how often they find the best move, and whether they value their leave.
import { makeRng } from './rng.js';
import { generateMoves } from './movegen.js';

export const MIN_ELO = 600, MAX_ELO = 2400;
export const skillOf = (elo) => Math.min(1, Math.max(0, (elo - MIN_ELO) / (MAX_ELO - MIN_ELO)));

const SYL = ['ar', 'bel', 'cor', 'da', 'el', 'fen', 'gri', 'hal', 'is', 'jor', 'ka', 'lu', 'mer', 'nor', 'os', 'pim', 'quil', 'ro', 'sa', 'tor', 'ul', 'vex', 'wen', 'yar', 'zel'];
const SUF = ['bot', 'tron', 'ix', 'o', 'a', 'us', 'en', 'ly'];

export function createRoster(count, seed, { mean = 1400, sd = 380 } = {}) {
  const rng = makeRng(seed), used = new Set(), bots = [];
  while (bots.length < count) {
    const name = (SYL[rng.int(SYL.length)] + SYL[rng.int(SYL.length)] + SUF[rng.int(SUF.length)]).replace(/^./, (c) => c.toUpperCase());
    if (used.has(name)) continue;
    used.add(name);
    const elo = Math.round(Math.min(MAX_ELO, Math.max(MIN_ELO, mean + rng.normal() * sd)));
    bots.push({ id: `bot-${bots.length}-${(rng.int(1e6)).toString(36)}`, name, strength: elo, rating: elo, games: 0, wins: 0, losses: 0, draws: 0, hue: rng.int(360), seed: rng.int(2 ** 31) });
  }
  return bots;
}

// Deterministic per-bot "knows this word" test: weaker bots know fewer and shorter words.
function knows(bot, word, skill) {
  if (word.length > 4 + Math.round(skill * 11)) return false;
  if (word.length <= 3) return true;
  let h = bot.seed ^ 2166136261;
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000 < 0.45 + 0.55 * skill;
}

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);
export function leaveValue(leave) {
  let v = 0;
  const seen = {};
  let vow = 0;
  for (const ch of leave) {
    seen[ch] = (seen[ch] || 0) + 1;
    if (ch === '?') v += 7; else if (ch === 'S') v += 3; else if ('ERNTLA'.includes(ch)) v += 1;
    else if ('QJXZVK'.includes(ch)) v -= 3;
    if (VOWELS.has(ch)) vow++;
  }
  for (const n of Object.values(seen)) if (n > 1) v -= 2.5 * (n - 1);
  if (leave.includes('Q') && !leave.includes('U')) v -= 5;
  const cons = leave.length - vow - (seen['?'] || 0);
  v -= Math.abs(vow - cons) * 1.2;
  return v;
}

function leaveAfter(rack, placements) {
  const r = rack.slice();
  for (const p of placements) r.splice(r.indexOf(p.blank ? '?' : p.letter), 1);
  return r;
}

/** Choose an action for a bot. Returns {type:'play', placements, ...} | {type:'exchange', tiles} | {type:'pass'} */
export function chooseBotAction(bot, state, ctx, rng = makeRng(bot.seed ^ state.turn ^ state.rngState)) {
  const me = state.players[state.current];
  const skill = skillOf(bot.strength);
  const all = generateMoves(state.board, me.rack, ctx);
  const moves = all.filter((m) => knows(bot, m.word, skill));
  if (moves.length) {
    const endgame = state.bag.length === 0;
    for (const m of moves) m.equity = m.score + (endgame ? 0 : skill * leaveValue(leaveAfter(me.rack, m.placements)));
    moves.sort((a, b) => b.equity - a.equity);
    // Strong bots almost always take the top move; weak bots sample from a wide band.
    const band = Math.max(1, Math.ceil(moves.length * (0.02 + 0.6 * (1 - skill) ** 2)));
    const pick = Math.floor(rng() ** (1 + skill * 5) * band);
    const m = moves[Math.min(pick, moves.length - 1)];
    return { type: 'play', placements: m.placements, word: m.word, score: m.score, considered: all.length };
  }
  if (state.bag.length >= ctx.rules.exchangeMinBag) {
    const keep = new Set();
    const tiles = me.rack.filter((ch) => { if (ch === '?' || (ch === 'S' && !keep.has('S'))) { keep.add(ch); return false; } return true; });
    if (tiles.length) return { type: 'exchange', tiles };
  }
  return { type: 'pass' };
}

/** Best move for hints (full vocabulary, pure score). */
export function bestMove(state, ctx, rack) {
  let best = null;
  for (const m of generateMoves(state.board, rack, ctx)) if (!best || m.score > best.score) best = m;
  return best;
}
