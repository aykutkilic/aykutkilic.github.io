// Track geometry, pure (no three.js, no DOM): Node tests it (test/track.test.mjs).
//
// However the track was made – drawn with a finger, built from pieces, or by
// dragging its points – it is stored as a closed loop of control points
// (circuit.track.pts, metres, x east / y south on the plot). build() turns
// that loop into what everybody else uses: evenly spaced samples along the
// centre line with tangent, normal, curvature, height and bank, a minimum
// corner radius a car can actually drive, bridges where the loop crosses
// itself, the start line on the longest straight, and the pit lane.
//
// A six-year-old's drawing does not close, crosses itself and has corners
// sharper than a hairpin: all of that is fine here.

export const PLOT = 900;          // m, the square plot the city sits on (−450..450)
export const HALF = PLOT / 2;
export const STEP = 4;            // m between samples
export const MIN_RADIUS = 16;     // m, the tightest hairpin
export const BRIDGE_H = 8;        // m, how high a crossing goes over
export const BRIDGE_RAMP = 128;   // m of ramp each side of a crossing
export const BRIDGE_SPAN = 8;     // samples each side of a crossing that are a real bridge (on pillars, clear beneath), at least
export const HILL_MAX = 24;       // m: as high as hills piled on one another go
export const HILL_GRADE = 0.12;   // and as steep as the road over them gets
export const ROAD_GRADE = 0.17;   // the steepest the road gets anywhere (a bridge's ramp at its middle)
export const CREST_R = 160;       // m: no crest of the road is sharper than this radius,
export const DIP_R = 140;         //    and no dip than this (where a hill runs into a ramp, or two ramps meet)
export const DEFAULT_WIDTH = 14;  // m

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// ---- helpers on polylines --------------------------------------------------

export function polyLength(pts, closed = true) {
  let L = 0;
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    L += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return L;
}

// points every `step` metres along a polyline
export function resample(pts, step, closed = true) {
  const n = pts.length;
  if (n < 2) return pts.slice();
  const out = [[pts[0][0], pts[0][1]]];
  let carry = 0;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < 1e-9) continue;
    let t = step - carry;
    while (t <= d) {
      out.push([lerp(a[0], b[0], t / d), lerp(a[1], b[1], t / d)]);
      t += step;
    }
    carry = d - (t - step);
  }
  if (closed) {
    const f = out[0], l = out[out.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < step * 0.5) out.pop();
  }
  return out;
}

// A closed loop resampled to n equal steps as near `step` as its length allows (the closing piece
// too: every sample is the same distance along the lap from the next). Twice, because the first
// pass's chords cut the corners a little.
export function resampleLoop(pts, step) {
  for (let pass = 0; pass < 3; pass++) {
    const n = pts.length;
    let L = 0;
    const acc = [0];
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; L += Math.hypot(b[0] - a[0], b[1] - a[1]); acc.push(L); }
    const m = Math.max(3, Math.round(L / step)), out = [];
    let seg = 0;
    for (let k = 0; k < m; k++) {
      const d = (k * L) / m;
      while (seg < n - 1 && acc[seg + 1] < d) seg++;
      const a = pts[seg], b = pts[(seg + 1) % n], t = (d - acc[seg]) / (acc[seg + 1] - acc[seg] || 1);
      out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
    }
    pts = out;
  }
  return pts;
}

// Douglas–Peucker, open polyline
export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const a = pts[s], b = pts[e];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    let best = -1, bi = -1;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs((pts[i][0] - a[0]) * dy - (pts[i][1] - a[1]) * dx) / L;
      if (d > best) { best = d; bi = i; }
    }
    if (best > tol) { keep[bi] = 1; stack.push([s, bi], [bi, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// closed Catmull–Rom (centripetal-ish uniform) through control points
export function catmull(ctrl, perSeg = 12) {
  const n = ctrl.length, out = [];
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n], p1 = ctrl[i], p2 = ctrl[(i + 1) % n], p3 = ctrl[(i + 2) % n];
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return out;
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function segIntersect(a, b, c, d) {
  const r0 = b[0] - a[0], r1 = b[1] - a[1], s0 = d[0] - c[0], s1 = d[1] - c[1];
  const den = r0 * s1 - r1 * s0;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den;
  const u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return t;
}

// ---- turning anything into control points ----------------------------------

// A finger stroke (any number of points, open) → a closed loop of control
// points. The gap between the end and the start is simply closed; strokes
// that are far too small get blown up to a playable size.
export function strokeToControls(stroke, straight = false) {
  let pts = stroke.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [p[0], p[1]]);
  if (pts.length < 3) return null;
  if (straight) {
    const corners = straightCorners(pts);
    return corners ? fitToPlot(chamfer(corners), 260) : null;
  }
  // a kid often draws back over the start: cut the stroke where it first comes back near it
  const L0 = polyLength(pts, false);
  if (L0 < 40) return null;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc > L0 * 0.6 && Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]) < 12) { pts = pts.slice(0, i); break; }
  }
  pts = resample(pts, 3, false);
  let ctrl = simplify(pts, 3.5);
  if (ctrl.length > 2) {
    const f = ctrl[0], l = ctrl[ctrl.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 10) ctrl.pop();
  }
  // densify long gaps so the closing straight stays straight-ish
  const dense = [];
  for (let i = 0; i < ctrl.length; i++) {
    const a = ctrl[i], b = ctrl[(i + 1) % ctrl.length];
    dense.push(a);
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.floor(d / 90);
    for (let j = 1; j <= k; j++) dense.push([lerp(a[0], b[0], j / (k + 1)), lerp(a[1], b[1], j / (k + 1))]);
  }
  ctrl = dense;
  if (ctrl.length < 3) return null;
  return fitToPlot(ctrl, 260);
}

// Straight mode: a hand-drawn loop as straight sections between its corners
// (the wobbles of a hand go). The corners, for the preview while drawing too.
export function straightCorners(stroke) {
  let pts = stroke.map((p) => [p[0], p[1]]);
  const L0 = polyLength(pts, false);
  if (pts.length < 3 || L0 < 40) return null;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc > L0 * 0.6 && Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]) < 12) { pts = pts.slice(0, i); break; }
  }
  pts = resample(pts, 3, false);
  let c = simplify(pts, clamp(L0 * 0.012, 8, 22));
  if (c.length > 2 && Math.hypot(c[0][0] - c[c.length - 1][0], c[0][1] - c[c.length - 1][1]) < 25) c.pop();
  // corners closer than a car length or two are one corner
  for (let changed = true; changed && c.length > 3;) {
    changed = false;
    for (let i = 0; i < c.length; i++) {
      const a = c[i], b = c[(i + 1) % c.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 22) { c.splice(i, 2, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); if (i + 1 >= c.length + 1) c.shift(); changed = true; break; }
    }
  }
  // and a corner that hardly turns is no corner
  c = c.filter((p, i) => {
    const a = c[(i - 1 + c.length) % c.length], b = c[(i + 1) % c.length];
    const t1 = Math.atan2(p[1] - a[1], p[0] - a[0]), t2 = Math.atan2(b[1] - p[1], b[0] - p[0]);
    return Math.abs(Math.atan2(Math.sin(t2 - t1), Math.cos(t2 - t1))) > 0.18;
  });
  return c.length >= 3 ? c : null;
}

