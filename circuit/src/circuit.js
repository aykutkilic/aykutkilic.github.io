// The circuit: one plain object that the editor changes and everything else
// reads – the race, the share link, the room's guests, the headset. Pure: no
// DOM, no three.js (Node tests it).
//
// {
//   v: 1, name, city,                     the city's id (cities.js)
//   place?: { name, cc, lat, lon, region }, for a pin outside the featured set
//   track: { pts: [[x, y]...], width, reverse, pitSide, hills: [[u, h]],
//            open?,                       open: the road is still being laid, its ends not joined (no track yet)
//            smooth? },                   1..3: how much of the hand's wobble the road loses (track.js: smoothed)
//   ground: 'rle',                        what the plot is painted with (GRID × GRID cells)
//   props: [{ t, x, y, r, s, x2?, y2? }], everything standing on the plot – landmarks too,
//                                         so they can be moved like anything else
//   kerbs: [{ u, side, len }],            extra kerbs (corners get their own: autoKerbs)
//   zones: [{ u }],                       Overtake / DRS activation points
//   gantries: [{ u }],                    bridges over the track (sponsor banners)
//   pitU, startU,                         null: put on the longest straight
//   pitLen,                               m: how long the pit lane is, when the child drew it (null: as long as suits the straight)
//   szones: [{ u, len }],                 the child's own straight-mode zones: from u, len metres on (none: the car's own)
//   sponsor: { shape, bg, fg, text, icon, art: [{ k, c, w, f, p }] }   (art: what the player drew, gfx.js drawArt)
//   rules,                                rules.js
//   seed,
// }
import { PLOT, HALF, build, nearest, pointAt } from './track.js?v=86109f1.12311430';
import { BIOMES } from './cities.js?v=86109f1.12311430';
import { cityOf, cityFields } from './places.js?v=86109f1.12311430';
import { makeRules, sanitizeRules } from './rules.js?v=86109f1.12311430';
import { cleanRoomName, cleanPlayerName } from './names.js?v=86109f1.12311430';

export const GRID = 60;               // ground cells per side
export const CELL = PLOT / GRID;      // 15 m
// (grass: the city's own ground, whatever that is there. lawn: green grass where the land is not green by itself;
// a car finds it the same, and a version that does not know it shows the city's ground)
export const GROUND = { grass: 0, water: 1, sand: 2, gravel: 3, plaza: 4, flowers: 5, lawn: 6 };
export const GROUND_NAMES = Object.keys(GROUND);

// what can stand on the plot: footprint radius for collisions and spacing
export const PROPS = {
  tree: { r: 3 }, palm: { r: 2 }, pine: { r: 2.5 }, cypress: { r: 1.5 }, acacia: { r: 4 }, bush: { r: 1.5 },
  house: { r: 7 }, block: { r: 10 }, skyscraper: { r: 12 }, hotel: { r: 26 }, waterfront: { r: 16 },
  grandstand: { r: 14 }, wall: { r: 1 }, tyres: { r: 2 }, marshal: { r: 2 }, balloon: { r: 3 },
  fountain: { r: 6 }, statue: { r: 3 }, ferris: { r: 14 },
};
export const PROP_IDS = Object.keys(PROPS);
export const LANDMARK_R = 28; // footprint of a landmark ('lm:<id>')
// landmarks that go in the water when the city has some (bridges, boats)
export const WATER_LM = new Set(['bridgeSusp', 'goldenGate', 'towerBridge', 'archBridge', 'yachts', 'junk']);

export const SHAPES = ['circle', 'shield', 'star', 'square', 'diamond', 'hexagon', 'none'];
// (the pictures the logo designer offers; from elsewhere no other is taken: free text here would go past the name filter)
export const LOGO_ICONS = ['⭐', '🏁', '🚀', '⚡', '🔥', '🦁', '🐯', '🦅', '🐉', '🦄', '🐬', '🍕', '🍦', '🍩', '🌈', '☀️', '🌙', '❤️', '💎', '👑', '⚽', '🎈', '🦖', '🐱'];
const ART_KINDS = ['pen', 'line', 'rect', 'ellipse', 'tri', 'star', 'heart']; // (as gfx.js draws them)

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

// ---- a tiny seeded random (mulberry32)
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- the ground grid -------------------------------------------------------

