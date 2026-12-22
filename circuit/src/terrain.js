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
import { PLOT, HALF, STEP, SHOULDER, RAIL, surfaceH, surfaceReach, isSpan, wrap, build } from './track.js?v=81d4137.12222058';
import { GRID, GROUND, decodeGround } from './circuit.js?v=81d4137.12222058';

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

// Cached water shore mask: depends only on `ground` (3,600 bytes), never on `T` or `h`.
let _wGround = null, _wCache = null;
function waterMaskOf(ground) {
  if (_wGround && _wGround.length === ground.length) {
    let same = true;
    for (let i = 0; i < ground.length; i++) if (_wGround[i] !== ground[i]) { same = false; break; }
    if (same) return _wCache;
  }
  const body = new Int16Array(GRID * GRID).fill(-1);
  const lakeCells = [];
  for (let s = 0; s < GRID * GRID; s++) {
    if (ground[s] !== GROUND.water || body[s] >= 0) continue;
    const k = lakeCells.length, cells = [s], stack = [s];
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
    lakeCells.push(cells);
  }
  let res;
  if (!lakeCells.length) {
    res = { lakeCells, of0: null, of: null, m: null, x0: 0, x1: -1, y0: 0, y1: -1 };
  } else {
    const GC = PLOT / GRID;
    const of0 = new Int16Array(N * N).fill(-1);
    let m = new Float32Array(N * N);
    let x0 = N, x1 = -1, y0 = N, y1 = -1;
    for (let gj = 0; gj < N; gj++) {
      const cj = Math.min(GRID - 1, Math.floor((gj * CELL) / GC));
      const rowG = cj * GRID, rowN = gj * N;
      for (let gi = 0; gi < N; gi++) {
        const ci = Math.min(GRID - 1, Math.floor((gi * CELL) / GC));
        const k = body[rowG + ci];
        if (k < 0) continue;
        const v = rowN + gi;
        of0[v] = k; m[v] = 1;
        if (gi < x0) x0 = gi; if (gi > x1) x1 = gi;
        if (gj < y0) y0 = gj; if (gj > y1) y1 = gj;
      }
    }
    let of = Int16Array.from(of0);
    // 2 blur passes expand the active region by at most 2 cells on each side
    const bx0 = Math.max(0, x0 - 2), bx1 = Math.min(N - 1, x1 + 2);
    const by0 = Math.max(0, y0 - 2), by1 = Math.min(N - 1, y1 + 2);
    let m2 = new Float32Array(N * N), of2 = Int16Array.from(of);
    for (let pass = 0; pass < 2; pass++) {
      for (let gj = by0; gj <= by1; gj++) {
        const dj0 = gj > 0 ? -1 : 0, dj1 = gj < N - 1 ? 1 : 0;
        const rowN = gj * N;
        for (let gi = bx0; gi <= bx1; gi++) {
          const di0 = gi > 0 ? -1 : 0, di1 = gi < N - 1 ? 1 : 0;
          const v = rowN + gi;
          let sum = 0, cnt = 0, k = of[v];
          for (let dj = dj0; dj <= dj1; dj++) {
            const qRow = (gj + dj) * N;
            for (let di = di0; di <= di1; di++) {
              const qv = qRow + gi + di;
              sum += m[qv]; cnt++;
              if (k < 0 && of[qv] >= 0) k = of[qv];
            }
          }
          m2[v] = sum / cnt; of2[v] = k;
        }
      }
      const tm = m; m = m2; m2 = tm;
      const to = of; of = of2; of2 = to;
    }
    res = { lakeCells, of0, of, m, x0, x1, y0, y1, bx0, bx1, by0, by1 };
  }
  _wGround = Uint8Array.from(ground);
  _wCache = res;
  return res;
}