// each corner cut into a short bend, and points along the straights so the
// spline through them stays straight
function chamfer(c) {
  const out = [];
  for (let i = 0; i < c.length; i++) {
    const a = c[(i - 1 + c.length) % c.length], p = c[i], b = c[(i + 1) % c.length];
    const da = Math.hypot(p[0] - a[0], p[1] - a[1]), db = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const r = Math.min(30, da / 3, db / 3), g = Math.min(4, r / 4);
    const at = (q, d, t) => [p[0] + (q[0] - p[0]) / d * t, p[1] + (q[1] - p[1]) / d * t];
    // (a guide point just outside each end of the bend keeps the spline from bending the straights)
    out.push(at(a, da, r + g), at(a, da, r), at(b, db, r), at(b, db, r + g));
  }
  const dense = [];
  for (let i = 0; i < out.length; i++) {
    const a = out[i], b = out[(i + 1) % out.length];
    dense.push(a);
    if (i % 4 !== 3) continue; // (from a bend's end to the next bend's start: a straight)
    const k = Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 30);
    for (let j = 1; j <= k; j++) dense.push([lerp(a[0], b[0], j / (k + 1)), lerp(a[1], b[1], j / (k + 1))]);
  }
  return dense;
}

// scale a loop up (never down below what was drawn unless it leaves the plot) so it
// has at least `minLen` of track, and keep it inside the plot
export function fitToPlot(ctrl, minLen = 0) {
  let pts = ctrl.map((p) => [p[0], p[1]]);
  const L = polyLength(pts);
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p[0]; cy += p[1]; }
  cx /= pts.length; cy /= pts.length;
  let k = 1;
  if (minLen && L < minLen) k = minLen / Math.max(L, 1);
  let ext = 0;
  for (const p of pts) ext = Math.max(ext, Math.abs((p[0] - cx) * k), Math.abs((p[1] - cy) * k));
  const room = HALF - 40;
  if (ext > room) k *= room / ext;
  pts = pts.map((p) => [(p[0] - cx) * k + cx, (p[1] - cy) * k + cy]);
  // pull back inside
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  let dx = 0, dy = 0;
  if (minX < -room) dx = -room - minX; else if (maxX > room) dx = room - maxX;
  if (minY < -room) dy = -room - minY; else if (maxY > room) dy = room - maxY;
  return pts.map((p) => [Math.round((p[0] + dx) * 10) / 10, Math.round((p[1] + dy) * 10) / 10]);
}

// ---- a road built a part at a time ---------------------------------------------------------
// A track need not be made in one go. While track.open is set its control points are an open
// run: parts are added at either end (a drawing, or a piece), any part can be drawn again, and
// the loop is closed when an end reaches the other, or on request. Nothing here moves or scales
// what is already there: a part stays where the child put it.

const ROOM = HALF - 30;             // m from the middle of the plot that a road may reach
export const MAX_PTS = 400;         // control points in a track (the circuit document's limit)
const tidy = (p) => [Math.round(clamp(p[0], -ROOM, ROOM) * 10) / 10 + 0, Math.round(clamp(p[1], -ROOM, ROOM) * 10) / 10 + 0]; // (+ 0: no minus zero)
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const inRoom = (p) => Math.abs(p[0]) <= ROOM && Math.abs(p[1]) <= ROOM;

// open Catmull–Rom through control points (each end is its own neighbour), the last point included
export function catmullOpen(ctrl, perSeg = 12) {
  const n = ctrl.length, out = [];
  if (n < 2) return ctrl.map((p) => [p[0], p[1]]);
  for (let i = 0; i < n - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(n - 1, i + 2)];
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push([ctrl[n - 1][0], ctrl[n - 1][1]]);
  return out;
}

// An unfinished road as it will look once it is a track: the spline, evenly stepped and eased the
// way build() eases a loop (the bends of straight mode are corners until then). The ends stay put.
export function openLine(pts, level = 0, step = 4) {
  if (pts.length < 2) return pts.map((p) => [p[0], p[1]]);
  let s = smoothed(resample(catmullOpen(pts, 10), step, false), level, false);
  const last = pts[pts.length - 1];
  if (gap(s[s.length - 1], last) > 0.3) s.push([last[0], last[1]]);
  for (let k = 0; k < 8; k++) s = s.map((p, i) => (i === 0 || i === s.length - 1 ? p : [(s[i - 1][0] + 2 * p[0] + s[i + 1][0]) / 4, (s[i - 1][1] + 2 * p[1] + s[i + 1][1]) / 4]));
  return s;
}

// The road's middle as the control points make it, open or closed: samples, perSeg to each stretch
// between two control points (so sample k lies after control point floor(k / perSeg)).
export function centreline(pts, open, perSeg = 10) {
  return { xy: open ? catmullOpen(pts, perSeg) : catmull(pts, perSeg), perSeg, open: !!open };
}
// the sample of it nearest a point: { k, d }
export function nearestOnLine(line, x, y) {
  let k = 0, best = Infinity;
  for (let i = 0; i < line.xy.length; i++) { const d = (line.xy[i][0] - x) ** 2 + (line.xy[i][1] - y) ** 2; if (d < best) { best = d; k = i; } }
  return { k, d: Math.sqrt(best) };
}
// where an open road ends, and which way it is heading there: { x, y, dir }
export function endPose(pts) {
  const s = catmullOpen(pts, 8), b = s[s.length - 1];
  let a = s[s.length - 2];
  for (let i = s.length - 2; i >= 0 && gap(s[i], b) < 2; i--) a = s[i];
  return { x: b[0], y: b[1], dir: Math.atan2(b[1] - a[1], b[0] - a[0]) };
}

// points along long gaps, so the spline through them stays straight-ish
function densify(c, every) {
  const out = [];
  for (let i = 0; i < c.length; i++) {
    out.push(c[i]);
    if (i === c.length - 1) break;
    const a = c[i], b = c[i + 1], k = Math.floor(gap(a, b) / every);
    for (let j = 1; j <= k; j++) out.push([lerp(a[0], b[0], j / (k + 1)), lerp(a[1], b[1], j / (k + 1))]);
  }
  return out;
}
// Control points for a road that is already smooth (line: its centre at even steps): few enough to
// move by hand, and the road through them is the same road, to within a metre or so.
export function controlsOf(line, closed) {
  const r1 = (v) => Math.round(v * 10) / 10 + 0;
  for (const tol of [1.2, 2, 3.5, 6]) {
    let c;
    if (closed) {
      const m = line.length >> 1;
      c = densify([...simplify(line.slice(0, m + 1), tol).slice(0, -1), ...simplify([...line.slice(m), line[0]], tol)], 110);
      c.pop();
    } else c = densify(simplify(line, tol), 110);
    if (c.length <= MAX_PTS) return c.map((p) => [r1(p[0]), r1(p[1])]);
  }
  return null;
}
// straight mode for a part: its corners, the ends kept (what the pencil shows while it draws)
export function partCorners(pts) {
  const L0 = polyLength(pts, false);
  if (pts.length < 3 || L0 < 20) return pts.map((p) => [p[0], p[1]]);
  let c = simplify(pts, clamp(L0 * 0.012, 8, 22));
  // corners closer than a car length or two are one corner
  for (let i = 1; i < c.length - 2;) { if (gap(c[i], c[i + 1]) < 22) c.splice(i, 2, [(c[i][0] + c[i + 1][0]) / 2, (c[i][1] + c[i + 1][1]) / 2]); else i++; }
  // and a corner that hardly turns is no corner
  c = c.filter((p, i) => {
    if (i === 0 || i === c.length - 1) return true;
    const a = c[i - 1], b = c[i + 1], t1 = Math.atan2(p[1] - a[1], p[0] - a[0]), t2 = Math.atan2(b[1] - p[1], b[0] - p[0]);
    return Math.abs(Math.atan2(Math.sin(t2 - t1), Math.cos(t2 - t1))) > 0.18;
  });
  return c;
}
// and each corner cut into a short bend
function straightPart(pts) {
  const c = partCorners(pts);
  const out = [[c[0], true]];
  for (let i = 1; i < c.length - 1; i++) {
    const a = c[i - 1], p = c[i], b = c[i + 1], da = gap(p, a), db = gap(p, b);
    const r = Math.min(30, da / 3, db / 3), g = Math.min(4, r / 4);
    const at = (q, d, t) => [p[0] + ((q[0] - p[0]) / d) * t, p[1] + ((q[1] - p[1]) / d) * t];
    // (a guide point just outside each end of the bend keeps the spline from bending the straights)
    out.push([at(a, da, r + g), false], [at(a, da, r), false], [at(b, db, r), false], [at(b, db, r + g), true]);
  }
  out.push([c[c.length - 1], false]);
  const dense = [];
  out.forEach(([q, straightAfter], i) => {
    dense.push(q);
    if (!straightAfter || i === out.length - 1) return;
    const b = out[i + 1][0], k = Math.floor(gap(q, b) / 30);
    for (let j = 1; j <= k; j++) dense.push([lerp(q[0], b[0], j / (k + 1)), lerp(q[1], b[1], j / (k + 1))]);
  });
  return dense;
}

