// The racing line and how fast the car can go along it.
//
// The line: the path round the lap that bends least while staying on the road
// (out wide before a corner, across its apex, out wide again): the "minimum
// curvature" line of the racing-line literature. It is what lets a car carry
// the most speed, because cornering speed goes with the square root of the
// radius.
//
// The speed profile: at every point the most the tyres can hold round the
// line's curve there (vehicle.js's grip, with the downforce at that speed, the
// road's camber, a crest's lightness), then, going backwards round the lap, no
// faster than the car can brake from to make the next corner, sharing the
// tyres' grip between turning and braking. `lim` is that ceiling; `ideal` is
// what a perfect lap does under it with the engine the car has.
// The computer drivers aim for lim, the brake assist brakes for it, and the
// line painted on the road is coloured by it: one model, three users.
import { STEP, wrap, curvature3, BANK_TILT } from './track.js?v=0a79d32.12142214';
import { CAR, G, gripAccel, driveForceAt, dragForce, downForce } from './vehicle.js?v=0a79d32.12142214';

const MARGIN = 1.35; // m kept between the line and the road's edge (half a car and a bit)

export function racingLine(T) {
  if (T.line) return T.line;
  const n = T.n, half = Math.max(0.5, T.width / 2 - MARGIN);
  const lat = new Float32Array(n);
  const px = (i) => T.x[i] + T.nx[i] * lat[i], py = (i) => T.y[i] + T.ny[i] * lat[i];
  // One point at a time, put it where the bending of the path through it and its neighbours (s
  // samples away on each side) is least, within the road; round and round until it settles.
  // Far-apart neighbours first: they shape whole corners; then closer ones for the detail.
  for (const [s, sweeps] of [[32, 200], [16, 250], [8, 300], [4, 300], [2, 300], [1, 500]]) {
    if (s * 8 > n) continue;
    for (let p = 0; p < sweeps; p++) {
      for (let i = 0; i < n; i++) {
        const a = wrap(T, i - 2 * s), b = wrap(T, i - s), c = wrap(T, i + s), d = wrap(T, i + 2 * s);
        // the sum of the three squared second differences that involve point i is least where…
        const gx = px(a) - 4 * px(b) - 4 * px(c) + px(d), gy = py(a) - 4 * py(b) - 4 * py(c) + py(d);
        const l = -(T.nx[i] * (gx + 6 * T.x[i]) + T.ny[i] * (gy + 6 * T.y[i])) / 6;
        lat[i] = Math.max(-half, Math.min(half, l));
      }
    }
  }
  // the line as built: its points, the length of each piece, its curvature
  const x = new Float32Array(n), y = new Float32Array(n), ds = new Float32Array(n), k = new Float32Array(n);
  for (let i = 0; i < n; i++) { x[i] = px(i); y[i] = py(i); }
  let length = 0;
  for (let i = 0; i < n; i++) {
    const a = wrap(T, i - 1), b = wrap(T, i + 1);
    ds[i] = Math.hypot(x[b] - x[i], y[b] - y[i]) || 1;
    length += ds[i];
    k[i] = curvature3([x[a], y[a]], [x[i], y[i]], [x[b], y[b]]);
  }
  // (a light smoothing: three points on a 4 m spacing make a noisy curvature)
  let ks = k;
  for (let p = 0; p < 3; p++) { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = (ks[wrap(T, i - 1)] + 2 * ks[i] + ks[wrap(T, i + 1)]) / 4; ks = o; }
  // the lap's own up and down: its slope, and how sharply it crests (+) or dips (-)
  const slope = new Float32Array(n), crest = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = wrap(T, i - 1), b = wrap(T, i + 1);
    slope[i] = (T.h[b] - T.h[a]) / (T.ds[a] + T.ds[i]);
    crest[i] = -(T.h[b] - 2 * T.h[i] + T.h[a]) / (T.ds[i] * T.ds[i]);
  }
  // apexes: where the line bends most within each corner
  const apex = [];
  for (let i = 0; i < n; i++) {
    const c = Math.abs(ks[i]);
    if (c < 1 / 220) continue;
    let top = true;
    for (let o = -6; o <= 6 && top; o++) if (o && Math.abs(ks[wrap(T, i + o)]) > c) top = false;
    if (top && (!apex.length || i - apex[apex.length - 1] > 8)) apex.push(i);
  }
  T.line = { lat, x, y, ds, k: ks, slope, crest, apex, length, profiles: new Map() };
  return T.line;
}
// the line's lateral position at a fractional sample position
export function lineLat(T, f) {
  const L = racingLine(T), i = Math.floor(f), t = f - i;
  return L.lat[wrap(T, i)] * (1 - t) + L.lat[wrap(T, i + 1)] * t;
}

