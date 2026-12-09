// Full legal-move generator (anchor / cross-check method, after Appel & Jacobson 1988).
// Scores are computed incrementally; tests check them against analyzeMove().
const ALL = (1 << 26) - 1;
const WILD = 26;

export function generateMoves(board, rack, { spec, tileset, rules, dict }) {
  const counts = new Int32Array(27);
  for (const ch of rack) counts[ch === '?' ? WILD : ch.charCodeAt(0) - 65]++;
  const moves = [];
  genLines(board, counts, spec, tileset, rules, dict, true, moves);
  genLines(board, counts, spec, tileset, rules, dict, false, moves);
  return moves;
}

function genLines(board, counts, spec, tileset, rules, dict, horizontal, moves) {
  const N = board.size, cells = board.cells, vals = tileset.values;
  const { letter: dl, firstChild: fc, nextSibling: ns, terminal: term } = dict;
  const idx = horizontal ? (l, p) => l * N + p : (l, p) => p * N + l;
  const occ = (l, p) => l >= 0 && p >= 0 && l < N && p < N && cells[idx(l, p)] !== null;
  const L = (cell) => cell.letter.charCodeAt(0) - 65;
  const V = (cell) => (cell.blank ? 0 : vals[L(cell)]);

  // Cross-checks: which letters may sit on each empty square given perpendicular neighbours.
  const cross = new Int32Array(N * N), crossSum = new Int32Array(N * N), hasCross = new Uint8Array(N * N);
  const anchor = new Uint8Array(N * N);
  for (let l = 0; l < N; l++) for (let p = 0; p < N; p++) {
    const s = idx(l, p);
    if (cells[s]) continue;
    if (board.tiles === 0) anchor[s] = s === spec.start ? 1 : 0;
    else anchor[s] = occ(l - 1, p) || occ(l + 1, p) || occ(l, p - 1) || occ(l, p + 1) ? 1 : 0;
    if (!occ(l - 1, p) && !occ(l + 1, p)) { cross[s] = ALL; continue; }
    let k = l - 1; while (occ(k, p)) k--;
    let node = 0, sum = 0;
    for (let q = k + 1; q < l && node !== -1; q++) { const c = cells[idx(q, p)]; node = dict.child(node, L(c)); sum += V(c); }
    const below = [];
    for (let q = l + 1; occ(q, p); q++) { const c = cells[idx(q, p)]; below.push(L(c)); sum += V(c); }
    let mask = 0;
    if (node !== -1) for (let c = fc[node]; c !== -1; c = ns[c]) {
      let n2 = c;
      for (let j = 0; j < below.length && n2 !== -1; j++) n2 = dict.child(n2, below[j]);
      if (n2 !== -1 && term[n2]) mask |= 1 << dl[c];
    }
    cross[s] = mask; crossSum[s] = sum; hasCross[s] = 1;
  }

  const rackSize = rules.rackSize, bonus = rules.fullRackBonus;
  const pos = [], let_ = [], blank = []; // stack of placed tiles
  const word = [];
  let line = 0, anchorP = 0;

  const record = (endP, mainSum, mainMult, crossScore) => {
    const n = pos.length;
    if (!n) return;
    const placements = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = pos[i];
      placements[i] = horizontal
        ? { row: line, col: p, letter: String.fromCharCode(65 + let_[i]), blank: blank[i] }
        : { row: p, col: line, letter: String.fromCharCode(65 + let_[i]), blank: blank[i] };
    }
    moves.push({
      placements,
      word: String.fromCharCode(...word.map((x) => 65 + x)),
      score: mainSum * mainMult + crossScore + (n === rackSize ? bonus : 0),
      horizontal,
    });
  };

  const extendRight = (p, node, mainSum, mainMult, crossScore) => {
    if (p >= N) { if (term[node] && p > anchorP) record(p, mainSum, mainMult, crossScore); return; }
    const s = idx(line, p), here = cells[s];
    if (here) {
      const c = dict.child(node, L(here));
      if (c !== -1) { word.push(L(here)); extendRight(p + 1, c, mainSum + V(here), mainMult, crossScore); word.pop(); }
      return;
    }
    if (term[node] && p > anchorP) record(p, mainSum, mainMult, crossScore);
    const ok = cross[s];
    if (!ok) return;
    const lm = spec.letterMult[s], wm = spec.wordMult[s];
    for (let c = fc[node]; c !== -1; c = ns[c]) {
      const x = dl[c];
      if (!((ok >> x) & 1)) continue;
      let isBlank;
      if (counts[x] > 0) isBlank = false; else if (counts[WILD] > 0) isBlank = true; else continue;
      const k = isBlank ? WILD : x;
      counts[k]--; pos.push(p); let_.push(x); blank.push(isBlank); word.push(x);
      const v = (isBlank ? 0 : vals[x]) * lm;
      extendRight(p + 1, c, mainSum + v, mainMult * wm, crossScore + (hasCross[s] ? (crossSum[s] + v) * wm : 0));
      counts[k]++; pos.pop(); let_.pop(); blank.pop(); word.pop();
    }
  };

  // Left parts sit on empty, non-anchor squares, so they never form cross-words.
  const leftPart = (node, limit, depth) => {
    // Score the left part now that its squares are known (anchorP - depth .. anchorP - 1).
    let sum = 0, mult = 1;
    for (let i = 0; i < depth; i++) {
      const s = idx(line, anchorP - depth + i);
      pos[i] = anchorP - depth + i;
      sum += (blank[i] ? 0 : vals[let_[i]]) * spec.letterMult[s]; mult *= spec.wordMult[s];
    }
    extendRight(anchorP, node, sum, mult, 0);
    if (limit <= 0) return;
    for (let c = fc[node]; c !== -1; c = ns[c]) {
      const x = dl[c];
      let isBlank;
      if (counts[x] > 0) isBlank = false; else if (counts[WILD] > 0) isBlank = true; else continue;
      const k = isBlank ? WILD : x;
      counts[k]--; pos.push(0); let_.push(x); blank.push(isBlank); word.push(x);
      leftPart(c, limit - 1, depth + 1);
      counts[k]++; pos.pop(); let_.pop(); blank.pop(); word.pop();
    }
  };

  let tilesInRack = 0;
  for (let i = 0; i < 27; i++) tilesInRack += counts[i];

  for (line = 0; line < N; line++) for (anchorP = 0; anchorP < N; anchorP++) {
    if (!anchor[idx(line, anchorP)]) continue;
    if (occ(line, anchorP - 1)) {
      let k = anchorP - 1; while (occ(line, k)) k--;
      let node = 0, sum = 0;
      for (let q = k + 1; q < anchorP && node !== -1; q++) { const c = cells[idx(line, q)]; node = dict.child(node, L(c)); sum += V(c); word.push(L(c)); }
      if (node !== -1) extendRight(anchorP, node, sum, 1, 0);
      word.length = 0;
    } else {
      let limit = 0;
      for (let k = anchorP - 1; k >= 0 && !occ(line, k) && !anchor[idx(line, k)]; k--) limit++;
      leftPart(0, Math.min(limit, tilesInRack - 1), 0);
    }
  }
}