// A finger stroke → one part of a road: control points where it was drawn (null if too short to be one).
export function strokeToPart(stroke, straight = false) {
  let pts = stroke.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [p[0], p[1]]);
  if (pts.length < 2 || polyLength(pts, false) < 20) return null;
  const tip = pts[pts.length - 1];
  pts = resample(pts, 3, false);
  // (it ends where the finger lifted, not at the last whole step before it)
  if (gap(pts[pts.length - 1], tip) > 0.3) pts.push(tip);
  const c = (straight ? straightPart(pts) : densify(simplify(pts, 3.5), 90)).map(tidy);
  return c.length >= 2 ? c : null;
}

// Add a part at an end of an open road ('last', or 'first': the part is then drawn away from the
// start). With `close` the part's far end has reached the road's other end: the loop is closed.
// Returns { pts, open }, or null if the part adds nothing or the road would have too many points.
export function extendTrack(pts, part, end = 'last', close = false) {
  if (end === 'first') {
    const r = extendTrack(pts.slice().reverse(), part, 'last', close);
    return r && { pts: r.pts.reverse(), open: r.open };
  }
  const last = pts[pts.length - 1], add = part.map((p) => [p[0], p[1]]);
  // (it starts at the end: what was drawn on top of the end is the end)
  while (add.length && gap(add[0], last) < 8) add.shift();
  if (!add.length) return null;
  const out = pts.map((p) => [p[0], p[1]]).concat(add);
  if (close) while (out.length > 3 && gap(out[out.length - 1], out[0]) < 12) out.pop();
  if (out.length > MAX_PTS) return null;
  return { pts: out, open: !(close && out.length >= 3) };
}

// Draw a part again: `part` starts on the road and ends on the road, and takes the place of the
// road between those two places (on a loop, the shorter way round). The rest keeps its control
// points, so it stays as it was. Returns { pts } or null.
export function spliceTrack(pts, open, part) {
  if (pts.length < 2 || part.length < 2) return null;
  const line = centreline(pts, open), N = line.xy.length, per = line.perSeg;
  let run = part.map((p) => [p[0], p[1]]);
  let a = nearestOnLine(line, run[0][0], run[0][1]).k, b = nearestOnLine(line, run[run.length - 1][0], run[run.length - 1][1]).k;
  const span = open ? b - a : (b - a + N) % N;
  // (drawn against the road's direction, or the long way round a loop: the same part, the other way)
  if (open ? span < 0 : span > N - span) { run.reverse(); [a, b] = [b, a]; }
  const A = line.xy[a], B = line.xy[b], len = open ? b - a : (b - a + N) % N;
  // the new stretch: from A on the old road, along the drawing, to B on the old road
  const inner = run.filter((p) => gap(p, A) > 7 && gap(p, B) > 7);
  if (!inner.length && len < 2) return null;
  const fresh = [tidy(A), ...inner];
  if (gap(A, B) > 7 || inner.length) fresh.push(tidy(B));
  // the control points that stay: those not on the replaced stretch (and not on top of its ends)
  const clear = (p) => gap(p, A) > 7 && gap(p, B) > 7;
  let out;
  if (open) {
    const head = pts.filter((p, j) => j * per < a && clear(p)), tail = pts.filter((p, j) => j * per > b && clear(p));
    out = [...head, ...fresh, ...tail];
  } else {
    const rest = pts.map((p, j) => [(j * per - a + N) % N, p]).filter(([o, p]) => o > len && clear(p)).sort((x, y) => x[0] - y[0]).map(([, p]) => p);
    out = [...fresh, ...rest];
  }
  if (out.length < (open ? 2 : 3) || out.length > MAX_PTS) return null;
  return { pts: out.map((p) => [p[0], p[1]]) };
}

// One piece of the toy set as a part, laid from (x, y) heading dir: its control points (the first is the start).
export function piecePart(id, x, y, dir) {
  if (!PIECES[id]) return null;
  return simplify(resample(piecesPath([id], x, y, dir).pts, 3, false), 1.5).map((p) => [Math.round(p[0] * 10) / 10 + 0, Math.round(p[1] * 10) / 10 + 0]);
}

// Pieces, like a toy track set, laid one after another from the start.
export const PIECES = {
  straight: { len: 80, turn: 0 },
  long: { len: 160, turn: 0 },
  left: { len: 70, turn: -Math.PI / 2 },
  right: { len: 70, turn: Math.PI / 2 },
  gentleL: { len: 80, turn: -Math.PI / 4 },
  gentleR: { len: 80, turn: Math.PI / 4 },
  hairpinL: { len: 70, turn: -Math.PI },
  hairpinR: { len: 70, turn: Math.PI },
  chicane: { len: 90, turn: 0, wiggle: true },
};

// the open path a list of pieces makes, from (x, y) heading `dir` (radians, 0 = east)
export function piecesPath(list, x = -200, y = 150, dir = 0) {
  const out = [[x, y]];
  for (const id of list) {
    const p = PIECES[id];
    if (!p) continue;
    const n = Math.max(4, Math.round(p.len / 6));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      let d = dir + p.turn * (i - 0.5) / n;
      if (p.wiggle) d = dir + Math.sin(t * Math.PI * 2) * 0.9;
      x += Math.cos(d) * p.len / n;
      y += Math.sin(d) * p.len / n;
      out.push([x, y]);
    }
    dir += p.turn;
  }
  return { pts: out, x, y, dir };
}

export function piecesToControls(list) {
  const { pts } = piecesPath(list);
  if (pts.length < 6) return null;
  const c = simplify(resample(pts, 3, false), 1.5);
  const f = c[0], l = c[c.length - 1];
  if (c.length > 3 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 20) c.pop();
  return c.length >= 3 ? fitToPlot(c, 260) : null;
}

// ---- the built track -------------------------------------------------------

// ---- how smooth the road is ---------------------------------------------------------------------
// A hand does not draw a clean line. The track keeps what was drawn (its control points) and a
// level, track.smooth, that says how much of the hand's wobble the road keeps:
//   0 (or absent)  as drawn
//   1              smooth: the tremble goes (bumps up to a car's width)
//   2              smoother: wiggles go too; bends flow into one another
//   3              straight lines between the corners, joined by short bends
// It is applied here, on the way from the control points to the road, so it can be changed at any
// time and changed back; the drawing itself is never altered.
export const SMOOTH_LEVELS = 4;
const BUMP = [0, 10, 18];          // m: at levels 1 and 2, what sticks out of the line by less than this goes
// pts: the centre line at even steps. closed: a loop (else an open run, whose ends stay where they are)
export function smoothed(pts, level, closed) {
  level = level | 0;
  const n = pts.length;
  if (level <= 0 || n < 8) return pts;
  if (level >= 3) {
    if (closed) {
      const c = straightCorners([...pts, pts[0]]);
      const cc = c && c.length >= 3 ? chamfer(c) : null;
      return cc && cc.length >= 3 ? resample(catmull(cc, 10), STEP) : pts;
    }
    const part = straightPart(pts);
    return part.length >= 2 ? resample(catmullOpen(part, 10), STEP, false) : pts;
  }
  // The line through fewer points: only those that stand out of it by more than a bump (the corners,
  // the tops of real bends) are kept, and a smooth curve is drawn through them. A corner stays where
  // it is; the wobble between corners goes.
  if (closed) {
    // (a loop has no ends for the line to run between: it is taken as two halves)
    const m = n >> 1, c = densify([...simplify(pts.slice(0, m + 1), BUMP[level]).slice(0, -1), ...simplify([...pts.slice(m), pts[0]], BUMP[level])], 110);
    c.pop();
    return c.length >= 4 ? resample(catmull(c, 10), STEP) : pts;
  }
  const c = densify(simplify(pts, BUMP[level]), 110);
  return c.length >= 2 ? resample(catmullOpen(c, 10), STEP, false) : pts;
}