const INV_CELL = 1 / CELL;
export const newGround = () => new Uint8Array(GRID * GRID);
export const cellOf = (x, y) => [clamp(Math.floor((x + HALF) * INV_CELL), 0, GRID - 1), clamp(Math.floor((y + HALF) * INV_CELL), 0, GRID - 1)];
export function groundAt(g, x, y) {
  let i = Math.floor((x + HALF) * INV_CELL);
  let j = Math.floor((y + HALF) * INV_CELL);
  if (i < 0) i = 0; else if (i >= GRID) i = GRID - 1;
  if (j < 0) j = 0; else if (j >= GRID) j = GRID - 1;
  return g[j * GRID + i];
}

// run-length: "<count><letter>" (count left out when 1), letters a.. = ground types
export function encodeGround(g) {
  let out = '';
  for (let i = 0; i < g.length;) {
    let j = i;
    const v = g[i];
    while (j < g.length && g[j] === v) j++;
    out += (j - i > 1 ? String(j - i) : '') + String.fromCharCode(97 + v);
    i = j;
  }
  return out;
}

export function decodeGround(s) {
  const g = newGround();
  if (typeof s !== 'string') return g;
  const len = s.length, max = g.length, types = GROUND_NAMES.length;
  let k = 0, run = 0;
  for (let i = 0; i < len && k < max; i++) {
    const ch = s.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      run = run * 10 + (ch - 48);
    } else if (ch >= 97 && ch <= 122) {
      const count = run ? (run < max ? run : max) : 1;
      const v = ch - 97;
      const fill = v < types ? v : 0;
      const end = k + count < max ? k + count : max;
      if (fill !== 0) g.fill(fill, k, end);
      k = end;
      run = 0;
    } else {
      run = 0;
    }
  }
  return g;
}

// paint a disc of cells; returns true if any cell changed
export function paint(g, x, y, radius, type) {
  const r = Math.max(0, Math.round(radius * INV_CELL));
  const [ci, cj] = cellOf(x, y);
  const r2 = r * r + 0.5;
  const j0 = Math.max(0, cj - r), j1 = Math.min(GRID - 1, cj + r);
  const i0 = Math.max(0, ci - r), i1 = Math.min(GRID - 1, ci + r);
  let changed = false;
  for (let j = j0; j <= j1; j++) {
    const dj2 = (j - cj) * (j - cj), row = j * GRID;
    for (let i = i0; i <= i1; i++) {
      if ((i - ci) * (i - ci) + dj2 <= r2) {
        const idx = row + i;
        if (g[idx] !== type) { g[idx] = type; changed = true; }
      }
    }
  }
  return changed;
}

// ---- a new circuit in a city ------------------------------------------------

export function cityGround(city) {
  const g = newGround();
  const w = city ? city.water : 'none';
  const set = (i, j, v) => { if (i >= 0 && j >= 0 && i < GRID && j < GRID) g[j * GRID + i] = v; };
  const band = 7; // cells of sea
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const wob = Math.round(Math.sin((i + j) * 0.35) * 1.2 + Math.sin(i * 0.13) * 1.5);
    let sea = false, beach = false;
    if (w === 'N') { sea = j < band + wob; beach = j === band + wob || j === band + wob + 1; }
    if (w === 'S') { sea = j >= GRID - band + wob; beach = j === GRID - band + wob - 1 || j === GRID - band + wob - 2; }
    if (w === 'W') { sea = i < band + wob; beach = i === band + wob || i === band + wob + 1; }
    if (w === 'E') { sea = i >= GRID - band + wob; beach = i === GRID - band + wob - 1 || i === GRID - band + wob - 2; }
    if (sea) set(i, j, GROUND.water);
    else if (beach && city.biome !== 'cold') set(i, j, GROUND.sand);
  }
  if (w === 'river') {
    // a river along one edge-ish, curving (kept off the middle so there is room to build)
    for (let i = 0; i < GRID; i++) {
      const c = Math.round(GRID * 0.88 + Math.sin(i * 0.12) * 3);
      for (let d = -2; d <= 2; d++) set(i, c + d, GROUND.water);
    }
  }
  if (w === 'bay') {
    const cx = GRID * 0.92, cy = GRID * 0.92;
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const d = Math.hypot(i - cx, j - cy);
      if (d < 16) set(i, j, GROUND.water);
      else if (d < 17.2 && city.biome !== 'cold') set(i, j, GROUND.sand);
    }
  }
  if (w === 'lake') {
    const cx = GRID * 0.1, cy = GRID * 0.15;
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) if (Math.hypot((i - cx) * 0.8, j - cy) < 9) set(i, j, GROUND.water);
  }
  return g;
}

