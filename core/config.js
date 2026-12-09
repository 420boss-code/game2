// Turns raw config JSON (boards, tilesets, rules) into the shapes the engine uses.
// Config is plain data so themes, boards and modes can be sold or swapped without code changes.
export function compileBoard(layout) {
  const N = layout.size;
  if (layout.grid.length !== N || layout.grid.some((r) => r.length !== N)) throw new Error(`Board ${layout.id}: grid must be ${N}×${N}`);
  const letterMult = new Uint8Array(N * N).fill(1), wordMult = new Uint8Array(N * N).fill(1);
  const labels = new Array(N * N).fill('');
  const kinds = new Array(N * N).fill('');
  let start = -1;
  layout.grid.forEach((row, r) => [...row].forEach((ch, c) => {
    const def = layout.legend[ch];
    if (!def) throw new Error(`Board ${layout.id}: unknown symbol '${ch}'`);
    const i = r * N + c;
    letterMult[i] = def.letter || 1; wordMult[i] = def.word || 1;
    labels[i] = def.label || '';
    kinds[i] = def.start ? 'start' : def.word ? `W${def.word}` : def.letter ? `L${def.letter}` : '';
    if (def.start) start = i;
  }));
  if (start < 0) start = Math.floor(N / 2) * N + Math.floor(N / 2);
  return { id: layout.id, name: layout.name, size: N, letterMult, wordMult, labels, kinds, start };
}

export function compileTileset(ts) {
  const values = new Int32Array(26);
  const bag = [];
  for (const [ch, { count, value }] of Object.entries(ts.tiles)) {
    if (ch !== ts.wild) values[ch.charCodeAt(0) - 65] = value;
    for (let i = 0; i < count; i++) bag.push(ch === ts.wild ? '?' : ch);
  }
  return { id: ts.id, values, bag, valueOf: (ch) => (ch === '?' ? 0 : values[ch.charCodeAt(0) - 65]) };
}

/**
 * Shuffle variant: a new symmetric premium layout with the same number of each premium as the base board
 * (the word-game cousin of a randomised chess start). Deterministic for a seed, so a game can be replayed.
 */
export function shuffleLayout(layout, seed) {
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const N = layout.size, m = N - 1, mid = m / 2;
  const counts = {};
  let startCh = '*';
  for (const row of layout.grid) for (const ch of row) { const d = layout.legend[ch]; if (d.start) startCh = ch; else if (ch !== '.') counts[ch] = (counts[ch] || 0) + 1; }
  const orbit = (r, c) => {
    const set = new Set();
    for (const [a, b] of [[r, c], [c, r]]) for (const [x, y] of [[a, b], [m - a, b], [a, m - b], [m - a, m - b]]) set.add(x * N + y);
    return [...set];
  };
  const reps = [];
  for (let r = 0; r <= mid; r++) for (let c = r; c <= mid; c++) if (!(r === mid && c === mid) && Math.abs(r - mid) + Math.abs(c - mid) > 1) reps.push([r, c]);
  for (let i = reps.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [reps[i], reps[j]] = [reps[j], reps[i]]; }
  const g = Array.from({ length: N }, () => Array(N).fill('.'));
  g[mid][mid] = startCh;
  const order = Object.keys(counts).sort((a, b) => counts[a] - counts[b]); // place the rare premiums first
  for (const ch of order) {
    let left = counts[ch];
    for (let k = 0; k < reps.length && left > 0; k++) {
      if (!reps[k]) continue;
      const cells = orbit(...reps[k]);
      if (cells.length > left) continue;
      for (const i of cells) g[Math.floor(i / N)][i % N] = ch;
      left -= cells.length; reps[k] = null;
    }
  }
  return { ...layout, id: `${layout.id}~${seed}`, name: `${layout.name} (shuffled)`, grid: g.map((r) => r.join('')) };
}
