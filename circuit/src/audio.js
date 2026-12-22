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

// The engine's note is its real speed: a V6 fires three times a turn, so 12 000 rpm is 600 Hz. (Played
// an octave down with the octave below that under it, which is kinder through a phone's speaker.)
// (Each value glides to the next over a few hundredths of a second, so thirty a second are as smooth as one for
// every frame, and far less work: each is a message to the sound's own thread.)
const STEP_S = 1 / 32, last = { engine: -1, others: -1, tyres: -1 };
const due = (k, t) => { if (t >= last[k] && t - last[k] < STEP_S) return false; last[k] = t; return true; };
const note = (rpm) => Math.max(40, (rpm / 60) * 3 * 0.5);
// rpm: engine speed, thr 0..1, on: making noise at all
export function engineSound(rpm, thr, on, boost = false) {
  if (!ctx) return;
  if (!engine) { engine = makeEngine(0.16); others = makeEngine(0.05); }
  const t = ctx.currentTime;
  if (!due('engine', t)) return;
  const f = note(rpm) * (boost ? 1.03 : 1);
  engine.o1.frequency.setTargetAtTime(f, t, 0.02);
  engine.o2.frequency.setTargetAtTime(f * 0.5, t, 0.02);
  // (off the throttle the engine is muffled; on it, it opens up, more so the faster it turns)
  engine.f.frequency.setTargetAtTime(350 + thr * (900 + rpm * 0.09) + (boost ? 600 : 0), t, 0.05);
  engine.g.gain.setTargetAtTime(on ? engine.vol * (0.4 + thr * 0.6) : 0, t, 0.06);
}
// the nearest other car: its own engine note, bent by how fast it is closing (Doppler; sound at 343 m/s)
export function othersSound(near, rpm, closing = 0) {
  if (!ctx || !others) return;
  const t = ctx.currentTime;
  if (!due('others', t)) return;
  const f = note(rpm) * (343 / (343 - Math.max(-120, Math.min(120, closing))));
  others.o1.frequency.setTargetAtTime(f, t, 0.06);
  others.o2.frequency.setTargetAtTime(f * 0.5, t, 0.06);
  others.f.frequency.setTargetAtTime(600 + 900 * Math.max(0, 1 - near / 60), t, 0.1);
  others.g.gain.setTargetAtTime(others.vol * Math.max(0, 1 - near / 80) ** 1.5 * 1.6, t, 0.1);
}
// tyres past their grip: a squeal on a dry road (level 0..1), a hiss on a wet one
let squeal = null;
export function tyreSound(level, wet = false) {
  if (!ctx) return;
  if (!squeal) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass';
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f); f.connect(g); g.connect(master); src.start();
    squeal = { f, g };
  }
  const t = ctx.currentTime, l = Math.max(0, Math.min(1, level));
  if (!due('tyres', t)) return;
  squeal.f.frequency.setTargetAtTime(wet ? 2600 : 1250 + l * 500, t, 0.05);
  squeal.f.Q.setTargetAtTime(wet ? 0.7 : 9, t, 0.05);
  squeal.g.gain.setTargetAtTime(l * (wet ? 0.1 : 0.5), t, 0.06);
}
export function silence() { if (engine) { engine.g.gain.value = 0; others.g.gain.value = 0; } if (squeal) squeal.g.gain.value = 0; }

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
  // the pit stop: four wheel guns nearly at once, and the car coming down off the jacks
  gun: () => { for (let i = 0; i < 4; i++) setTimeout(() => { noise(0.2, 2500 + i * 260, 0.2, 5); noise(0.16, 900, 0.1, 2); }, i * 35 + Math.random() * 25); },
  drop: () => noise(0.14, 170, 0.35, 0.8),
  lap: () => { beep(660, 0.12, 'triangle'); setTimeout(() => beep(990, 0.18, 'triangle'), 120); },
  ready: () => beep(1200, 0.15, 'triangle', 0.15),
  cheer: () => { noise(2.2, 1500, 0.35, 0.3); noise(2.0, 700, 0.25, 0.4); },
  click: () => beep(1400, 0.04, 'triangle', 0.08),
  win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 0.3, 'triangle', 0.2), i * 150)),
};