function treeFor(city) { return (BIOMES[city?.biome] || BIOMES.temperate).tree === 'round' ? 'tree' : (BIOMES[city?.biome] || BIOMES.temperate).tree; }

// the city's landmarks, buildings and trees around the edge of the plot – all
// ordinary props, so the player can move or remove any of them
export function cityProps(city, ground, seed = 1) {
  const R = rng(seed);
  const props = [];
  const free = (x, y, r) => props.every((p) => Math.hypot(p.x - x, p.y - y) > r + footprint(p)) && groundAt(ground, x, y) !== GROUND.water;
  // landmarks on a ring well outside the usual track
  const lms = city ? city.lm : [];
  const shore = [];
  for (let j = 1; j < GRID - 1; j++) for (let i = 1; i < GRID - 1; i++) {
    if (ground[j * GRID + i] !== GROUND.water) continue;
    // the direction towards land, if land is within a few cells
    let dx = 0, dy = 0, land = 0;
    for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) {
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= GRID || jj >= GRID) continue;
      if (ground[jj * GRID + ii] !== GROUND.water) { dx += a; dy += b; land++; }
    }
    if (land > 4) shore.push({ x: (i + 0.5) * CELL - HALF, y: (j + 0.5) * CELL - HALF, a: Math.atan2(-dy, dx) });
  }
  lms.forEach((id, k) => {
    if (WATER_LM.has(id) && shore.length) {
      for (let tries = 0; tries < 30; tries++) {
        const c = shore[Math.floor(R() * shore.length)];
        if (Math.hypot(c.x, c.y) < 200 || props.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 60)) continue;
        props.push({ t: 'lm:' + id, x: r1(c.x), y: r1(c.y), r: r3(c.a), s: 1 });
        return;
      }
    }
    for (let tries = 0; tries < 40; tries++) {
      const a = -Math.PI * 0.75 + (k / Math.max(1, lms.length)) * Math.PI * 1.5 + (R() - 0.5) * 0.3 + tries * 0.4;
      const rad = 330 + R() * 60;
      const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
      if (Math.abs(x) > HALF - 30 || Math.abs(y) > HALF - 30) continue;
      if (free(x, y, LANDMARK_R)) { props.push({ t: 'lm:' + id, x: r1(x), y: r1(y), r: r3(-a - Math.PI / 2), s: 1 }); break; }
    }
  });
  // buildings in a loose band near the edges
  const kinds = city && (city.lm.includes('skyline') || ['newyork', 'hongkong', 'chicago', 'dubai', 'shanghai', 'tokyo', 'singapore'].includes(city.id)) ? ['skyscraper', 'block', 'block', 'house'] : ['house', 'house', 'block', 'block', 'skyscraper'];
  for (let n = 0; n < 70; n++) {
    const side = Math.floor(R() * 4), along = (R() * 2 - 1) * (HALF - 25), depth = HALF - 20 - R() * 70;
    const x = side === 0 ? along : side === 1 ? along : side === 2 ? -depth : depth;
    const y = side === 0 ? -depth : side === 1 ? depth : along;
    const t = kinds[Math.floor(R() * kinds.length)];
    if (free(x, y, PROPS[t].r + 3)) props.push({ t, x: r1(x), y: r1(y), r: r3(Math.floor(R() * 4) * Math.PI / 2), s: r3(0.8 + R() * 0.5) });
  }
  // trees everywhere else, sparse
  const tree = treeFor(city);
  for (let n = 0; n < 90; n++) {
    const x = (R() * 2 - 1) * (HALF - 15), y = (R() * 2 - 1) * (HALF - 15);
    if (Math.hypot(x, y) < 280 && R() < 0.75) continue; // keep the middle open for the track
    if (free(x, y, 5)) props.push({ t: tree, x: r1(x), y: r1(y), r: r3(R() * 6.28), s: r3(0.8 + R() * 0.6) });
  }
  return props;
}

