// Headless bot-vs-bot simulation and league runner. No DOM; runs in browsers, workers or Node.
import { createGame, applyAction } from './game.js';
import { chooseBotAction } from './bot.js';
import { updateElo } from './elo.js';
import { makeRng } from './rng.js';

export function playBotGame(botA, botB, ctx, seed) {
  const state = createGame({ ctx, seed, players: [{ id: botA.id, name: botA.name, type: 'bot' }, { id: botB.id, name: botB.name, type: 'bot' }] });
  const bots = [botA, botB];
  let guard = 0;
  while (!state.over && guard++ < 400) {
    const action = chooseBotAction(bots[state.current], state, ctx);
    const res = applyAction(state, action, ctx);
    if (!res.ok) applyAction(state, { type: 'pass' }, ctx);
  }
  return state;
}

export function recordResult(a, b, state, k = 24) {
  const [sa, sb] = [state.players[0].score, state.players[1].score];
  const scoreA = sa > sb ? 1 : sa < sb ? 0 : 0.5;
  [a.rating, b.rating] = updateElo(a.rating, b.rating, scoreA, k);
  a.games++; b.games++;
  if (scoreA === 1) { a.wins++; b.losses++; } else if (scoreA === 0) { b.wins++; a.losses++; } else { a.draws++; b.draws++; }
  return scoreA;
}

/** Async league runner: yields between games so a UI can stay responsive. */
export async function runLeague(roster, games, ctx, { seed = 1, k = 24, onGame, shouldStop, yieldFn } = {}) {
  const rng = makeRng(seed);
  for (let g = 0; g < games; g++) {
    if (shouldStop?.()) break;
    const i = rng.int(roster.length);
    let j = rng.int(roster.length - 1); if (j >= i) j++;
    const state = playBotGame(roster[i], roster[j], ctx, rng.int(2 ** 31));
    const scoreA = recordResult(roster[i], roster[j], state, k);
    onGame?.({ index: g, a: roster[i], b: roster[j], scores: state.players.map((p) => p.score), scoreA });
    if (yieldFn) await yieldFn();
  }
  return roster;
}
