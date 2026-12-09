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