// Smooth the loop until no corner is tighter than MIN_RADIUS (a few hundred
// cheap passes at most; points with gentle curvature are left alone).
function relax(pts, minR) {
  const maxK = 1 / minR;
  let n = pts.length;
  let x0 = new Float64Array(n), y0 = new Float64Array(n);
  let x1 = new Float64Array(n), y1 = new Float64Array(n);
  for (let i = 0; i < n; i++) { x0[i] = pts[i][0]; y0[i] = pts[i][1]; }
  for (let pass = 0; pass < 400; pass++) {
    let worst = 0;
    for (let i = 0; i < n; i++) {
      const a = i === 0 ? n - 1 : i - 1, c = i + 1 === n ? 0 : i + 1;
      const ax = x0[a], ay = y0[a], bx = x0[i], by = y0[i], cx = x0[c], cy = y0[c];
      const k = curvature3xy(ax, ay, bx, by, cx, cy);
      const ak = k < 0 ? -k : k;
      if (ak > maxK) {
        if (ak > worst) worst = ak;
        x1[i] = bx + ((ax + cx) * 0.5 - bx) * 0.5;
        y1[i] = by + ((ay + cy) * 0.5 - by) * 0.5;
      } else {
        x1[i] = bx; y1[i] = by;
      }
    }
    const tx = x0; x0 = x1; x1 = tx;
    const ty = y0; y0 = y1; y1 = ty;
    if (!worst) break;
    if (pass % 8 === 7) {
      const tmp = new Array(n);
      for (let i = 0; i < n; i++) tmp[i] = [x0[i], y0[i]];
      const res = resample(tmp, STEP);
      n = res.length;
      if (x0.length !== n) {
        x0 = new Float64Array(n); y0 = new Float64Array(n);
        x1 = new Float64Array(n); y1 = new Float64Array(n);
      }
      for (let i = 0; i < n; i++) { x0[i] = res[i][0]; y0[i] = res[i][1]; }
    }
  }
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = [x0[i], y0[i]];
  return out;
}

// The road's heights round the lap, made to bend gently: no steeper than `fall` from one sample to
// the next, no crest sharper than CREST_R, no dip sharper than DIP_R, and otherwise as close to what
// it was as it can be, over the whole lap at once: a notch is part filled and its edges part cut, a
// point is rounded off, where pushing only one way would leave a kink beside whatever it mended.
// A road that keeps the limits already is left exactly as it is.
// (After citymaker's solve_profile: a least-squares fit under limits on the differences, by the
// alternating direction method of multipliers. Each round solves one system for the heights and then
// clamps the climbs and the bends. Here the road is a loop and every height counts alike, so that
// system is the same all the way round and solving it is one short weighted sum per height.)
const COS = Float64Array.from({ length: 512 }, (_, m) => Math.cos((2 * Math.PI * m) / 512)), GREEN = new Map();
function green(rho) {
  let g = GREEN.get(rho);
  if (g) return g;
  const M = 512, inv = new Float64Array(M), out = [];
  for (let m = 0; m < M; m++) { const c = 2 - 2 * COS[m]; inv[m] = 1 / (1 + rho * c + rho * c * c); }
  for (let k = 0; k <= M / 2; k++) {
    let v = 0;
    for (let m = 0; m < M; m++) v += COS[(m * k) % M] * inv[m];
    out.push(v / M);
    if (k > 6 && Math.abs(out[k]) + Math.abs(out[k - 1]) + Math.abs(out[k - 2]) < 1e-8 * out[0]) break;
  }
  GREEN.set(rho, g = Float64Array.from(out));
  return g;
}
export function easeProfile(h, fall) {
  const n = h.length, crest = (STEP * STEP) / CREST_R, dip = (STEP * STEP) / DIP_R;
  const at = (i) => (i + n) % n;
  let rough = false;
  for (let i = 0; i < n && !rough; i++) {
    const b = h[at(i - 1)] - 2 * h[i] + h[at(i + 1)];
    rough = b < -crest - 1e-5 || b > dip + 1e-5 || Math.abs(h[at(i + 1)] - h[i]) > fall + 1e-5;
  }
  if (!rough || n < 8) return h;
  const z = Float64Array.from(h), rhs = new Float64Array(n);
  const a = new Float64Array(n), b = new Float64Array(n), u = new Float64Array(n), v = new Float64Array(n);
  for (let i = 0; i < n; i++) { a[i] = clamp(z[at(i + 1)] - z[i], -fall, fall); b[i] = clamp(z[at(i - 1)] - 2 * z[i] + z[at(i + 1)], -crest, dip); }
  // (RLX: a little of where a clamped difference was is mixed in, which brings the rounds to rest sooner)
  const RLX = 1.6, TOL = 5e-4;
  let rho = 8, g = green(rho), ring = null;
  for (let round = 0; round < 240; round++) {
    // (the sums are taken from a copy of the lap with its ends repeated, so that none has to wrap)
    const taps = g.length - 1;
    if (!ring || ring.length !== n + 2 * taps) ring = new Float64Array(n + 2 * taps);
    for (let i = 0; i < n; i++) {
      const p = i ? i - 1 : n - 1, q = i + 1 < n ? i + 1 : 0;
      rhs[i] = h[i] + rho * ((a[p] - u[p]) - (a[i] - u[i]) + (b[p] - v[p]) - 2 * (b[i] - v[i]) + (b[q] - v[q]));
    }
    if (taps <= n) {
      ring.set(rhs, taps);
      for (let k = 0; k < taps; k++) {
        ring[k] = rhs[n - taps + k];
        ring[n + taps + k] = rhs[k];
      }
    } else {
      for (let j = 0; j < ring.length; j++) ring[j] = rhs[(((j - taps) % n) + n) % n];
    }
    for (let i = 0; i < n; i++) {
      const c = i + taps;
      let sum = g[0] * ring[c];
      for (let k = 1; k <= taps; k++) sum += g[k] * (ring[c + k] + ring[c - k]);
      z[i] = sum > -1e-9 && sum < 1e-9 ? 0 : sum;   // (far from any hill the sums die away to numbers too small to reckon with quickly)
    }
    let apart = 0, settled = 0;
    for (let i = 0; i < n; i++) {
      const zp = z[i ? i - 1 : n - 1], zq = z[i + 1 < n ? i + 1 : 0];
      const d = RLX * (zq - z[i]) + (1 - RLX) * a[i], ca = d + u[i] < -fall ? -fall : d + u[i] > fall ? fall : d + u[i];
      settled = Math.max(settled, Math.abs(ca - a[i])); a[i] = ca; u[i] += d - ca; apart = Math.max(apart, Math.abs(zq - z[i] - ca));
      const e = RLX * (zp - 2 * z[i] + zq) + (1 - RLX) * b[i], cb = e + v[i] < -crest ? -crest : e + v[i] > dip ? dip : e + v[i];
      settled = Math.max(settled, Math.abs(cb - b[i])); b[i] = cb; v[i] += e - cb; apart = Math.max(apart, Math.abs(zp - 2 * z[i] + zq - cb));
    }
    if (round > 4 && apart < TOL && settled < TOL) break;
    // the weight that ties the heights to their clamped differences: heavier where the limits are
    // kept worse than the heights have settled, lighter the other way about
    if (round % 8 === 7) {
      const change = apart > 10 * settled && rho < 128 ? 2 : settled > 10 * apart && rho > 0.5 ? 0.5 : 1;
      if (change !== 1) { rho *= change; g = green(rho); for (let i = 0; i < n; i++) { u[i] /= change; v[i] /= change; } }
    }
  }
  for (let i = 0; i < n; i++) h[i] = z[i];
  return h;
}