// The boats (the yachts, the junk) give way to a road: a road built over the water where they lie would run
// through them (a bridge landmark or the hotel is another matter: the road goes under those). Each boat
// landmark in the way of the road, of its bridge deck or of the pit lane is moved to the nearest open water
// clear of them and of everything else; with no such water left it is taken away. → true if anything changed.
export const BOATS = new Set(['lm:yachts', 'lm:junk']);
const BOAT_R = 22;          // (how far the group of boats reaches from its middle)
const OCT_C = Float64Array.from({ length: 8 }, (_, k) => Math.cos((k * Math.PI) / 4));
const OCT_S = Float64Array.from({ length: 8 }, (_, k) => Math.sin((k * Math.PI) / 4));
const _nearOut = { i: 0, t: 0, lat: 0, dist: 0, d: 0 };
export function boatsOffRoad(c, T, ground = null) {
  if (!T || !c.props.some((p) => BOATS.has(p.t))) return false;
  const g = ground || decodeGround(c.ground), pit = [];
  if (T.pit) for (let k = -T.pit.half; k <= T.pit.half; k += 3) pit.push(((T.pit.centre + k) % T.n + T.n) % T.n);
  // how near the road (and the pit lane and its garages beside it) comes to a boat of reach r here
  const room = (x, y, r) => {
    let d = nearest(T, x, y, -1, 40, _nearOut).d - T.width / 2 - r;
    for (let k = 0; k < pit.length; k++) {
      const i = pit[k], dx = T.x[i] - x, dy = T.y[i] - y;
      const pd = Math.sqrt(dx * dx + dy * dy) - r - 44;
      if (pd < d) d = pd;
    }
    return d;
  };
  const afloat = (x, y, r) => {
    if (Math.abs(x) > HALF - r - 4 || Math.abs(y) > HALF - r - 4) return false;
    if (groundAt(g, x, y) !== GROUND.water) return false;
    for (let k = 0; k < 8; k++) if (groundAt(g, x + OCT_C[k] * r, y + OCT_S[k] * r) !== GROUND.water) return false;
    return true;
  };
  let changed = false;
  for (const p of c.props.slice()) {
    if (!BOATS.has(p.t)) continue;
    const r = BOAT_R * (p.s || 1);
    if (room(p.x, p.y, r) > 3) continue;
    const ox = [], oy = [], or = [];
    for (let k = 0; k < c.props.length; k++) {
      const o = c.props[k];
      if (o === p || o.t === 'wall') continue;
      ox.push(o.x); oy.push(o.y); or.push((r + footprint(o) * 0.7) ** 2);
    }
    let spot = null;
    for (let rad = 6; rad < 2 * HALF && !spot; rad += 6) {
      const n = Math.max(8, Math.round((2 * Math.PI * rad) / 10));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * 2 * Math.PI, x = p.x + Math.cos(a) * rad, y = p.y + Math.sin(a) * rad;
        if (!afloat(x, y, r) || room(x, y, r) < 10) continue;
        let hit = false;
        for (let m = 0; m < ox.length; m++) {
          const dx = ox[m] - x, dy = oy[m] - y;
          if (dx * dx + dy * dy < or[m]) { hit = true; break; }
        }
        if (hit) continue;
        spot = [x, y]; break;
      }
    }
    if (spot) { p.x = r1(spot[0]); p.y = r1(spot[1]); } else c.props.splice(c.props.indexOf(p), 1);
    changed = true;
  }
  return changed;
}

export function footprint(p) {
  if (p.t.startsWith('lm:')) return LANDMARK_R * (p.s || 1);
  return (PROPS[p.t]?.r || 3) * (p.s || 1);
}

export function newCircuit(where = 'istanbul', opts = {}) {
  const city = cityOf(typeof where === 'string' ? { city: where } : { city: where?.id, place: where }) || cityOf({ city: 'istanbul' });
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const g = cityGround(city);
  return {
    v: 1,
    name: opts.name || '',
    ...cityFields(city),
    track: { pts: opts.pts || [], width: 14, reverse: false, pitSide: 'in', hills: [] },
    ground: encodeGround(g),
    props: cityProps(city, g, seed),
    kerbs: [], autoKerbs: true,
    zones: [], gantries: [], szones: [],
    pitU: null, startU: null, pitLen: null,
    sponsor: { shape: 'circle', bg: '#ff3b3b', fg: '#ffffff', text: '', icon: '⭐' },
    rules: makeRules('fun'),
    seed,
  };
}

// ---- cleaning what arrives (share links, a room's host) ----------------------

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').slice(0, max) : '');
const fin = (v, a, b, d = 0) => (Number.isFinite(+v) ? clamp(+v, a, b) : d);
const color = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
// (a landmark's id is looked up in a plain object: 'constructor' and the like are in every one of those)
const isLm = (t) => /^lm:[a-zA-Z]{2,20}$/.test(t) && !(t.slice(3) in {});