// The speed profile for a car in a given state: { lim, ideal, time } (m/s per sample; the ideal lap's time).
//   mu: the tyres' grip as a share of a fresh slick's on dry road; downK, dragK: the wings' state; powerK, extraPower
export function speedProfile(T, mu = 1, downK = 1, dragK = 1, powerK = 1) {
  const L = racingLine(T);
  const key = `${Math.round(mu * 50)}|${Math.round(downK * 20)}|${Math.round(dragK * 20)}|${Math.round(powerK * 20)}`;
  const hit = L.profiles.get(key);
  if (hit) return hit;
  mu = Math.round(mu * 50) / 50; downK = Math.round(downK * 20) / 20; dragK = Math.round(dragK * 20) / 20; powerK = Math.round(powerK * 20) / 20;
  const n = T.n, M = CAR.mass, VMAX = 110;
  const lim = new Float32Array(n);
  // what pushes the car onto the road here, at speed v (a crest lightens it, a dip presses it)
  const gn = (i, v) => Math.max(1.5, G - v * v * L.crest[i]);
  const grip = (i, v) => gripAccel(v, mu, downK, gn(i, v)) * 0.97;
  // 1. round the corner: the speed at which the curve asks for all the grip (the camber leans the car in: it helps)
  for (let i = 0; i < n; i++) {
    const c = Math.abs(L.k[i]), camber = G * BANK_TILT * Math.abs(T.bank[i]);
    // over a crest: no faster than leaves the car four tenths of its weight on the road (above
    // that it is too light to steer, and soon in the air); the wings push down with the speed too
    const lift = L.crest[i] - downForce(10, downK) / 100 / M, crestV = lift > 1e-6 ? Math.min(VMAX, Math.sqrt((0.6 * G) / lift)) : VMAX;
    if (c < 1e-5) { lim[i] = crestV; continue; }
    let v = 40;
    for (let it = 0; it < 8; it++) v = Math.min(crestV, Math.sqrt((grip(i, v) + camber) / c));
    lim[i] = v;
  }
  // what's left of the grip for braking or driving, while turning at speed v on this curve
  const left = (i, v) => { const g = grip(i, v), a = v * v * Math.abs(L.k[i]); return g * Math.sqrt(Math.max(0, 1 - Math.min(1, a / g) ** 2)); };
  // 2. backwards: no faster than the brakes can take off before the next point
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const j = wrap(T, i + 1), v = lim[j];
      // (0.85: the rear brakes ease off in a corner to keep the car steady, so not all of what's left is used)
      const brake = Math.min(left(j, v) * 0.85, CAR.brakeForce / M) + dragForce(v, dragK) / M + G * L.slope[i];
      lim[i] = Math.min(lim[i], Math.sqrt(v * v + 2 * Math.max(1, brake) * L.ds[i]));
    }
  }
  // 3. forwards: what the engine and the rear tyres add between corners
  const ideal = Float32Array.from(lim);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const j = wrap(T, i + 1), v = ideal[i];
      const push = Math.min(driveForceAt(v, 0, powerK) / M, left(i, v) * 0.58) - dragForce(v, dragK) / M - 0.015 * G - G * L.slope[i];
      ideal[j] = Math.min(ideal[j], Math.sqrt(Math.max(1, v * v + 2 * push * L.ds[i])));
    }
  }
  let time = 0;
  for (let i = 0; i < n; i++) time += L.ds[i] / Math.max(1, (ideal[i] + ideal[wrap(T, i + 1)]) / 2);
  const out = { lim, ideal, time };
  L.profiles.set(key, out);
  return out;
}