export function curvature3xy(ax, ay, bx, by, cx, cy) {
  const abx = bx - ax, aby = by - ay, bcx = cx - bx, bcy = cy - by;
  const acx = cx - ax, acy = cy - ay;
  const cross = abx * bcy - aby * bcx;
  const den2 = (abx * abx + aby * aby) * (bcx * bcx + bcy * bcy) * (acx * acx + acy * acy);
  if (den2 < 1e-18) return 0;
  return (2 * cross) / Math.sqrt(den2);
}

// signed curvature through three points (1/m, positive = turning right in plot coords with y south... sign only matters relatively)
export function curvature3(a, b, c) {
  return curvature3xy(a[0], a[1], b[0], b[1], c[0], c[1]);
}

function smoothArr(arr, passes, closed = true) {
  const n = arr.length;
  let a = Float32Array.from(arr);
  if (n < 2 || passes <= 0) return a;
  let b = new Float32Array(n);
  const last = n - 1;
  for (let p = 0; p < passes; p++) {
    b[0] = ((closed ? a[last] : a[0]) + 2 * a[0] + a[1]) * 0.25;
    for (let i = 1; i < last; i++) b[i] = (a[i - 1] + 2 * a[i] + a[i + 1]) * 0.25;
    b[last] = (a[last - 1] + 2 * a[last] + (closed ? a[0] : a[last])) * 0.25;
    const t = a; a = b; b = t;
  }
  return a;
}

