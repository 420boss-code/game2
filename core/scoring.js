// Move validation and scoring. Pure functions shared by humans, bots and (later) a server.
import { cellAt } from './board.js';

const inBounds = (b, r, c) => r >= 0 && c >= 0 && r < b.size && c < b.size;

// Collect every word of 2+ letters a set of placements forms.
function wordThrough(board, placed, r, c, dr, dc) {
  const get = (rr, cc) => placed.get(rr * board.size + cc) || cellAt(board, rr, cc);
  while (inBounds(board, r - dr, c - dc) && get(r - dr, c - dc)) { r -= dr; c -= dc; }
  const cells = [];
  while (inBounds(board, r, c) && get(r, c)) {
    const i = r * board.size + c;
    cells.push({ row: r, col: c, letter: get(r, c).letter, blank: get(r, c).blank, fresh: placed.has(i) });
    r += dr; c += dc;
  }
  return cells.length > 1 ? cells : null;
}

export function scoreWord(cells, spec, tileset) {
  let sum = 0, mult = 1;
  for (const k of cells) {
    const v = k.blank ? 0 : tileset.values[k.letter.charCodeAt(0) - 65];
    if (k.fresh) { const i = k.row * spec.size + k.col; sum += v * spec.letterMult[i]; mult *= spec.wordMult[i]; }
    else sum += v;
  }
  return sum * mult;
}

/**
 * Validate and score a move.
 * @returns {{ok:true, score, words:[{word,score,cells}], bonus} | {ok:false, error}}
 */
export function analyzeMove(board, placements, { spec, tileset, rules, dict, checkWords = true }) {
  if (!placements.length) return { ok: false, error: 'Place at least one tile.' };
  const placed = new Map();
  for (const p of placements) {
    if (!inBounds(board, p.row, p.col)) return { ok: false, error: 'Tile is off the board.' };
    const i = p.row * board.size + p.col;
    if (board.cells[i] || placed.has(i)) return { ok: false, error: 'That square is already taken.' };
    if (!/^[A-Z]$/.test(p.letter)) return { ok: false, error: 'Invalid letter.' };
    placed.set(i, { letter: p.letter, blank: !!p.blank });
  }
  const rows = new Set(placements.map((p) => p.row)), cols = new Set(placements.map((p) => p.col));
  if (rows.size > 1 && cols.size > 1) return { ok: false, error: 'Tiles must be in one row or one column.' };
  const horizontal = placements.length === 1 ? true : rows.size === 1;
  const [dr, dc] = horizontal ? [0, 1] : [1, 0];

  // No gaps along the main line.
  const sorted = [...placements].sort((a, b) => (horizontal ? a.col - b.col : a.row - b.row));
  const f = sorted[0], l = sorted[sorted.length - 1];
  for (let r = f.row, c = f.col; r <= l.row && c <= l.col; r += dr, c += dc) {
    if (!placed.has(r * board.size + c) && !cellAt(board, r, c)) return { ok: false, error: 'Tiles must form one unbroken line.' };
  }

  const words = [];
  const main = wordThrough(board, placed, f.row, f.col, dr, dc);
  if (main) words.push(main);
  for (const p of placements) {
    const cross = wordThrough(board, placed, p.row, p.col, dc, dr);
    if (cross) words.push(cross);
  }
  if (!words.length) return { ok: false, error: `Words need at least ${rules.minWordLength} letters.` };

  if (board.tiles === 0) {
    if (!placed.has(spec.start)) return { ok: false, error: 'The first word must cover the centre star.' };
  } else if (!words.some((w) => w.some((k) => !k.fresh))) {
    return { ok: false, error: 'New words must connect to tiles already on the board.' };
  }

  const out = words.map((cells) => ({ word: cells.map((k) => k.letter).join(''), cells, score: scoreWord(cells, spec, tileset) }));
  if (checkWords) {
    const bad = out.filter((w) => !dict.has(w.word)).map((w) => w.word);
    if (bad.length) return { ok: false, error: `Not in the word list: ${bad.join(', ')}`, invalid: bad };
  }
  const bonus = placements.length === rules.rackSize ? rules.fullRackBonus : 0;
  return { ok: true, words: out, bonus, score: out.reduce((a, w) => a + w.score, 0) + bonus, horizontal };
}

export const rackValue = (rack, tileset) => rack.reduce((a, ch) => a + tileset.valueOf(ch), 0);