// Straight mode's zones: where a 2026 car may lay its wings flat (STRAIGHT: that much of their drag and of
// their downforce is left). A sample is in a zone where the car, at the speed of a fresh car on a dry day, asks
// for little of the grip it would have left with the wings flat, here and for a moment ahead, and is not yet
// braking for the next corner; runs shorter than 60 m are no zone. → Uint8Array, 1 in a zone.
// (From the speed plan as it is, with the wings up: the plan's braking points and corner speeds stay true,
// because the wings are up again before either.)
export const STRAIGHT = { drag: 0.62, down: 0.6 };
export function straightZones(T) {
  const L = racingLine(T);
  if (L.straights) return L.straights;
  const P = speedProfile(T), n = T.n, ok = new Uint8Array(n), out = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const v = P.ideal[i]; ok[i] = v > 18 && v * v * Math.abs(L.k[i]) < 0.4 * gripAccel(v, 1, STRAIGHT.down) ? 1 : 0; }
  // (straight enough for the 32 m ahead and the 8 m behind, so the wing is up before the corner and not in
  // it; and not yet where the plan brakes)
  const calm = new Uint8Array(n);
  for (let i = 0; i < n; i++) { let c = P.lim[i] > P.ideal[i] + 1.5 ? 1 : 0; for (let o = -2; o <= 8 && c; o++) c = ok[wrap(T, i + o)]; calm[i] = c; }
  let start = -1;
  for (let i = 0; i < n; i++) if (!calm[i]) { start = i; break; }
  if (start < 0) { out.fill(1); return (L.straights = out); }      // (a circuit with no corner to speak of)
  for (let m = 1, run = []; m <= n; m++) {
    const i = (start + m) % n;
    if (calm[i]) run.push(i);
    else { if (run.length * STEP >= 60) for (const j of run) out[j] = 1; run = []; }
  }
  return (L.straights = out);
}

// The lap's fastest stretches and its slowest corners, for a fresh car on a dry day: up to `count` of
// each, best first. A stretch is everything between two corners, named by the top speed reached on
// it; a corner by the lowest speed in it.
//   → { fast: [{ i, v, from, to }], slow: [{ i, v, from, to }], time }
//     i: the sample where that speed is reached; v: m/s; from..to (samples, going round the lap): the
//     part of the road that belongs to it (within a little of that speed)
export function speedMarks(T, count = 5) {
  const P = speedProfile(T), v = P.ideal, n = T.n;
  const at = (i) => v[((i % n) + n) % n];
  // every peak and every valley of the speed round the lap, in order (flat tops count once)
  const turns = [];
  let dir = 0, start = 0;
  // (begin at the lap's lowest speed: a valley for certain, so peaks and valleys then alternate)
  for (let i = 1; i < n; i++) if (v[i] < v[start]) start = i;
  let last = start;
  turns.push({ i: start, v: v[start], peak: false });
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n, d = at(start + k) - at(start + k - 1);
    if (Math.abs(d) < 1e-4) continue;
    const nd = d > 0 ? 1 : -1;
    if (dir && nd !== dir) {
      const j = (start + k - 1 + n) % n;
      // (a dip or a bump of under 2 m/s on the way is not a corner or a straight of its own)
      if (Math.abs(v[j] - v[last]) > 2) { turns.push({ i: j, v: v[j], peak: dir > 0 }); last = j; }
      else if (turns.length > 1) { last = turns[turns.length - 2].i; turns.pop(); }
    }
    dir = nd;
    void i;
  }
  // keep them alternating (a dropped bump can leave two of a kind next to each other: keep the stronger)
  const alt = [];
  for (const t of turns) {
    const p = alt[alt.length - 1];
    if (p && p.peak === t.peak) { if (t.peak ? t.v > p.v : t.v < p.v) alt[alt.length - 1] = t; } else alt.push(t);
  }
  const span = (t, within) => {
    let a = t.i, b = t.i;
    for (let k = 0; k < n && Math.abs(at(a - 1) - t.v) <= within && (t.peak ? at(a - 1) <= t.v + 1e-3 : at(a - 1) >= t.v - 1e-3); k++) a = (a - 1 + n) % n;
    for (let k = 0; k < n && Math.abs(at(b + 1) - t.v) <= within && (t.peak ? at(b + 1) <= t.v + 1e-3 : at(b + 1) >= t.v - 1e-3); k++) b = (b + 1) % n;
    return { i: t.i, v: t.v, from: a, to: b };
  };
  const fast = alt.filter((t) => t.peak).sort((a, b) => b.v - a.v).slice(0, count).map((t) => span(t, 7));
  const slow = alt.filter((t) => !t.peak).sort((a, b) => a.v - b.v).slice(0, count).map((t) => span(t, 3));
  return { fast, slow, time: P.time };
}