// circuit.track → the built track (or null when there is no loop yet)
export function build(track, opts = {}) {
  const ctrl = track && track.pts;
  // (a road still being laid, its ends not yet joined, is not a track yet: the editor shows it)
  if (!ctrl || ctrl.length < 3 || track.open) return null;
  const width = clamp(track.width || DEFAULT_WIDTH, 10, 22);
  let pts = catmull(ctrl, 10);
  pts = resample(pts, STEP);
  pts = smoothed(pts, track.smooth, true);
  pts = relax(pts, MIN_RADIUS + width * 0.25);
  pts = resampleLoop(pts, STEP);
  // run clockwise on screen (y south: positive signed area in x/y means clockwise when drawn with y down)
  if (signedArea(pts) < 0 && !track.reverse) pts.reverse();
  else if (signedArea(pts) > 0 && track.reverse) pts.reverse();
  const n = pts.length;
  if (n < 12) return null;

  const x = new Float32Array(n), y = new Float32Array(n);
  for (let i = 0; i < n; i++) { x[i] = pts[i][0]; y[i] = pts[i][1]; }
  const tx = new Float32Array(n), ty = new Float32Array(n), nx = new Float32Array(n), ny = new Float32Array(n);
  const s = new Float32Array(n), k = new Float32Array(n), ds = new Float32Array(n);
  let L = 0;
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    let dx = x[b] - x[a], dy = y[b] - y[a];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    tx[i] = dx; ty[i] = dy;
    // normal points to the right of travel (x east, y south: right of (dx,dy) is (-dy, dx))
    nx[i] = -dy; ny[i] = dx;
    s[i] = L;
    ds[i] = Math.hypot(x[b] - x[i], y[b] - y[i]) || STEP;
    L += ds[i];
    k[i] = curvature3(pts[a], pts[i], pts[b]);
  }
  const ks = smoothArr(k, 6);

  // ---- crossings → bridges
  const crossings = [];
  const minX = new Float32Array(n), maxX = new Float32Array(n);
  const minY = new Float32Array(n), maxY = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i + 1 < n ? i + 1 : 0;
    const x0 = x[i], x1 = x[j], y0 = y[i], y1 = y[j];
    minX[i] = x0 < x1 ? x0 : x1; maxX[i] = x0 > x1 ? x0 : x1;
    minY[i] = y0 < y1 ? y0 : y1; maxY[i] = y0 > y1 ? y0 : y1;
  }
  for (let i = 0; i < n; i++) {
    const ax0 = minX[i], ax1 = maxX[i], ay0 = minY[i], ay1 = maxY[i];
    const a = pts[i], b = pts[i + 1 < n ? i + 1 : 0];
    const jEnd = i === 0 ? n - 6 : n;
    for (let j = i + 6; j < jEnd; j++) {
      if (ax1 < minX[j] || maxX[j] < ax0 || ay1 < minY[j] || maxY[j] < ay0) continue;
      const c = pts[j], d = pts[j + 1 < n ? j + 1 : 0];
      const t = segIntersect(a, b, c, d);
      if (t !== null) {
        // the later piece of road goes over (keep crossings well apart along the loop)
        crossings.push({ under: i, over: j, x: lerp(a[0], b[0], t), y: lerp(a[1], b[1], t) });
      }
    }
  }
  // ---- the road's height: hills first, then every crossing lifted clear of what it goes over
  // hills from track.hills ([u, height] pairs along the lap). They add up where they overlap: a pile
  // of hills is a higher hill. The sum is held to what a road can be: no higher than about HILL_MAX
  // (it levels off towards that, so the top stays round), and no steeper than HILL_GRADE. A pile
  // that would be steeper is made wider, not lower and not pointed: its flanks are filled out until
  // a road at that grade reaches the top, and their feet are rounded. (A dip is widened the same way.)
  const g = new Float32Array(n);
  if (Array.isArray(track.hills)) {
    for (const [u, hh] of track.hills) {
      const ci = Math.round(clamp(u, 0, 1) * n) % n, span = Math.round(120 / STEP);
      for (let o = -span; o <= span; o++) {
        const i = (ci + o + n) % n;
        g[i] += clamp(hh, -6, 12) * 0.5 * (1 + Math.cos((o / span) * Math.PI));
      }
    }
    const KNEE = HILL_MAX - 10, DEEP = HILL_MAX / 2 - 5, rise = HILL_GRADE * STEP;
    const up = new Float32Array(n), down = new Float32Array(n);
    let wide = false;
    for (let i = 0; i < n; i++) {
      const v = g[i];
      up[i] = v > KNEE ? KNEE + 10 * Math.tanh((v - KNEE) / 10) : Math.max(0, v);
      down[i] = v < -DEEP ? -DEEP - 5 * Math.tanh((-v - DEEP) / 5) : Math.min(0, v);
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 1; k <= 2 * n; k++) {
        const i = k % n, j = (k - 1) % n;
        if (up[i] < up[j] - rise) { up[i] = up[j] - rise; wide = true; }
        if (down[i] > down[j] + rise) { down[i] = down[j] + rise; wide = true; }
      }
      for (let k = 2 * n - 1; k >= 0; k--) {
        const i = k % n, j = (k + 1) % n;
        if (up[i] < up[j] - rise) { up[i] = up[j] - rise; wide = true; }
        if (down[i] > down[j] + rise) { down[i] = down[j] + rise; wide = true; }
      }
    }
    for (let i = 0; i < n; i++) g[i] = up[i] + down[i];
    // (only a pile that was widened is rounded: one hill on its own is exactly the hill it always was)
    if (wide) { const r = smoothArr(g, 6); for (let i = 0; i < n; i++) g[i] = r[i]; }
  }
  // how long each crossing's bridge is: as long as the road above is over the road below. (A
  // square crossing is over in a few metres; a shallow one runs above the other road for a long way,
  // and an earth bank there would bury it.)
  // (over, or so near that the bank down from the upper road would not fit beside the lower one)
  const near = width + 5 + BRIDGE_H / 0.8;
  for (const c of crossings) {
    let span = BRIDGE_SPAN;
    for (const dir of [-1, 1]) {
      for (let o = BRIDGE_SPAN + 1; o <= 45; o++) {
        const i = (c.over + dir * o + n * 2) % n;
        let close = false;
        for (let q = -50; q <= 50 && !close; q++) {
          const j = (c.under + q + n * 2) % n, apart = Math.min((i - j + n) % n, (j - i + n) % n);
          close = apart > 8 && Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) < near;
        }
        if (!close) break;
        span = Math.max(span, o);
      }
    }
    c.span = span; c.lift = 0;
  }
  // Each crossing lifts its upper road by what it needs to clear the lower one by BRIDGE_H (nothing,
  // if a hill already has it there; more than BRIDGE_H if the lower road is itself up on a hill or a
  // ramp). Flat over the bridge, then down in two arcs of one radius, a crest and then a dip (as
  // roads are built: the gentlest crest a ramp can have). The ramp grows with the square root of the
  // lift, which keeps that radius (~290 m): the wings press a car down harder than the crest lifts it.
  const ramp0 = Math.round(BRIDGE_RAMP / STEP) - BRIDGE_SPAN;
  const shape = (c, a) => {
    if (a <= c.span) return 1;
    const u = (a - c.span) / Math.max(6, Math.round(ramp0 * Math.sqrt(Math.max(c.lift, 2) / BRIDGE_H)));
    return u >= 1 ? 0 : u < 0.5 ? 1 - 2 * u * u : 2 * (1 - u) * (1 - u);
  };
  // Hills and ramps together stay drivable: where one runs into the other the lower road is brought
  // up (never the higher one down: a bridge keeps its height), so the whole climbs at ROAD_GRADE at most.
  const hs = new Float32Array(n);
  let lift = new Float32Array(n);
  const settle = () => {
    const sm = crossings.length ? smoothArr(lift, 3) : lift, fall = ROAD_GRADE * STEP;
    for (let i = 0; i < n; i++) hs[i] = g[i] + sm[i];
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i <= 2 * n; i++) hs[i % n] = Math.max(hs[i % n], hs[(i - 1) % n] - fall);
      for (let i = 2 * n - 1; i >= 0; i--) hs[i % n] = Math.max(hs[i % n], hs[(i + 1) % n] - fall);
    }
  };
  settle();
  // (the last rounds are on the road as it is once its bends are eased: if that took a little off a
  // bridge, or put a little under one, the bridge is lifted by as much)
  let eased = false;
  for (let round = 0; round < 9 && crossings.length; round++) {
    let changed = false;
    for (const c of crossings) {
      let below = -Infinity, above = Infinity;
      for (let o = -3; o <= 3; o++) {
        const iu = (c.under + o + n) % n, io = (c.over + o + n) % n;
        below = Math.max(below, hs[iu]); above = Math.min(above, hs[io]);
      }
      // (what it still lacks, on top of what it has)
      const need = clamp(c.lift + below + BRIDGE_H - above, 0, BRIDGE_H * 3);
      if (need > c.lift + 0.02) { c.lift = need; changed = true; }
    }
    if (!changed && eased) break;
    if (!changed) { easeProfile(hs, ROAD_GRADE * STEP); eased = true; continue; }
    lift = new Float32Array(n);
    for (const c of crossings) {
      if (c.lift <= 0) continue;
      const rampLen = Math.max(6, Math.round(ramp0 * Math.sqrt(Math.max(c.lift, 2) / BRIDGE_H)));
      const maxO = Math.min(n >> 1, c.span + rampLen - 1);
      for (let o = -maxO; o <= maxO; o++) {
        const ao = o < 0 ? -o : o;
        let sh = 1;
        if (ao > c.span) {
          const u = (ao - c.span) / rampLen;
          sh = u < 0.5 ? 1 - 2 * u * u : 2 * (1 - u) * (1 - u);
        }
        let i = c.over + o;
        if (i < 0) i += n; else if (i >= n) i -= n;
        const v = c.lift * sh;
        if (v > lift[i]) lift[i] = v;
      }
    }
    settle(); eased = false;
  }
  if (!eased) easeProfile(hs, ROAD_GRADE * STEP);

  // the road is cambered into its corners, as race tracks are (at most ~3°)
  const bank0 = new Float32Array(n);
  for (let i = 0; i < n; i++) bank0[i] = clamp(ks[i] * 4, -0.14, 0.14);
  // (eased in and out over some 30 m, as a real track's banking is: no lip for a car to take off from)
  const bank = smoothArr(bank0, 40);

  // ---- the start line: the middle of the longest window of near-straight road
  const straight = new Uint8Array(n);
  for (let i = 0; i < n; i++) straight[i] = Math.abs(ks[i]) < 1 / 160 && hs[i] < 0.5 ? 1 : 0;
  // (not under a bridge: no grid and no pit wall between its pillars)
  for (const c of crossings) for (let o = -c.span - 6; o <= c.span + 6; o++) straight[(c.under + o + n * 2) % n] = 0;
  let best = 0, bestAt = 0, run = 0;
  for (let i = 0; i < 2 * n; i++) {
    if (straight[i % n]) { run++; if (run > best && run <= n) { best = run; bestAt = i % n; } } else run = 0;
  }
  const straightLen = best * STEP;
  // pit lane along that straight, on the inside, unless the circuit places its pit box
  let pitCentre = (bestAt - Math.floor(best / 2) + n) % n;
  if (opts.pitU != null && Number.isFinite(opts.pitU)) pitCentre = Math.round(clamp(opts.pitU, 0, 0.9999) * n) % n;
  // start line a bit after the middle of the straight, so the grid sits on it
  let start = (bestAt - Math.floor(best * 0.25) + n) % n;
  if (opts.startU != null && Number.isFinite(opts.startU)) start = Math.round(clamp(opts.startU, 0, 0.9999) * n) % n;

  const area = signedArea(pts);
  const insideSide = area > 0 ? 1 : -1; // +1: inside is to the right (+normal)
  const pitSide = track.pitSide === 'out' ? -insideSide : insideSide;
  // (its length: the child's own when the pit lane was drawn, with room for the way in, the boxes and the
  // way out, and well short of half a lap)
  const pitLen = Number.isFinite(+opts.pitLen) && +opts.pitLen > 0 ? clamp(+opts.pitLen / 2, 60, Math.max(60, L * 0.22)) : Math.min(Math.max(straightLen * 0.45, 90), 220);
  const pitHalf = Math.round(pitLen / STEP);

  const turn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const b = i + 1 < n ? i + 1 : 0;
    turn[i] = Math.asin(clamp(nx[i] * ny[b] - ny[i] * nx[b], -1, 1));
  }
  const pitRangeCached = { entry: ((pitCentre - pitHalf) % n + n) % n, exit: ((pitCentre + pitHalf) % n + n) % n, centre: pitCentre };

  const built = {
    n, x, y, tx, ty, nx, ny, s, ds, k: ks, h: hs, bank, turn, length: L, width, crossings, embank: embankOf(n, crossings),
    start, pit: { centre: pitCentre, half: pitHalf, side: pitSide, offset: width / 2 + 9, speed: 22 },
    insideSide, straightLen, _pitRange: pitRangeCached, _grid: null,
  };
  return built;
}

