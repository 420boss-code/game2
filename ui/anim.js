// Animation helpers. UI-only: the engine never waits on these, so they can be switched off at any time.
// Everything is skipped when the viewer prefers reduced motion or turns animations off in Extras.

let enabled = true;
const reduced = () => {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};
export const motionOK = () => enabled && !reduced();
export function setAnimations(on) {
  enabled = on;
  document.documentElement.dataset.motion = on ? 'on' : 'off';
}

const ease = 'cubic-bezier(.2,.8,.2,1)';

/** FLIP: record positions keyed by keyFn, run mutate(), then glide every element from its old place to its new one. */
export function flip(container, selector, keyFn, mutate) {
  if (!motionOK()) { mutate(); return; }
  const before = new Map();
  for (const el of container.querySelectorAll(selector)) before.set(keyFn(el), el.getBoundingClientRect());
  mutate();
  for (const el of container.querySelectorAll(selector)) {
    const old = before.get(keyFn(el));
    if (!old) continue;
    const now = el.getBoundingClientRect();
    const dx = old.left - now.left, dy = old.top - now.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 380, easing: ease });
  }
}

/** Scores update instantly, as on game servers. */
export function countUp(el, _from, to) { if (el) el.textContent = to; }
