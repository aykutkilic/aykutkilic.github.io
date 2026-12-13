// Sounds, all made on the spot (no files): a buzzing cartoon engine whose
// pitch follows the speed through pretend gears, start-light beeps, bumps,
// splashes and a cheering crowd.
let ctx = null, master = null, engine = null, others = null, noiseBuf = null;
let muted = false;
try { muted = localStorage.getItem('circuit.muted') === '1'; } catch { /* storage unavailable */ }

export function unlock() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.6;
  master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem('circuit.muted', m ? '1' : '0'); } catch { /* storage unavailable */ }
  if (master) master.gain.value = m ? 0 : 0.6;
}

function makeEngine(vol) {
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
  o1.type = 'sawtooth'; o2.type = 'square';
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
  const g = ctx.createGain(); g.gain.value = 0;
  o1.connect(f); o2.connect(f); f.connect(g); g.connect(master);
  o1.start(); o2.start();
  return { o1, o2, f, g, vol };
}

// v: m/s, thr 0..1, on: making noise at all
export function engineSound(v, thr, on, boost = false) {
  if (!ctx) return;
  if (!engine) { engine = makeEngine(0.16); others = makeEngine(0.05); }
  const gears = [0, 18, 32, 46, 60, 74, 200];
  let g = 1;
  while (v > gears[g]) g++;
  const lo = gears[g - 1], hi = gears[g];
  const rpm = 0.35 + 0.65 * ((v - lo) / Math.max(1, hi - lo));
  const f = 55 + rpm * 120 + g * 8 + (boost ? 25 : 0);
  const t = ctx.currentTime;
  engine.o1.frequency.setTargetAtTime(f, t, 0.03);
  engine.o2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
  engine.f.frequency.setTargetAtTime(500 + thr * 1400 + (boost ? 600 : 0), t, 0.05);
  engine.g.gain.setTargetAtTime(on ? engine.vol * (0.5 + thr * 0.5) : 0, t, 0.08);
}
export function othersSound(near, v) {
  if (!ctx || !others) return;
  const t = ctx.currentTime;
  others.o1.frequency.setTargetAtTime(70 + v * 2.2, t, 0.1);
  others.o2.frequency.setTargetAtTime(35 + v * 1.1, t, 0.1);
  others.g.gain.setTargetAtTime(others.vol * Math.max(0, 1 - near / 80), t, 0.1);
}
export function silence() { if (engine) { engine.g.gain.value = 0; others.g.gain.value = 0; } }

export function beep(freq = 440, dur = 0.25, type = 'square', vol = 0.2) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
  o.connect(g); g.connect(master);
  o.start(); o.stop(ctx.currentTime + dur);
}

export function noise(dur = 0.3, freq = 800, vol = 0.3, q = 1) {
  if (!ctx) return;
  const s = ctx.createBufferSource(); s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
  s.connect(f); f.connect(g); g.connect(master);
  s.start(); s.stop(ctx.currentTime + dur);
}

export const sfx = {
  light: () => beep(440, 0.3),
  go: () => beep(880, 0.6),
  bump: (p = 10) => noise(0.18, 180, Math.min(0.5, p / 40), 0.7),
  splash: () => { noise(0.7, 1200, 0.4, 0.4); noise(0.4, 400, 0.3, 0.6); },
  pit: () => { for (let i = 0; i < 4; i++) setTimeout(() => noise(0.08, 3000, 0.25, 3), i * 120); },
  lap: () => { beep(660, 0.12, 'triangle'); setTimeout(() => beep(990, 0.18, 'triangle'), 120); },
  ready: () => beep(1200, 0.15, 'triangle', 0.15),
  cheer: () => { noise(2.2, 1500, 0.35, 0.3); noise(2.0, 700, 0.25, 0.4); },
  click: () => beep(1400, 0.04, 'triangle', 0.08),
  win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 0.3, 'triangle', 0.2), i * 150)),
};
