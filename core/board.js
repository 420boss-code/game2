// Board state: a flat array of cells, each null or { letter: 'A'..'Z', blank: bool }.
export function createBoardState(spec) {
  return { size: spec.size, cells: new Array(spec.size * spec.size).fill(null), tiles: 0 };
}
export const cellAt = (b, r, c) => (r < 0 || c < 0 || r >= b.size || c >= b.size ? null : b.cells[r * b.size + c]);
export function placeTiles(b, placements) {
  for (const p of placements) { b.cells[p.row * b.size + p.col] = { letter: p.letter, blank: !!p.blank }; b.tiles++; }
}
export function cloneBoardState(b) {
  return { size: b.size, cells: b.cells.slice(), tiles: b.tiles };
}
