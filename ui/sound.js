// Sound effects, made in code with the Web Audio API: no recordings, no samples, nothing to licence.
// A tile hitting a wooden board is a short burst of filtered noise plus a low knock;
// everything else is built from the same two ingredients so the set sounds like one table.
let ctx = null, master = null, enabled = true, volume = 0.6;
let noiseBuf = null;

function audio() {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch { return null; }
    master = ctx.createGain(); master.gain.value = volume; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// Browsers only allow sound after the player has touched the page; wake the context on the first gesture.
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { if (enabled) audio(); }, { once: true, capture: true });

// Every hit varies a little in pitch and level, as real tiles do.
const vary = (x, amt = 0.08) => x * (1 + (Math.random() * 2 - 1) * amt);

function knock(t, { freq = 180, decay = 0.07, gain = 0.5, click = 0.35, tone = 2600, q = 1.2 } = {}) {
  const a = ctx;
  // body: a pitched thump that drops quickly
  const o = a.createOscillator(), og = a.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(vary(freq) * 1.6, t);
  o.frequency.exponentialRampToValueAtTime(vary(freq), t + 0.02);
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(vary(gain, 0.15), t + 0.003);
  og.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(og).connect(master); o.start(t); o.stop(t + decay + 0.02);
  // surface: a band of noise for the click of the edge
  const n = a.createBufferSource(), bp = a.createBiquadFilter(), ng = a.createGain();
  n.buffer = noiseBuf; n.playbackRate.value = vary(1, 0.2);
  bp.type = 'bandpass'; bp.frequency.value = vary(tone, 0.12); bp.Q.value = q;
  ng.gain.setValueAtTime(vary(click, 0.2), t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
  n.connect(bp).connect(ng).connect(master); n.start(t, Math.random() * 0.4); n.stop(t + 0.04);
}

function note(t, freq, { dur = 0.18, gain = 0.18, type = 'triangle' } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
}

function swish(t, dur = 0.22, gain = 0.12) {
  const n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  n.buffer = noiseBuf;
  f.type = 'bandpass'; f.Q.value = 0.8;
  f.frequency.setValueAtTime(700, t); f.frequency.exponentialRampToValueAtTime(2400, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + dur + 0.02);
}

const SOUNDS = {
  // a tile picked up from the rack: light, high tick
  pick: (t) => knock(t, { freq: 420, decay: 0.03, gain: 0.12, click: 0.18, tone: 4200 }),
  // a tile set on the board
  place: (t) => knock(t, { freq: 190, decay: 0.08, gain: 0.45, click: 0.32 }),
  // tiles swept back to the rack
  recall: (t) => { swish(t, 0.18, 0.1); knock(t + 0.12, { freq: 260, decay: 0.04, gain: 0.15, click: 0.15 }); },
  // the rack rattled
  shuffle: (t) => { for (let i = 0; i < 5; i++) knock(t + i * 0.035 + Math.random() * 0.015, { freq: 300, decay: 0.035, gain: 0.12, click: 0.2, tone: 3400 }); },
  // your word goes down: a quick clatter of tiles settling
  play: (t, n = 3) => { for (let i = 0; i < Math.min(n, 7); i++) knock(t + i * 0.045, { freq: 170 + i * 6, decay: 0.08, gain: 0.38, click: 0.28 }); },
  // the opponent's word: same, a touch duller so you can tell them apart without looking
  opponent: (t, n = 3) => { for (let i = 0; i < Math.min(n, 7); i++) knock(t + i * 0.05, { freq: 150, decay: 0.09, gain: 0.32, click: 0.18, tone: 1700 }); },
  // pass or swap
  pass: (t) => knock(t, { freq: 130, decay: 0.1, gain: 0.3, click: 0.1, tone: 1200 }),
  // move not allowed
  illegal: (t) => { note(t, 196, { dur: 0.12, gain: 0.12, type: 'square' }); note(t + 0.09, 174.6, { dur: 0.16, gain: 0.1, type: 'square' }); },
  // game start: two notes up
  start: (t) => { note(t, 523.25, { dur: 0.16 }); note(t + 0.11, 784, { dur: 0.24 }); },
  // game end: up for a win, down for a loss, flat for a draw
  win: (t) => { note(t, 523.25); note(t + 0.12, 659.25); note(t + 0.24, 784, { dur: 0.4 }); },
  lose: (t) => { note(t, 392); note(t + 0.14, 329.6); note(t + 0.28, 261.6, { dur: 0.45 }); },
  draw: (t) => { note(t, 440); note(t + 0.16, 440, { dur: 0.35 }); },
  // under 10 seconds
  lowtime: (t) => note(t, 1046.5, { dur: 0.05, gain: 0.08, type: 'sine' }),
  // coins spent or earned
  coin: (t) => { note(t, 1318.5, { dur: 0.09, gain: 0.1, type: 'sine' }); note(t + 0.07, 1760, { dur: 0.2, gain: 0.1, type: 'sine' }); },
  // a chat message from someone else
  chat: (t) => note(t, 880, { dur: 0.08, gain: 0.06, type: 'sine' }),
};

export function play(name, arg) {
  const a = audio();
  if (!a || !SOUNDS[name]) return;
  try { SOUNDS[name](a.currentTime + 0.005, arg); } catch { /* never let a sound break the game */ }
}
export function setSound(on) { enabled = !!on; if (!enabled && ctx) ctx.suspend().catch(() => {}); }
export function setVolume(v) { volume = Math.max(0, Math.min(1, v)); if (master) master.gain.value = volume; }
export const names = Object.keys(SOUNDS);
