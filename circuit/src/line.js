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
import { STEP, wrap, curvature3xy, BANK_TILT } from './track.js?v=dbdd284.12150042';
import { CAR, G, gripAccel, driveForceAt, dragForce, downForce } from './vehicle.js?v=dbdd284.12150042';

const MARGIN = 1.35; // m kept between the line and the road's edge (half a car and a bit)
const INV6 = 1 / 6;

// Precomputed LUT for driveForceAt(v, 0, 1) at 0.5 m/s steps (0..125 m/s)
const DF_STEP = 0.5, DF_INV = 1 / DF_STEP, DF_MAX = 125;
const DF_LUT = new Float32Array(Math.round(DF_MAX * DF_INV) + 2);
for (let i = 0; i < DF_LUT.length; i++) DF_LUT[i] = driveForceAt(i * DF_STEP, 0, 1);
function driveForceFast(v, powerK) {
  if (v <= 0) return DF_LUT[0] * powerK;
  const f = v * DF_INV;
  const i = f | 0;
  if (i >= DF_LUT.length - 1) return DF_LUT[DF_LUT.length - 1] * powerK;
  const t = f - i;
  return (DF_LUT[i] + (DF_LUT[i + 1] - DF_LUT[i]) * t) * powerK;
}

export function racingLine(T) {
  if (T.line) return T.line;
  const n = T.n, half = Math.max(0.5, T.width / 2 - MARGIN);
  const lat = new Float32Array(n);
  const tx = T.x, ty = T.y, tnx = T.nx, tny = T.ny;
  const px = new Float64Array(n), py = new Float64Array(n), base = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = tx[i]; py[i] = ty[i];
    base[i] = 6 * (tnx[i] * tx[i] + tny[i] * ty[i]);
  }
  // One point at a time, put it where the bending of the path through it and its neighbours (s
  // samples away on each side) is least, within the road; round and round until it settles.
  // Far-apart neighbours first: they shape whole corners; then closer ones for the detail.
  for (const [s, sweeps] of [[32, 200], [16, 250], [8, 300], [4, 300], [2, 300], [1, 500]]) {
    if (s * 8 > n) continue;
    const s2 = s + s;
    for (let p = 0; p < sweeps; p++) {
      let a = n - s2, b = n - s, c = s, d = s2;
      let maxDiff = 0;
      for (let i = 0; i < n; i++) {
        // the sum of the three squared second differences that involve point i is least where…
        const gx = px[a] - 4 * px[b] - 4 * px[c] + px[d];
        const gy = py[a] - 4 * py[b] - 4 * py[c] + py[d];
        let l = -(tnx[i] * gx + tny[i] * gy + base[i]) * INV6;
        if (l < -half) l = -half; else if (l > half) l = half;
        const prev = lat[i];
        lat[i] = l;
        const nl = lat[i];
        if (nl !== prev) {
          const diff = nl > prev ? nl - prev : prev - nl;
          if (diff > maxDiff) maxDiff = diff;
          px[i] = tx[i] + tnx[i] * nl;
          py[i] = ty[i] + tny[i] * nl;
        }
        if (++a === n) a = 0;
        if (++b === n) b = 0;
        if (++c === n) c = 0;
        if (++d === n) d = 0;
      }
      if (maxDiff === 0) break;
    }
  }
  // the line as built: its points, the length of each piece, its curvature
  const x = new Float32Array(n), y = new Float32Array(n), ds = new Float32Array(n), k = new Float32Array(n);
  for (let i = 0; i < n; i++) { x[i] = px[i]; y[i] = py[i]; }
  let length = 0;
  for (let i = 0; i < n; i++) {
    const a = i === 0 ? n - 1 : i - 1, b = i + 1 < n ? i + 1 : 0;
    const dx = x[b] - x[i], dy = y[b] - y[i];
    ds[i] = Math.sqrt(dx * dx + dy * dy) || 1;
    length += ds[i];
    k[i] = curvature3xy(x[a], y[a], x[i], y[i], x[b], y[b]);
  }
  // (a light smoothing: three points on a 4 m spacing make a noisy curvature)
  let ks = k, tmp = new Float32Array(n);
  const last = n - 1;
  for (let p = 0; p < 3; p++) {
    tmp[0] = (ks[last] + 2 * ks[0] + ks[1]) * 0.25;
    for (let i = 1; i < last; i++) tmp[i] = (ks[i - 1] + 2 * ks[i] + ks[i + 1]) * 0.25;
    tmp[last] = (ks[last - 1] + 2 * ks[last] + ks[0]) * 0.25;
    const sw = ks; ks = tmp; tmp = sw;
  }
  // the lap's own up and down: its slope, and how sharply it crests (+) or dips (-)
  const slope = new Float32Array(n), crest = new Float32Array(n);
  const th = T.h, tds = T.ds;
  for (let i = 0; i < n; i++) {
    const a = i === 0 ? n - 1 : i - 1, b = i + 1 < n ? i + 1 : 0;
    slope[i] = (th[b] - th[a]) / (tds[a] + tds[i]);
    crest[i] = -(th[b] - 2 * th[i] + th[a]) / (tds[i] * tds[i]);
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
  const L = T.line || racingLine(T), n = T.n, lat = L.lat;
  const i = Math.floor(f), t = f - i;
  let a = i;
  if (a < 0) a = a >= -n ? a + n : ((a % n) + n) % n;
  else if (a >= n) a = a < n + n ? a - n : a % n;
  if (t === 0) return lat[a];
  const b = a + 1 < n ? a + 1 : 0;
  return lat[a] * (1 - t) + lat[b] * t;
}