export function sanitizeCircuit(c) {
  c = c && typeof c === 'object' ? c : {};
  const city = cityOf(c) || cityOf({ city: 'istanbul' });
  const t = c.track && typeof c.track === 'object' ? c.track : {};
  const pts = (Array.isArray(t.pts) ? t.pts : []).slice(0, 400)
    .filter((p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1]))
    .map((p) => [r1(clamp(+p[0], -HALF, HALF)), r1(clamp(+p[1], -HALF, HALF))]);
  const props = (Array.isArray(c.props) ? c.props : []).slice(0, 900).filter((p) => p && typeof p.t === 'string' && (Object.hasOwn(PROPS, p.t) || isLm(p.t))).map((p) => {
    const o = { t: p.t, x: r1(fin(p.x, -HALF, HALF)), y: r1(fin(p.y, -HALF, HALF)), r: r3(fin(p.r, -100, 100)), s: r3(fin(p.s, 0.3, 4, 1)) };
    if (p.t === 'wall') { o.x2 = r1(fin(p.x2, -HALF, HALF, o.x)); o.y2 = r1(fin(p.y2, -HALF, HALF, o.y)); }
    return o;
  });
  const us = (a, extra) => (Array.isArray(a) ? a : []).slice(0, 40).filter((z) => z && Number.isFinite(+z.u)).map((z) => ({ u: r3(fin(z.u, 0, 1)), ...extra(z) }));
  const sp = c.sponsor && typeof c.sponsor === 'object' ? c.sponsor : {};
  let ground = typeof c.ground === 'string' ? c.ground.slice(0, 20000) : '';
  if (!ground) ground = encodeGround(cityGround(city));
  return {
    v: 1,
    name: cleanRoomName(str(c.name, 40)),
    ...cityFields(city),
    track: {
      pts,
      width: fin(t.width, 10, 22, 14),
      reverse: !!t.reverse,
      pitSide: t.pitSide === 'out' ? 'out' : 'in',
      hills: (Array.isArray(t.hills) ? t.hills : []).slice(0, 12).filter((h) => Array.isArray(h)).map((h) => [r3(fin(h[0], 0, 1)), r1(fin(h[1], -6, 12))]),
      ...(t.open === true && pts.length >= 2 ? { open: true } : {}),
      ...([1, 2, 3].includes(t.smooth) ? { smooth: t.smooth } : {}),
    },
    ground: encodeGround(decodeGround(ground)),
    props,
    kerbs: us(c.kerbs, (z) => ({ side: z.side === -1 ? -1 : 1, len: r1(fin(z.len, 10, 120, 40)) })),
    autoKerbs: c.autoKerbs !== false,
    zones: us(c.zones, () => ({})).slice(0, 4),
    gantries: us(c.gantries, () => ({})).slice(0, 8),
    pitU: c.pitU == null ? null : r3(fin(c.pitU, 0, 1)),
    // (a pit lane the child drew: its length; and the stretches where the wings may lie flat, if the child made any)
    pitLen: c.pitU == null || !(+c.pitLen > 0) ? null : Math.round(fin(c.pitLen, 120, 2000)),
    szones: us(c.szones, (z) => ({ len: Math.round(fin(z.len, 40, 2000, 150)) })).slice(0, 8),
    startU: c.startU == null ? null : r3(fin(c.startU, 0, 1)),
    sponsor: {
      shape: SHAPES.includes(sp.shape) ? sp.shape : 'circle',
      bg: color(sp.bg, '#ff3b3b'), fg: color(sp.fg, '#ffffff'),
      text: cleanPlayerName(str(sp.text, 16)).slice(0, 10), icon: LOGO_ICONS.includes(sp.icon) ? sp.icon : '',
      art: (Array.isArray(sp.art) ? sp.art : []).filter((a) => a && ART_KINDS.includes(a.k) && Array.isArray(a.p)).slice(0, 60).map((a) => {
        const n = a.k === 'pen' ? Math.min(400, a.p.length - (a.p.length % 2)) : 4;
        const p = a.p.slice(0, n).map((v) => r3(fin(v, -1.3, 1.3)));
        while (p.length < (a.k === 'pen' ? 2 : 4)) p.push(0);
        return { k: a.k, c: color(a.c, '#1b1b2f'), w: Math.round(fin(a.w, 0, 2, 1)), f: !!a.f, p };
      }),
    },
    rules: sanitizeRules(c.rules),
    seed: Math.floor(fin(c.seed, 0, 4294967295, 1)),
  };
}

