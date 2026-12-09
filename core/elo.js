// Standard Elo: expected score and update. K is configurable.
export const expected = (ra, rb) => 1 / (1 + 10 ** ((rb - ra) / 400));
export function updateElo(ra, rb, scoreA, k = 24) {
  const ea = expected(ra, rb);
  return [ra + k * (scoreA - ea), rb + k * ((1 - scoreA) - (1 - ea))];
}
