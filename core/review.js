// Post-game review: classify each play against the best available play and compute accuracy, chess-style.
export const GRADES = [
  { id: 'best', min: 1, label: 'Best', mark: '★' },
  { id: 'excellent', min: 0.9, label: 'Excellent', mark: '!' },
  { id: 'good', min: 0.7, label: 'Good', mark: '✓' },
  { id: 'inaccuracy', min: 0.5, label: 'Inaccuracy', mark: '?!' },
  { id: 'mistake', min: 0.25, label: 'Mistake', mark: '?' },
  { id: 'blunder', min: -Infinity, label: 'Blunder', mark: '??' },
];

export function moveRatio(ev) {
  if (!('best' in ev)) return null;
  if (!ev.best || ev.best.score <= 0) return 1; // nothing playable: any choice is fine
  if (ev.type !== 'play') return ev.best.score < 8 ? 0.8 : 0; // passing/swapping when a decent play existed
  return Math.min(1, ev.score / ev.best.score);
}

export function grade(ev) {
  const r = moveRatio(ev);
  return r == null ? null : GRADES.find((g) => r >= g.min);
}

export function accuracy(log, player) {
  const rs = log.filter((e) => e.player === player).map(moveRatio).filter((r) => r != null);
  return rs.length ? Math.round((rs.reduce((a, r) => a + r, 0) / rs.length) * 1000) / 10 : null;
}

export function gradeCounts(log, player) {
  const out = Object.fromEntries(GRADES.map((g) => [g.id, 0]));
  for (const e of log) if (e.player === player) { const g = grade(e); if (g) out[g.id]++; }
  return out;
}
