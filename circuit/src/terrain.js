// The ground: one height for every point of the plot, made from the track and the painted water.
// The world draws it and the cars stand on it, so they cannot disagree.
//
// It starts flat. Every piece of raised road brings its shoulder and its earth bank; where banks
// overlap the higher one shows. Then no piece of road is ever buried or overhung by another's bank:
// beside each road the ground can be no higher than that road's own edge, rising away from it only
// as a cutting does, and under each road it lies a little below the surface (the road is drawn above
// it, so the two never fight for the same pixels). A bridge has clear air beneath it.
// Painted water is gathered into bodies of touching cells. Each body is flat, at the level of the
// lowest ground it covers; the ground under it is dug out to a bed. A bank that runs into a lake
// goes down into it as a slope (SHORE: never a sheer pit beside a raised road), and the road goes
// on over the water on pillars.
import { PLOT, HALF, STEP, SHOULDER, RAIL, surfaceH, surfaceReach, isSpan, wrap, build } from './track.js?v=0a79d32.12142214';
import { GRID, GROUND, decodeGround } from './circuit.js?v=0a79d32.12142214';

export const CELL = 4;             // m between the ground's height points
export const BED_DROP = 0.3;       // m: the ground under a road lies this far below its surface
export const DECK_CLEAR = 1.2;     // m: and this far below a bridge's deck, at least
export const WATER_DROP = 0.15;    // m: a lake's surface below the lowest ground it covers
export const WATER_DEEP = 2.4;     // m: its bed below the surface, away from the shore
export const SHORE = 1;            // the steepest a bank goes down into a lake (rise over run)
export const WADE = 0.45;          // m: how deep a car's wheels go before the water carries it
const VERGE = 0.8;                 // m beside the road that still counts as under it
const CUT = 0.8;                   // a cutting's steepness (rise over run) beside a lower road
const CUT_REACH = 26;              // m: how far from a road its cutting can reach
const N = Math.round(PLOT / CELL) + 1;
const DRY = -1e9;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// T: a built track or null. ground: the painted cells (decodeGround) or null.
// → { N, C, h (the ground as drawn), wl (the water's level
//     at each point, DRY where there is none), lake (1 where water was painted, wet or not),
//     lakes: [{ level, cells }] }
export function terrainOf(T, ground) {
  const h = new Float32Array(N * N);
  let road = null;                 // for each point under a road on the ground: that road's sample
  if (T) {
    const half = T.width / 2;
    // each slice of road, from sample i to the next, in its own frame (along the chord, across it);
    // f(v, lat, a, u) for every height point within R of it
    const slices = (reachOf, f) => {
      for (let i = 0; i < T.n; i++) {
        const j = wrap(T, i + 1), R = reachOf(i, j);
        if (!(R > 0)) continue;
        const x0 = T.x[i], y0 = T.y[i], ds = Math.hypot(T.x[j] - x0, T.y[j] - y0) || STEP;
        const tx = (T.x[j] - x0) / ds, ty = (T.y[j] - y0) / ds, nx = -ty, ny = tx;
        // (slices fan out on the outside of a bend: each is widened there to meet its neighbours)
        const kk = Math.max(Math.abs(T.k[i]), Math.abs(T.k[j])), pad = 0.5 * ds * R * kk + 0.3;
        const ex = Math.abs(tx) * (ds / 2 + pad) + Math.abs(nx) * R, ey = Math.abs(ty) * (ds / 2 + pad) + Math.abs(ny) * R;
        const mx = x0 + tx * ds / 2 + HALF, my = y0 + ty * ds / 2 + HALF;
        const i0 = Math.max(0, Math.ceil((mx - ex) / CELL)), i1 = Math.min(N - 1, Math.floor((mx + ex) / CELL));
        const j0 = Math.max(0, Math.ceil((my - ey) / CELL)), j1 = Math.min(N - 1, Math.floor((my + ey) / CELL));
        for (let gj = j0; gj <= j1; gj++) for (let gi = i0; gi <= i1; gi++) {
          const rx = gi * CELL - HALF - x0, ry = gj * CELL - HALF - y0;
          const lat = rx * nx + ry * ny, a = lat < 0 ? -lat : lat;
          if (a > R) continue;
          const along = rx * tx + ry * ty, tol = 0.5 * ds * a * kk + 0.3;
          if (along < -tol || along > ds + tol) continue;
          f(gj * N + gi, lat, a, along <= 0 ? 0 : along >= ds ? 1 : along / ds, i, j);
        }
      }
    };
    road = new Int32Array(N * N).fill(-1);
    // (a bridge from pillar to pillar; the slice where it meets the ground is the abutment's earth)
    const bridge = (i, j) => isSpan(T, i) && isSpan(T, j);
    // 1. every raised piece of road brings its shoulder and bank: the highest shows
    slices((i, j) => {
      if (bridge(i, j)) return 0;
      const top = Math.max(T.h[i], T.h[j]) + Math.abs(T.bank[i]) * T.width + Math.abs(T.bank[j]) * T.width;
      return top > 0.01 ? Math.max(surfaceReach(T, i), surfaceReach(T, j)) : 0;
    }, (v, lat, a, u, i, j) => {
      const s = surfaceH(T, i, lat) * (1 - u) + surfaceH(T, j, lat) * u;
      if (s > h[v]) h[v] = s;
    });
    // 2. and none of it buries a road: under each road the ground lies just below it, beside it no
    //    higher than its edge, rising away from it only as a cutting does; clear air under a bridge
    slices((i, j) => half + (bridge(i, j) ? RAIL : SHOULDER + CUT_REACH), (v, lat, a, u, i, j) => {
      const now = h[v];
      if (bridge(i, j)) {
        const c = surfaceH(T, i, lat) * (1 - u) + surfaceH(T, j, lat) * u - DECK_CLEAR;
        if (c < now) h[v] = c;
        return;
      }
      if (a <= half + SHOULDER + 1) road[v] = i;                       // (what this road stands on)
      if (a <= half + VERGE) {
        const c = surfaceH(T, i, lat) * (1 - u) + surfaceH(T, j, lat) * u - BED_DROP;
        if (c < now) h[v] = c;
        return;
      }
      const l = (lat < 0 ? -1 : 1) * (half + SHOULDER);
      const c = surfaceH(T, i, l) * (1 - u) + surfaceH(T, j, l) * u + CUT * Math.max(0, a - half - SHOULDER);
      if (c < now) h[v] = c;
    });
  }

  // ---- water
  const wl = new Float32Array(N * N).fill(DRY), lake = new Uint8Array(N * N), lakes = [];
  // (water painted at a point of the plot?)
  const painted = (x, y) => ground[Math.min(GRID - 1, Math.max(0, Math.floor((y + HALF) / (PLOT / GRID)))) * GRID + Math.min(GRID - 1, Math.max(0, Math.floor((x + HALF) / (PLOT / GRID))))] === GROUND.water;
  if (ground) {
    // bodies: painted water cells that touch (corners count)
    const body = new Int16Array(GRID * GRID).fill(-1);
    for (let s = 0; s < GRID * GRID; s++) {
      if (ground[s] !== GROUND.water || body[s] >= 0) continue;
      const k = lakes.length, cells = [s], stack = [s];
      body[s] = k;
      while (stack.length) {
        const c = stack.pop(), ci = c % GRID, cj = (c - ci) / GRID;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const qi = ci + di, qj = cj + dj;
          if (qi < 0 || qj < 0 || qi >= GRID || qj >= GRID) continue;
          const q = qj * GRID + qi;
          if (ground[q] === GROUND.water && body[q] < 0) { body[q] = k; cells.push(q); stack.push(q); }
        }
      }
      lakes.push({ level: Infinity, cells });
    }
    if (lakes.length) {
      const GC = PLOT / GRID;
      let of = new Int16Array(N * N).fill(-1), m = new Float32Array(N * N);
      for (let gj = 0; gj < N; gj++) for (let gi = 0; gi < N; gi++) {
        const ci = Math.min(GRID - 1, Math.floor((gi * CELL) / GC)), cj = Math.min(GRID - 1, Math.floor((gj * CELL) / GC));
        const k = body[cj * GRID + ci], v = gj * N + gi;
        if (k < 0) continue;
        of[v] = k; m[v] = 1;
        if (h[v] < lakes[k].level) lakes[k].level = h[v];
      }
      for (const l of lakes) l.level = (Number.isFinite(l.level) ? l.level : 0) - WATER_DROP;
      // the shore: the water's edge softened over a few metres, and which body each point near one belongs to
      for (let pass = 0; pass < 2; pass++) {
        const m2 = new Float32Array(N * N), of2 = Int16Array.from(of);
        for (let gj = 0; gj < N; gj++) for (let gi = 0; gi < N; gi++) {
          let sum = 0, cnt = 0, k = of[gj * N + gi];
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const qi = gi + di, qj = gj + dj;
            if (qi < 0 || qj < 0 || qi >= N || qj >= N) continue;
            sum += m[qj * N + qi]; cnt++;
            if (k < 0 && of[qj * N + qi] >= 0) k = of[qj * N + qi];
          }
          m2[gj * N + gi] = sum / cnt; of2[gj * N + gi] = k;
        }
        m = m2; of = of2;
      }
      const was = Float32Array.from(h);
      let cut = 0;
      for (let v = 0; v < h.length; v++) {
        if (of[v] < 0 || m[v] < 0.02) continue;
        // (a road beside the water keeps the ground it stands on; one whose middle is over the water
        // is a bridge there, and the water goes under it)
        if (road && road[v] >= 0 && !painted(T.x[road[v]], T.y[road[v]])) continue;
        const L = lakes[of[v]].level, bed = L - WATER_DEEP * sstep(0.3, 1, m[v]);
        if (bed < h[v]) h[v] += (bed - h[v]) * sstep(0.05, 0.45, m[v]);
        wl[v] = L;
        if (m[v] >= 0.5) lake[v] = 1;
        if (was[v] - h[v] > cut) cut = was[v] - h[v];
      }
      // Where that dug deep into a bank (a pond beside a raised road), the bank is given back as a
      // slope down into the water: no dug point more than SHORE below a neighbour, none above what
      // it was. What comes out above the water's level is dry land again.
      if (cut > 3) {
        const d1 = SHORE * CELL, d2 = d1 * Math.SQRT2;
        const lift = (gi, gj) => {
          const v = gj * N + gi;
          if (wl[v] === DRY || h[v] >= was[v]) return;
          let top = h[v];
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const qi = gi + di, qj = gj + dj;
            if ((!di && !dj) || qi < 0 || qj < 0 || qi >= N || qj >= N) continue;
            const t = h[qj * N + qi] - (di && dj ? d2 : d1);
            if (t > top) top = t;
          }
          h[v] = Math.min(was[v], top);
        };
        for (let round = 0; round < 2; round++) {
          for (let gj = 0; gj < N; gj++) for (let gi = 0; gi < N; gi++) lift(gi, gj);
          for (let gj = N - 1; gj >= 0; gj--) for (let gi = N - 1; gi >= 0; gi--) lift(gi, gj);
        }
      }
    }
  }
  return { N, C: CELL, h, wl, lake, lakes };
}