// ---- the road changed shape ------------------------------------------------------------------
// What stands along the track is kept by how far round the lap it is (u). After a part of a closed
// track is drawn again (Told: the track as it was), each of those is put back where it stood: the
// start line, the pits, kerbs, activation points, gantries, hills. One that stood on the part that
// went (further than `reach` from the new road) is dropped. The track keeps running the way it did. Returns the new track (null: no loop).
export function retrack(c, Told, reach = 6) {
  let T = build(c.track);
  if (!T || !Told) return T;
  // the same way round: at the control points that stayed, the road still heads the way it did
  let same = 0;
  for (const p of c.track.pts) {
    const o = nearest(Told, p[0], p[1]);
    if (o.d > Math.max(3, reach / 2)) continue;
    const q = nearest(T, p[0], p[1]);
    same += Told.tx[o.i] * T.tx[q.i] + Told.ty[o.i] * T.ty[q.i];
  }
  if (same < 0) { c.track.reverse = !c.track.reverse; T = build(c.track); if (!T) return null; }
  const move = (u) => {
    const p = pointAt(Told, clamp(+u || 0, 0, 1) * Told.n), q = nearest(T, p.x, p.y);
    return q.d <= reach ? r3(((q.i + q.t) / T.n) % 1) : null;
  };
  const list = (a) => (Array.isArray(a) ? a : []).map((z) => ({ ...z, u: move(z.u) })).filter((z) => z.u !== null);
  if (c.startU != null) c.startU = move(c.startU);
  if (c.pitU != null) c.pitU = move(c.pitU);
  if (c.pitU == null) c.pitLen = null;
  c.kerbs = list(c.kerbs); c.zones = list(c.zones); c.gantries = list(c.gantries); c.szones = list(c.szones);
  c.track.hills = (c.track.hills || []).map(([u, h]) => [move(u), h]).filter((h) => h[0] !== null);
  return build(c.track, { pitU: c.pitU, startU: c.startU, pitLen: c.pitLen });
}

// ---- the share code: JSON → deflate → base64url (several, or with a password: pack.js) ---

export const b64url = (bytes) => {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
  return btoa(parts.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64url = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
};
// Packed as 'deflate-raw' (a link, a save) or 'gzip' (a pack: it has a checksum).
export async function deflate(bytes, format = 'deflate-raw') {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream(format)));
  return new Uint8Array(await res.arrayBuffer());
}
// Unpacked, and never more than `max` bytes of it: a few kilobytes can be made to unpack to gigabytes. It goes in
// a little at a time (what one piece gives comes out in one go: 2 kB give 2 MB at the most), and stops at the limit.
export async function inflate(bytes, max, format = 'deflate-raw') {
  const ds = new DecompressionStream(format), w = ds.writable.getWriter(), r = ds.readable.getReader();
  const feed = (async () => {
    for (let i = 0; i < bytes.length; i += 2048) { await w.ready; await w.write(bytes.subarray(i, i + 2048)); }
    await w.close();
  })();
  feed.catch(() => {});       // (what is wrong with the data is told to the reader)
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > max) { r.cancel().catch(() => {}); w.abort().catch(() => {}); throw new Error('too big'); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function encodeCircuit(c) {
  return b64url(await deflate(new TextEncoder().encode(JSON.stringify(sanitizeCircuit(c)))));
}

export async function decodeCircuit(code) {
  if (typeof code !== 'string' || code.length > 200000) throw new Error('bad code');
  return sanitizeCircuit(JSON.parse(new TextDecoder().decode(await inflate(unb64url(code), 2e6))));
}

// Is this circuit, from a link or a pack, one a device can build? Every number in it may be allowed and the whole
// still be made to hang the game: 400 points thrown across the plot are 160 km of road. (The longest example is
// 2.8 km.) Only asked of what arrives: a circuit of one's own is always opened.
export const MAX_ROAD = 10000, MAX_WALLS = 20000;   // m (30 km of road took up to 8 s to get ready for a race)
export function buildable(c) {
  let road = 0, walls = 0;
  const p = c.track.pts;
  for (let i = 1; i < p.length; i++) road += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  for (const o of c.props) if (o.t === 'wall') walls += Math.hypot(o.x2 - o.x, o.y2 - o.y);
  return road <= MAX_ROAD && walls <= MAX_WALLS;
}