// T: a built track or null. ground: the painted cells (decodeGround) or null.
// → { N, C, h (the ground as drawn), wl (the water's level
//     at each point, DRY where there is none), lake (1 where water was painted, wet or not),
//     lakes: [{ level, cells }] }
export function terrainOf(T, ground) {
  const h = new Float32Array(N * N);
  let road = null;                 // for each point under a road on the ground: that road's sample
  if (T) {
    const n = T.n, half = T.width / 2;
    const Tx = T.x, Ty = T.y, Tk = T.k, Th = T.h, Tbank = T.bank;
    road = new Int32Array(N * N).fill(-1);
    // Precompute per-slice chord frame & bridge flag once for both passes
    const sDs = new Float32Array(n), sTx = new Float32Array(n), sTy = new Float32Array(n);
    const sKk = new Float32Array(n), sBr = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : 0;
      const dx = Tx[j] - Tx[i], dy = Ty[j] - Ty[i];
      const ds = Math.sqrt(dx * dx + dy * dy) || STEP;
      sDs[i] = ds; sTx[i] = dx / ds; sTy[i] = dy / ds;
      const ka = Tk[i] < 0 ? -Tk[i] : Tk[i], kb = Tk[j] < 0 ? -Tk[j] : Tk[j];
      sKk[i] = ka > kb ? ka : kb;
      sBr[i] = isSpan(T, i) && isSpan(T, j) ? 1 : 0;
    }
    // 1. every raised piece of road brings its shoulder and bank: the highest shows
    for (let i = 0; i < n; i++) {
      if (sBr[i]) continue;
      const j = i + 1 < n ? i + 1 : 0;
      const top = (Th[i] > Th[j] ? Th[i] : Th[j]) + (Math.abs(Tbank[i]) + Math.abs(Tbank[j])) * T.width;
      if (!(top > 0.01)) continue;
      const ri = surfaceReach(T, i), rj = surfaceReach(T, j), R = ri > rj ? ri : rj;
      if (!(R > 0)) continue;
      const x0 = Tx[i], y0 = Ty[i], ds = sDs[i], tx = sTx[i], ty = sTy[i], nx = -ty, ny = tx, kk = sKk[i];
      const pad = 0.5 * ds * R * kk + 0.3;
      const ex = Math.abs(tx) * (ds * 0.5 + pad) + Math.abs(nx) * R;
      const ey = Math.abs(ty) * (ds * 0.5 + pad) + Math.abs(ny) * R;
      const mx = x0 + tx * ds * 0.5 + HALF, my = y0 + ty * ds * 0.5 + HALF;
      const i0 = Math.max(0, Math.ceil((mx - ex) / CELL)), i1 = Math.min(N - 1, Math.floor((mx + ex) / CELL));
      const j0 = Math.max(0, Math.ceil((my - ey) / CELL)), j1 = Math.min(N - 1, Math.floor((my + ey) / CELL));
      const invDs = 1 / ds;
      for (let gj = j0; gj <= j1; gj++) {
        const ry = gj * CELL - HALF - y0, rowN = gj * N;
        for (let gi = i0; gi <= i1; gi++) {
          const rx = gi * CELL - HALF - x0;
          const lat = rx * nx + ry * ny, a = lat < 0 ? -lat : lat;
          if (a > R) continue;
          const along = rx * tx + ry * ty, tol = 0.5 * ds * a * kk + 0.3;
          if (along < -tol || along > ds + tol) continue;
          const u = along <= 0 ? 0 : along >= ds ? 1 : along * invDs;
          const s = surfaceH(T, i, lat) * (1 - u) + surfaceH(T, j, lat) * u;
          const v = rowN + gi;
          if (s > h[v]) h[v] = s;
        }
      }
    }
    // 2. and none of it buries a road: under each road the ground lies just below it, beside it no
    //    higher than its edge, rising away from it only as a cutting does; clear air under a bridge
    const shEdge = half + SHOULDER, shRoad = half + SHOULDER + 1, verge = half + VERGE;
    const RBr = half + RAIL, RNorm = half + SHOULDER + CUT_REACH;
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : 0, isBr = sBr[i];
      const R = isBr ? RBr : RNorm;
      const x0 = Tx[i], y0 = Ty[i], ds = sDs[i], tx = sTx[i], ty = sTy[i], nx = -ty, ny = tx, kk = sKk[i];
      const pad = 0.5 * ds * R * kk + 0.3;
      const ex = Math.abs(tx) * (ds * 0.5 + pad) + Math.abs(nx) * R;
      const ey = Math.abs(ty) * (ds * 0.5 + pad) + Math.abs(ny) * R;
      const mx = x0 + tx * ds * 0.5 + HALF, my = y0 + ty * ds * 0.5 + HALF;
      const i0 = Math.max(0, Math.ceil((mx - ex) / CELL)), i1 = Math.min(N - 1, Math.floor((mx + ex) / CELL));
      const j0 = Math.max(0, Math.ceil((my - ey) / CELL)), j1 = Math.min(N - 1, Math.floor((my + ey) / CELL));
      const invDs = 1 / ds;
      if (isBr) {
        for (let gj = j0; gj <= j1; gj++) {
          const ry = gj * CELL - HALF - y0, rowN = gj * N;
          for (let gi = i0; gi <= i1; gi++) {
            const rx = gi * CELL - HALF - x0;
            const lat = rx * nx + ry * ny, a = lat < 0 ? -lat : lat;
            if (a > R) continue;
            const along = rx * tx + ry * ty, tol = 0.5 * ds * a * kk + 0.3;
            if (along < -tol || along > ds + tol) continue;
            const u = along <= 0 ? 0 : along >= ds ? 1 : along * invDs;
            const v = rowN + gi;
            const c = surfaceH(T, i, lat) * (1 - u) + surfaceH(T, j, lat) * u - DECK_CLEAR;
            if (c < h[v]) h[v] = c;
          }
        }
      } else {
        const ePI = surfaceH(T, i, shEdge), ePJ = surfaceH(T, j, shEdge);
        const eNI = surfaceH(T, i, -shEdge), eNJ = surfaceH(T, j, -shEdge);
        const minEdge = Math.min(ePI, ePJ, eNI, eNJ);
        for (let gj = j0; gj <= j1; gj++) {
          const ry = gj * CELL - HALF - y0, rowN = gj * N;
          for (let gi = i0; gi <= i1; gi++) {
            const rx = gi * CELL - HALF - x0;
            const lat = rx * nx + ry * ny, a = lat < 0 ? -lat : lat;
            if (a > R) continue;
            const v = rowN + gi, now = h[v];
            if (a > shRoad && now <= minEdge) continue;
            const along = rx * tx + ry * ty, tol = 0.5 * ds * a * kk + 0.3;
            if (along < -tol || along > ds + tol) continue;
            const u = along <= 0 ? 0 : along >= ds ? 1 : along * invDs;
            if (a <= shRoad) road[v] = i;
            if (a <= verge) {
              const c = surfaceH(T, i, lat) * (1 - u) + surfaceH(T, j, lat) * u - BED_DROP;
              if (c < now) h[v] = c;
            } else {
              const edge = lat < 0 ? eNI * (1 - u) + eNJ * u : ePI * (1 - u) + ePJ * u;
              const c = edge + CUT * (a > shEdge ? a - shEdge : 0);
              if (c < now) h[v] = c;
            }
          }
        }
      }
    }
  }

  // ---- water
  const wl = new Float32Array(N * N).fill(DRY), lake = new Uint8Array(N * N), lakes = [];
  const invGC = GRID / PLOT;
  if (ground) {
    const wm = waterMaskOf(ground);
    if (wm.lakeCells.length) {
      const { lakeCells, of0, of, m, x0, x1, y0, y1, bx0, bx1, by0, by1 } = wm;
      for (let k = 0; k < lakeCells.length; k++) lakes.push({ level: Infinity, cells: lakeCells[k] });
      for (let gj = y0; gj <= y1; gj++) {
        const rowN = gj * N;
        for (let gi = x0; gi <= x1; gi++) {
          const v = rowN + gi, k = of0[v];
          if (k >= 0 && h[v] < lakes[k].level) lakes[k].level = h[v];
        }
      }
      for (const l of lakes) l.level = (Number.isFinite(l.level) ? l.level : 0) - WATER_DROP;
      const was = Float32Array.from(h);
      let cut = 0;
      const Tx = T ? T.x : null, Ty = T ? T.y : null;
      for (let gj = by0; gj <= by1; gj++) {
        const rowN = gj * N;
        for (let gi = bx0; gi <= bx1; gi++) {
          const v = rowN + gi, ok = of[v];
          if (ok < 0) continue;
          const mv = m[v];
          if (mv < 0.02) continue;
          if (road && road[v] >= 0) {
            const ri = road[v];
            let ci = Math.floor((Tx[ri] + HALF) * invGC), cj = Math.floor((Ty[ri] + HALF) * invGC);
            if (ci < 0) ci = 0; else if (ci >= GRID) ci = GRID - 1;
            if (cj < 0) cj = 0; else if (cj >= GRID) cj = GRID - 1;
            if (ground[cj * GRID + ci] !== GROUND.water) continue;
          }
          const L = lakes[ok].level, bed = L - WATER_DEEP * sstep(0.3, 1, mv);
          if (bed < h[v]) h[v] += (bed - h[v]) * sstep(0.05, 0.45, mv);
          wl[v] = L;
          if (mv >= 0.5) lake[v] = 1;
          const dc = was[v] - h[v];
          if (dc > cut) cut = dc;
        }
      }
      if (cut > 3) {
        const d1 = SHORE * CELL, d2 = d1 * Math.SQRT2;
        const lift = (gi, gj) => {
          const v = gj * N + gi;
          if (wl[v] === DRY || h[v] >= was[v]) return;
          let top = h[v];
          const dj0 = gj > 0 ? -1 : 0, dj1 = gj < N - 1 ? 1 : 0;
          const di0 = gi > 0 ? -1 : 0, di1 = gi < N - 1 ? 1 : 0;
          for (let dj = dj0; dj <= dj1; dj++) {
            const qRow = (gj + dj) * N;
            for (let di = di0; di <= di1; di++) {
              if (!di && !dj) continue;
              const t = h[qRow + gi + di] - (di && dj ? d2 : d1);
              if (t > top) top = t;
            }
          }
          h[v] = top < was[v] ? top : was[v];
        };
        for (let round = 0; round < 2; round++) {
          for (let gj = by0; gj <= by1; gj++) for (let gi = bx0; gi <= bx1; gi++) lift(gi, gj);
          for (let gj = by1; gj >= by0; gj--) for (let gi = bx1; gi >= bx0; gi--) lift(gi, gj);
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
  if (!Tr || x < -HALF || x > HALF || y < -HALF || y > HALF) return 0;
  let fx = (x + HALF) * (1 / CELL), fy = (y + HALF) * (1 / CELL);
  if (fx < 0) fx = 0; else if (fx > N - 1.001) fx = N - 1.001;
  if (fy < 0) fy = 0; else if (fy > N - 1.001) fy = N - 1.001;
  const i = fx | 0, j = fy | 0, u = fx - i, w = fy - j, v = j * N + i;
  const arr = Tr.h;
  const g = (arr[v] + (arr[v + 1] - arr[v]) * u) * (1 - w) + (arr[v + N] + (arr[v + N + 1] - arr[v + N]) * u) * w;
  const wl = Tr.wl;
  let L = wl[v];
  if (wl[v + 1] > L) L = wl[v + 1];
  if (wl[v + N] > L) L = wl[v + N];
  if (wl[v + N + 1] > L) L = wl[v + N + 1];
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
  const tr = circuit.track;
  const open = !tr || !tr.pts || tr.pts.length < 3 || tr.open;
  const key = (open ? 'open' : JSON.stringify([tr, circuit.pitU, circuit.startU, circuit.pitLen])) + '|' + circuit.ground;
  if (key === landKey) return landWas;
  const T = open ? null : build(tr, { pitU: circuit.pitU, startU: circuit.startU, pitLen: circuit.pitLen });
  const ground = decodeGround(circuit.ground);
  landWas = { T, ground, terrain: terrainOf(T, ground) };
  landKey = key;
  return landWas;
}
