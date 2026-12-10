// Tutorial lessons: set up a position and check whether a move meets the lesson's goal.
// Pure engine code, like the rest of /core.
import { createBoardState, placeTiles } from './board.js';
import { analyzeMove } from './scoring.js';
import { generateMoves } from './movegen.js';

// Words already on the board, as { word, row, col, dir: 'h' | 'v' }. Shared letters are allowed where words cross.
export function lessonBoard(lesson, ctx) {
  const board = createBoardState(ctx.spec);
  for (const w of lesson.board || []) {
    const ps = [];
    [...w.word].forEach((letter, k) => {
      const row = w.row + (w.dir === 'v' ? k : 0), col = w.col + (w.dir === 'v' ? 0 : k);
      if (!board.cells[row * board.size + col]) ps.push({ row, col, letter, blank: false });
    });
    placeTiles(board, ps);
  }
  return board;
}

// res: the result of analyzeMove for the placements. best: the top score available (only needed for 'best').
export function meetsGoal(goal, placements, res, ctx, best = null) {
  if (!res?.ok) return false;
  const at = (p) => p.row * ctx.spec.size + p.col;
  switch (goal.type) {
    case 'valid': return true;
    case 'useLetter': return placements.some((p) => !p.blank && p.letter === goal.letter);
    case 'premium': return placements.some((p) => goal.kinds.includes(ctx.spec.kinds[at(p)]));
    case 'words': return res.words.length >= goal.min;
    case 'useWild': return placements.some((p) => p.blank);
    case 'allTiles': return placements.length === ctx.rules.rackSize;
    case 'best': return best != null && res.score >= best;
    default: return false;
  }
}

// The highest-scoring move that meets the goal, for "Show me". Null for goals that are not plays.
export function lessonExample(lesson, board, ctx) {
  if (['swap', 'read'].includes(lesson.goal.type)) return null;
  const moves = generateMoves(board, [...lesson.rack], ctx);
  const best = moves.reduce((a, m) => Math.max(a, m.score), 0);
  // A beginner learns more from a short word than a seven-letter one, so prefer plays of four tiles or fewer
  // unless the goal is the best play or the full rack.
  const short = !['best', 'allTiles'].includes(lesson.goal.type);
  let pick = null, pickShort = null;
  for (const m of moves) {
    const res = analyzeMove(board, m.placements, ctx);
    if (!meetsGoal(lesson.goal, m.placements, res, ctx, best)) continue;
    if (!pick || m.score > pick.score) pick = m;
    if (m.placements.length <= 4 && (!pickShort || m.score > pickShort.score)) pickShort = m;
  }
  const chosen = (short && pickShort) || pick;
  return chosen && { ...chosen, best };
}

// Fill {placeholders} in lesson text from the rules.
export const lessonText = (s, rules) => s.replace(/\{(\w+)\}/g, (_, k) => (rules[k] ?? `{${k}}`));