function sample(arr, x, y) {
  const fx = Math.min(N - 1.001, Math.max(0, (x + HALF) / CELL)), fy = Math.min(N - 1.001, Math.max(0, (y + HALF) / CELL));
  const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, w = fy - j, v = j * N + i;
  return (arr[v] * (1 - u) + arr[v + 1] * u) * (1 - w) + (arr[v + N] * (1 - u) + arr[v + N + 1] * u) * w;
}
const inPlot = (x, y) => Math.abs(x) <= HALF && Math.abs(y) <= HALF;
// the ground's height at a point, as drawn (0 off the plot)
export const groundH = (Tr, x, y) => (Tr && inPlot(x, y) ? sample(Tr.h, x, y) : 0);
// and as a car stands on it: in a lake, no deeper than its wheels
export function standH(Tr, x, y) {
  if (!Tr || !inPlot(x, y)) return 0;
  const g = sample(Tr.h, x, y);
  const i = Math.floor(Math.min(N - 1.001, Math.max(0, (x + HALF) / CELL))), j = Math.floor(Math.min(N - 1.001, Math.max(0, (y + HALF) / CELL))), v = j * N + i;
  // (the water of the lake this square of the grid touches, if any)
  const L = Math.max(Tr.wl[v], Tr.wl[v + 1], Tr.wl[v + N], Tr.wl[v + N + 1]);
  return L > DRY / 2 && L - WADE > g ? L - WADE : g;
}
// is the point where water was painted? (wet, or the bank that goes down into it: a road here
// stands on pillars, whatever is under it)
export function overLake(Tr, x, y) {
  if (!Tr || !inPlot(x, y)) return false;
  return Tr.lake[Math.round((y + HALF) / CELL) * N + Math.round((x + HALF) / CELL)] === 1;
}
// Which samples of the road are a bridge's deck (1): a span over a crossing, or road over water. One answer for
// the picture (deck, rails, pillars, kerbs) and for the race (the rails are walls). Kept with the track.
export function deckOf(Tr, T) {
  if (T._deck && T._deck.Tr === Tr) return T._deck.on;
  const on = new Uint8Array(T.n);
  for (let i = 0; i < T.n; i++) on[i] = isSpan(T, i) || overLake(Tr, T.x[i], T.y[i]) ? 1 : 0;
  T._deck = { Tr, on };
  return on;
}
// the water's level at a point where there is water over the ground, else null
export function waterAt(Tr, x, y) {
  if (!Tr || !inPlot(x, y)) return null;
  const v = Math.round((y + HALF) / CELL) * N + Math.round((x + HALF) / CELL);
  return Tr.wl[v] > DRY / 2 && Tr.h[v] < Tr.wl[v] ? Tr.wl[v] : null;
}

// A circuit's track and its ground, made together: what the world draws and what a race is run on.
// (The last one is kept: the picture and the race that follows it ask for the same road and ground, and so does
// every rebuild that changed something else. What is worked out from the road later – the racing line, its
// speeds – is kept on the road, and so is shared too. Nothing made here is changed by those who use it.)
let landKey = null, landWas = null;
export function landOf(circuit) {
  const key = JSON.stringify([circuit.track, circuit.pitU, circuit.startU, circuit.pitLen]) + '|' + circuit.ground;
  if (key === landKey) return landWas;
  const T = build(circuit.track, { pitU: circuit.pitU, startU: circuit.startU, pitLen: circuit.pitLen });
  const ground = decodeGround(circuit.ground);
  landWas = { T, ground, terrain: terrainOf(T, ground) };
  landKey = key;
  return landWas;
}
