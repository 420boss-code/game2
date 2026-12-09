// Puzzles: a mid-game position and a rack; the task is to find the highest-scoring play.
// Generated deterministically from a seed (a daily puzzle uses the date as its seed).
import { makeRng } from './rng.js';
import { createGame, applyAction } from './game.js';
import { chooseBotAction } from './bot.js';
import { generateMoves } from './movegen.js';

export function makePuzzle(ctx, seed) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const rng = makeRng(seed + attempt * 7919);
    const bots = [0, 1].map((i) => ({ id: `p${i}`, name: 'P', strength: 2000, seed: rng.int(2 ** 31) }));
    const state = createGame({ ctx, seed: rng.int(2 ** 31), players: bots.map((b) => ({ id: b.id, name: b.name, type: 'bot' })) });
    const turns = 4 + rng.int(10);
    for (let t = 0; t < turns && !state.over; t++) {
      const res = applyAction(state, chooseBotAction(bots[state.current], state, ctx), ctx);
      if (!res.ok) applyAction(state, { type: 'pass' }, ctx);
    }
    if (state.over) continue;
    const rack = state.players[state.current].rack;
    const moves = generateMoves(state.board, rack, ctx).sort((a, b) => b.score - a.score);
    if (moves.length < 20) continue;
    const best = moves[0];
    const runnerUp = moves.find((m) => m.score < best.score);
    // Harder when the best word is long, the gap to the runner-up is small, and few plays reach the top score.
    const gap = runnerUp ? (best.score - runnerUp.score) / best.score : 1;
    const rating = Math.round(Math.min(2600, Math.max(700, 700 + best.word.length * 120 + (best.placements.length >= 5 ? 250 : 0) + (1 - gap) * 300 + (best.score >= 60 ? 150 : 0))));
    return { seed, board: state.board, rack: rack.slice(), best: { word: best.word, score: best.score, placements: best.placements }, top: moves.filter((m, i) => moves.findIndex((x) => x.word === m.word) === i).slice(0, 5).map((m) => ({ word: m.word, score: m.score })), rating, bag: state.bag.length };
  }
  return null;
}