// ---- queries on a built track ----------------------------------------------

// index helpers
export function wrap(T, i) {
  const n = T.n;
  if (i >= 0) return i < n ? i : i < n + n ? i - n : i % n;
  return i >= -n ? i + n : ((i % n) + n) % n;
}

// ---- the ground the cars drive on ----------------------------------------------------------------
// The road leans into corners: it pivots on the inside edge (which stays where
// a flat road would be, so it never sinks into the ground) and the outside edge
// rises. A raised road (a hill, a bridge's ramp) stands on an earth bank: a
// flat shoulder, then a slope back down to the ground. Only the span right over
// a crossing is a real bridge: rails along it, nothing beside it, clear beneath.
// The cars ride this surface; world.js draws it.
export const BANK_TILT = 0.35;    // the road's slope across, per unit of bank
export const SLOPE = 5;           // m: the shortest slope down from a raised edge
export const SHOULDER = 2.5;      // m of flat beside the road before the bank falls away
export const EMBANK = 0.5;        // the earth bank's steepness (rise over run)
export const RAIL = 2.6;          // m of deck beside the road on a bridge: room for a kerb, then the rail
export const PARAPET = 0.5;       // m: how thick that rail is (it stands on the deck's outer edge)

function embankOf(n, crossings) {
  const e = new Uint8Array(n).fill(1);
  for (const c of crossings) for (let o = -c.span; o <= c.span; o++) e[(c.over + o + n * 2) % n] = 0;
  return e;
}
// the road's lean: how much higher than its centre's height a point across it is
function tilt(T, i, lat) {
  const b = T.bank[i], half = T.width / 2;
  return Math.max(0, BANK_TILT * (Math.abs(b) * half - b * clamp(lat, -half, half)));
}
// is this sample a real bridge (no ground beside it at its height)?
export const isSpan = (T, i) => !T.embank[i] && T.h[i] > 0.4;
// the height of the surface at a sample, lat metres across (from the road's centre line)
export function surfaceH(T, i, lat) {
  const half = T.width / 2, a = Math.abs(lat);
  if (a <= half) return T.h[i] + tilt(T, i, lat);
  const edge = T.h[i] + tilt(T, i, Math.sign(lat) * half);
  if (isSpan(T, i)) return a <= half + RAIL ? edge : 0;
  if (a <= half + SHOULDER) return edge;
  // (rounded at its top and its foot, as earthworks are: a half-cosine, at most ~EMBANK·1.1 steep)
  const t = (a - half - SHOULDER) / bankRun(edge);
  return t >= 1 ? 0 : edge * (0.5 + 0.5 * Math.cos(t * Math.PI));
}
const bankRun = (edge) => Math.max(SLOPE, (Math.abs(edge) / EMBANK) * 1.7);
// how far out from the centre line the surface reaches before it is the plain ground
export function surfaceReach(T, i) {
  const half = T.width / 2;
  if (isSpan(T, i)) return half + RAIL;
  const edge = T.h[i] + Math.max(tilt(T, i, half), tilt(T, i, -half));
  return half + SHOULDER + bankRun(edge);
}
// the surface above a flat road's height (what the road's own drawing adds)
export const bankLift = (T, i, lat) => surfaceH(T, i, lat) - T.h[i];
export const uToIndex = (T, u) => wrap(T, Math.round(u * T.n));
export const indexToU = (T, i) => wrap(T, i) / T.n;

// ---- the road's own frame ---------------------------------------------------------------------------
// Between two samples the centre line is the chord, and the road's normal turns evenly from one
// sample's to the next's. A point is (i + t, lat): along that chord, then lat along the normal there.
// pointAt and nearest are each other's inverse in this frame, so a car's lateral position has no
// jumps where samples meet, on the inside or the outside of a corner.

// the normal (unit) at sample position i + t
function normalAt(T, a, b, t) {
  const nx = lerp(T.nx[a], T.nx[b], t), ny = lerp(T.ny[a], T.ny[b], t), l = Math.hypot(nx, ny) || 1;
  return [nx / l, ny / l];
}
// the centre line's height at i + t: a smooth curve through the samples (its slope has no steps,
// which the cars' suspension would feel at speed)
export function heightAt(T, i, t) {
  const a = wrap(T, i), b = wrap(T, i + 1), p = T.h[wrap(T, i - 1)], q = T.h[wrap(T, i + 2)], h0 = T.h[a], h1 = T.h[b];
  return h0 + 0.5 * t * (h1 - p + t * (2 * p - 5 * h0 + 4 * h1 - q + t * (3 * (h0 - h1) + q - p)));
}

// lazy coarse spatial grid for fast exact unhinted nearest() queries
const GRID_CELL = 24;
function ensureGrid(T) {
  if (T._grid) return T._grid;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const x = T.x, y = T.y, n = T.n;
  for (let i = 0; i < n; i++) {
    if (x[i] < minX) minX = x[i]; if (x[i] > maxX) maxX = x[i];
    if (y[i] < minY) minY = y[i]; if (y[i] > maxY) maxY = y[i];
  }
  const gw = Math.max(1, Math.floor((maxX - minX) / GRID_CELL) + 1);
  const gh = Math.max(1, Math.floor((maxY - minY) / GRID_CELL) + 1);
  const cells = new Array(gw * gh);
  for (let i = 0; i < n; i++) {
    const gx = Math.floor((x[i] - minX) / GRID_CELL);
    const gy = Math.floor((y[i] - minY) / GRID_CELL);
    const k = gy * gw + gx;
    const arr = cells[k];
    if (arr) arr.push(i); else cells[k] = [i];
  }
  return (T._grid = { minX, minY, gw, gh, cells });
}