// The speed profile for a car in a given state: { lim, ideal, time } (m/s per sample; the ideal lap's time).
//   mu: the tyres' grip as a share of a fresh slick's on dry road; downK, dragK: the wings' state; powerK, extraPower
export function speedProfile(T, mu = 1, downK = 1, dragK = 1, powerK = 1) {
  const L = T.line || racingLine(T);
  const mi = Math.round(mu * 50), dni = Math.round(downK * 20), dri = Math.round(dragK * 20), pki = Math.round(powerK * 20);
  const key = mi * 16777216 + dni * 65536 + dri * 256 + pki;
  const hit = L.profiles.get(key);
  if (hit) return hit;
  mu = mi / 50; downK = dni / 20; dragK = dri / 20; powerK = pki / 20;
  const n = T.n, M = CAR.mass, invM = 1 / M, VMAX = 110;
  const lim = new Float32Array(n);
  const Lk = L.k, Lcrest = L.crest, Lslope = L.slope, Lds = L.ds, Tbank = T.bank;
  const halfRhoClA = 0.5 * CAR.rho * CAR.clA * downK;
  const halfRhoCdAM = 0.5 * CAR.rho * CAR.cdA * dragK * invM;
  const muEff = CAR.mu * mu * 0.93 * 0.97 * invM;
  const invWheelLoad = 1 / CAR.wheelLoad, loadSens = CAR.loadSens;
  const brakeCap = CAR.brakeForce * invM;
  const rollRes = 0.015 * G;
  // inlined gripAccel(v, mu, downK, gn) * 0.97
  const grip = (i, v) => {
    const v2 = v * v;
    let gn = G - v2 * Lcrest[i];
    if (gn < 1.5) gn = 1.5;
    const fz = M * gn + halfRhoClA * v2;
    const w = fz * 0.225;
    let sens = 1 - loadSens * (w * invWheelLoad - 1);
    if (sens > 1.12) sens = 1.12; else if (sens < 0.55) sens = 0.55;
    return fz * muEff * sens;
  };
  // 1. round the corner: the speed at which the curve asks for all the grip (the camber leans the car in: it helps)
  const downPerV2M = halfRhoClA * invM;
  for (let i = 0; i < n; i++) {
    const c = Math.abs(Lk[i]), camber = G * BANK_TILT * Math.abs(Tbank[i]);
    // over a crest: no faster than leaves the car four tenths of its weight on the road (above
    // that it is too light to steer, and soon in the air); the wings push down with the speed too
    const lift = Lcrest[i] - downPerV2M, crestV = lift > 1e-6 ? Math.min(VMAX, Math.sqrt((0.6 * G) / lift)) : VMAX;
    if (c < 1e-5) { lim[i] = crestV; continue; }
    let v = 40;
    for (let it = 0; it < 8; it++) {
      const nv = Math.sqrt((grip(i, v) + camber) / c);
      v = nv < crestV ? nv : crestV;
    }
    lim[i] = v;
  }
  // what's left of the grip for braking or driving, while turning at speed v on this curve
  const left = (i, v) => {
    const g = grip(i, v), a = v * v * Math.abs(Lk[i]);
    if (a >= g) return 0;
    const r = a / g;
    return g * Math.sqrt(1 - r * r);
  };
  // 2. backwards: no faster than the brakes can take off before the next point
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const j = i + 1 < n ? i + 1 : 0, v = lim[j];
      // (0.85: the rear brakes ease off in a corner to keep the car steady, so not all of what's left is used)
      const lb = left(j, v) * 0.85;
      const brake = (lb < brakeCap ? lb : brakeCap) + halfRhoCdAM * v * v + G * Lslope[i];
      const nv = Math.sqrt(v * v + 2 * (brake > 1 ? brake : 1) * Lds[i]);
      if (nv < lim[i]) lim[i] = nv;
    }
  }
  // 3. forwards: what the engine and the rear tyres add between corners
  const ideal = Float32Array.from(lim);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : 0, v = ideal[i];
      const df = driveForceFast(v, powerK) * invM, lf = left(i, v) * 0.58;
      const push = (df < lf ? df : lf) - halfRhoCdAM * v * v - rollRes - G * Lslope[i];
      const v2 = v * v + 2 * push * Lds[i];
      const nv = Math.sqrt(v2 > 1 ? v2 : 1);
      if (nv < ideal[j]) ideal[j] = nv;
    }
  }
  let time = 0;
  for (let i = 0; i < n; i++) {
    const j = i + 1 < n ? i + 1 : 0;
    const avg = (ideal[i] + ideal[j]) * 0.5;
    time += Lds[i] / (avg > 1 ? avg : 1);
  }
  const out = { lim, ideal, time };
  if (L.profiles.size >= 256) L.profiles.delete(L.profiles.keys().next().value);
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
