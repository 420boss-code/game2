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

/** Count a number up (or down) inside el. */
export function countUp(el, from, to, ms = 650) {
  if (!el || from === to || !motionOK()) { if (el) el.textContent = to; return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 3;
    el.textContent = Math.round(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  el.textContent = from;
  requestAnimationFrame(step);
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: ms, easing: ease });
}

/** A "+23" that rises from a cell and fades. host must be position:relative. */
export function floatText(host, anchor, text, big = false) {
  if (!motionOK() || !host || !anchor) return;
  const h = host.getBoundingClientRect(), a = anchor.getBoundingClientRect();
  const el = document.createElement('span');
  el.className = `float${big ? ' big' : ''}`;
  el.textContent = text;
  el.style.left = `${a.left - h.left + a.width / 2}px`;
  el.style.top = `${a.top - h.top}px`;
  host.append(el);
  el.animate(
    [{ transform: 'translate(-50%,0) scale(.6)', opacity: 0 }, { transform: 'translate(-50%,-28px) scale(1.1)', opacity: 1, offset: 0.25 }, { transform: 'translate(-50%,-70px) scale(1)', opacity: 0 }],
    { duration: big ? 1700 : 1200, easing: 'ease-out' },
  ).onfinish = () => el.remove();
}

/** Small burst of tile-coloured sparks around an element. */
export function burst(host, anchor, count = 16) {
  if (!motionOK() || !host || !anchor) return;
  const h = host.getBoundingClientRect(), a = anchor.getBoundingClientRect();
  const cx = a.left - h.left + a.width / 2, cy = a.top - h.top + a.height / 2;
  for (let i = 0; i < count; i++) {
    const s = document.createElement('i');
    s.className = 'spark';
    s.style.left = `${cx}px`; s.style.top = `${cy}px`;
    s.style.background = ['var(--fresh)', 'var(--W2)', 'var(--L2)', 'var(--tile)'][i % 4];
    host.append(s);
    const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4, dist = 40 + Math.random() * 70;
    s.animate(
      [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(.2) rotate(${Math.random() * 360}deg)`, opacity: 0 }],
      { duration: 700 + Math.random() * 400, easing: 'cubic-bezier(.1,.7,.3,1)' },
    ).onfinish = () => s.remove();
  }
}

export function shake(el) {
  if (!motionOK() || !el) return;
  el.animate([0, -8, 7, -5, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 360, easing: 'ease-out' });
}

/** Ripple the board's squares in from the start square when a new board appears. */
export function rippleBoard(boardEl, size, start) {
  if (!motionOK()) return;
  const sr = Math.floor(start / size), sc = start % size;
  for (const el of boardEl.children) {
    const i = +el.dataset.i, d = Math.hypot(Math.floor(i / size) - sr, (i % size) - sc);
    el.animate([{ transform: 'scale(.3)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, delay: d * 38, easing: ease, fill: 'backwards' });
  }
}