// (px, py) in the road's frame; search only around `hint` (±win samples) when given,
// so a car on a bridge stays on its own piece of road
export function nearest(T, px, py, hint = -1, win = 40, out = null) {
  const n = T.n, tx = T.x, ty = T.y;
  let best = Infinity, bi = 0;
  if (hint < 0) {
    const G = ensureGrid(T);
    const cx = Math.floor((px - G.minX) / GRID_CELL);
    const cy = Math.floor((py - G.minY) / GRID_CELL);
    const cells = G.cells, gw = G.gw, gh = G.gh;
    let found = false;
    // Check expanding square rings around (cx, cy). Any point outside ring R is at least
    // (R - 1) * GRID_CELL away from any point inside cell (cx, cy), guaranteeing exactness.
    for (let R = 0; R <= 4; R++) {
      const x0 = Math.max(0, cx - R), x1 = Math.min(gw - 1, cx + R);
      const y0 = Math.max(0, cy - R), y1 = Math.min(gh - 1, cy + R);
      for (let gy = y0; gy <= y1; gy++) {
        const row = gy * gw;
        for (let gx = x0; gx <= x1; gx++) {
          if (R > 0 && gx > cx - R && gx < cx + R && gy > cy - R && gy < cy + R) continue;
          const arr = cells[row + gx];
          if (!arr) continue;
          for (let k = 0; k < arr.length; k++) {
            const i = arr[k], dx = tx[i] - px, dy = ty[i] - py, d = dx * dx + dy * dy;
            if (d < best || (d === best && i < bi)) { best = d; bi = i; }
          }
        }
      }
      if (best < Infinity && R >= 1) {
        const dxMin = cx < 0 ? (G.minX - px) : cx >= gw ? (px - (G.minX + gw * GRID_CELL)) : 0;
        const dyMin = cy < 0 ? (G.minY - py) : cy >= gh ? (py - (G.minY + gh * GRID_CELL)) : 0;
        // safe lower bound on distance to any cell outside ring R
        const safe = R * GRID_CELL - Math.max(
          Math.max(0, px - (G.minX + cx * GRID_CELL)),
          Math.max(0, (G.minX + (cx + 1) * GRID_CELL) - px),
          Math.max(0, py - (G.minY + cy * GRID_CELL)),
          Math.max(0, (G.minY + (cy + 1) * GRID_CELL) - py),
        );
        if (dxMin === 0 && dyMin === 0 && safe > 0 && best < safe * safe) { found = true; break; }
      }
    }
    if (!found) {
      best = Infinity; bi = 0;
      for (let i = 0; i < n; i++) {
        const dx = tx[i] - px, dy = ty[i] - py, d = dx * dx + dy * dy;
        if (d < best) { best = d; bi = i; }
      }
    }
  } else {
    let i = wrap(T, hint - win);
    const count = 2 * win + 1;
    for (let c = 0; c < count; c++) {
      const dx = tx[i] - px, dy = ty[i] - py, d = dx * dx + dy * dy;
      if (d < best) { best = d; bi = i; }
      if (++i === n) i = 0;
    }
  }
  // start on the chord before or after the nearest sample, whichever the point projects onto
  let a = bi, t = 0;
  {
    const b = bi + 1 < n ? bi + 1 : 0, dx = tx[b] - tx[bi], dy = ty[b] - ty[bi];
    const u = ((px - tx[bi]) * dx + (py - ty[bi]) * dy) / (dx * dx + dy * dy || 1);
    if (u < 0) { a = bi > 0 ? bi - 1 : n - 1; t = 1; } else t = u < 1 ? u : 1;
  }
  // Newton: the t at which the point lies on the normal (it moves on to the next chord if need be)
  let lat = 0;
  const tnx = T.nx, tny = T.ny, tds = T.ds, tturn = T.turn;
  for (let it = 0; it < 6; it++) {
    const b = a + 1 < n ? a + 1 : 0, L = tds[a];
    const nxa = tnx[a], nya = tny[a];
    let nx = nxa + (tnx[b] - nxa) * t, ny = nya + (tny[b] - nya) * t;
    const nl = Math.sqrt(nx * nx + ny * ny) || 1;
    nx /= nl; ny /= nl;
    const rx = px - (tx[a] + (tx[b] - tx[a]) * t), ry = py - (ty[a] + (ty[b] - ty[a]) * t);
    lat = rx * nx + ry * ny;
    const f = rx * ny - ry * nx;                                          // along the tangent (ny, -nx)
    if (f > -1e-4 && f < 1e-4) break;
    const turn = tturn ? tturn[a] : Math.asin(clamp(nxa * tny[b] - nya * tnx[b], -1, 1));
    const denom = L - lat * turn;
    t += f / (denom > L * 0.3 ? denom : L * 0.3);
    if (t < 0) { a = a > 0 ? a - 1 : n - 1; const nt = t * (L / tds[a]) + 1; t = nt > 0 ? nt : 0; }
    else if (t > 1) { const nt = (t - 1) * (L / tds[b]); t = nt < 1 ? nt : 1; a = b; }
  }
  const dist = (T.s[a] + t * tds[a]) % T.length;
  const d = lat < 0 ? -lat : lat;
  if (out) { out.i = a; out.t = t; out.lat = lat; out.dist = dist; out.d = d; return out; }
  return { i: a, t, lat, dist, d };
}

// a point on the track at sample-index position f (fractional), lateral offset lat (XY only, zero-alloc)
export function pointXY(T, f, lat, out) {
  const i = Math.floor(f), t = f - i;
  const a = wrap(T, i), b = a + 1 < T.n ? a + 1 : 0;
  let nx = T.nx[a] + (T.nx[b] - T.nx[a]) * t, ny = T.ny[a] + (T.ny[b] - T.ny[a]) * t;
  const l = Math.sqrt(nx * nx + ny * ny) || 1;
  nx /= l; ny /= l;
  out.x = T.x[a] + (T.x[b] - T.x[a]) * t + nx * lat;
  out.y = T.y[a] + (T.y[b] - T.y[a]) * t + ny * lat;
  return out;
}

// a point on the track at sample-index position f (fractional), lateral offset lat
export function pointAt(T, f, lat = 0) {
  const i = Math.floor(f), t = f - i;
  const a = wrap(T, i), b = a + 1 < T.n ? a + 1 : 0;
  let nx = T.nx[a] + (T.nx[b] - T.nx[a]) * t, ny = T.ny[a] + (T.ny[b] - T.ny[a]) * t;
  const l = Math.sqrt(nx * nx + ny * ny) || 1;
  nx /= l; ny /= l;
  return { x: T.x[a] + (T.x[b] - T.x[a]) * t + nx * lat, y: T.y[a] + (T.y[b] - T.y[a]) * t + ny * lat, h: heightAt(T, a, t), tx: ny, ty: -nx };
}

// distance along the lap from sample a forward to sample b (0..length)
export function ahead(T, a, b) {
  const d = T.s[wrap(T, b)] - T.s[wrap(T, a)];
  return d < 0 ? d + T.length : d;
}

// The pits, across the lane (metres from the middle of the fast lane, away from the road) and along it:
// the fast lane is `lane` to each side; beside it the working lane, where each car has a box of its own
// (`box`: its middle) in front of its garage (`front`: the doors, `depth`: how far back the building goes);
// `ramp`: the way in and the way out; a garage is `bay` samples wide.
export const PITS = { lane: 3.5, box: 5.4, front: 10.4, depth: 9, height: 4.3, ramp: 40, bay: 3 };
// The garages, from the way in: [{ k (samples from the entry to where it begins), f (the sample its middle is
// at, with a fraction), into (metres from the entry to its middle: where its car stops) }]. Three at least.
export function pitBays(T) {
  if (!T || !T.pit) return [];
  if (T.pit.bays) return T.pit.bays;
  const pr = pitRange(T), n = T.pit.half * 2, ramp = Math.round(PITS.ramp / STEP), flat = n - 2 * ramp;
  const count = Math.floor(flat / PITS.bay), k0 = ramp + Math.floor((flat - count * PITS.bay) / 2), bays = [];
  for (let b = 0; b < count; b++) {
    const k = k0 + b * PITS.bay, f = wrap(T, pr.entry + k) + PITS.bay / 2;
    const a = wrap(T, pr.entry + k + Math.floor(PITS.bay / 2)), into = ahead(T, pr.entry, a) + (PITS.bay / 2 - Math.floor(PITS.bay / 2)) * STEP;
    bays.push({ k, f: f >= T.n ? f - T.n : f, into });
  }
  Object.defineProperty(T.pit, 'bays', { value: bays, enumerable: false });
  return bays;
}
// How far across into the working lane a car is `d` metres before its stop (d < 0: after it, on its way
// out): 0 in the fast lane, 1 in its box. The boxes are a garage apart and the next one may be at work: a
// car turns in late, behind the jack at the nose of the car before its box, and is straight for the last
// metre; and it turns out early, across the front of its own crew and clear of the tail in the box ahead.
export function pitSwing(d) { const t = d >= 0 ? clamp((d - 1) / 9, 0, 1) : clamp((-d - 2) / 8, 0, 1); return 1 - t * t * (3 - 2 * t); }

// is sample i on the pit straight (between pit entry and exit)?
export function pitRange(T) {
  if (T._pitRange) return T._pitRange;
  const { centre, half } = T.pit;
  return (T._pitRange = { entry: wrap(T, centre - half), exit: wrap(T, centre + half), centre });
}

// the grid: slot k (0 = pole) → { f (sample position), lat }
export function gridSlot(T, k) {
  const row = Math.floor(k / 2), side = k % 2 ? 1 : -1;
  const back = 10 + row * 9 + (k % 2) * 4.5;
  return { f: wrap(T, T.start - Math.round(back / STEP)), lat: side * T.width * 0.24 };
}
