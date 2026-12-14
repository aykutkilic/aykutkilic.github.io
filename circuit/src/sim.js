// The race, pure (no DOM, no three.js): Node tests it (test/sim.test.mjs).
//
// The cars are real cars in the ways that matter (vehicle.js): tyres that grip
// by slip angle and load, an engine with gears, wings, weight transfer, slopes,
// hits as impulses. What keeps it a game a child can play is the help on top
// (rules.js's driving aids), not a softer car: grass really is slippery, gravel
// really stops you, water gives a splash and puts you back on the road. On top
// of that, whatever the rules switch on: tyres that wear, pit stops, Overtake
// mode, DRS, the Boost battery, marshal flags.
//
// In a room every player's own car is moved by their own screen (so steering
// never waits for the network); the host moves the computer cars and keeps
// the race – start lights, positions, flags, the finish. `local` marks the
// cars this screen moves.
import { bankLift, surfaceH, isSpan, RAIL, PARAPET, SHOULDER, nearest, pointAt, wrap, gridSlot, ahead, pitRange, pitBays, pitSwing, PITS, STEP, HALF } from './track.js?v=0a79d32.12142214';
import { landOf, standH, groundH, waterAt, deckOf } from './terrain.js?v=0a79d32.12142214';
import { COMPOUNDS, AI_LEVELS, aidsOf, AI_AIDS, tyresOf, tankLaps, activeAero } from './rules.js?v=0a79d32.12142214';
import { weatherAt, airOf, roadGrip, tyreFor, turnsIn, isWet } from './weather.js?v=0a79d32.12142214';
import { CITY } from './cities.js?v=0a79d32.12142214';
import { CAR, G, PEAK_SLIP, drive, hitWall, hitCars, bodyCircles, downForce, steerReach, gripAccel } from './vehicle.js?v=0a79d32.12142214';
import { racingLine, lineLat, speedProfile, straightZones, STRAIGHT } from './line.js?v=0a79d32.12142214';
import { decodeGround, groundAt, GROUND, footprint, rng } from './circuit.js?v=0a79d32.12142214';

export const DT = 1 / 60;
export const TOP = 86;              // m/s: the car's top speed on its own power (~310 km/h)
export const CAR_R = 2.7;           // m from a car's centre to its nose or tail
export const ZONE_LEN = 380;        // m an Overtake / DRS zone lasts
export const LIGHTS = 4.2;          // s from the first red light to the last
const GRAV = G;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

export const COLORS = ['#ff3b3b', '#2f7bff', '#ffd23b', '#22c55e', '#ff8a00', '#a855f7', '#00d1d1', '#ff5fb7', '#ffffff', '#1f2937', '#8b5a2b', '#9be15d'];
const order0 = (n) => Array.from({ length: n }, (_, i) => i);
export const AI_NAMES = ['Zoom', 'Turbo', 'Flash', 'Rocket', 'Comet', 'Blaze', 'Bolt', 'Dash', 'Nitro', 'Sparky', 'Whizz', 'Vroom'];

// ---- what stands in the way --------------------------------------------------

// circles and wall segments the cars bump into; anything standing on the road
// is passed under (a hotel over the track, a bridge)
// Barriers with a catch fence on the outside of the corners, BARRIER_GAP
// metres of run-off beyond the road's edge – not on bridges, in water, along
// the pits, where another part of the track or a building is in the way.
// Shared by the world (to draw them) and the colliders (to hit them).
export const BARRIER_GAP = 13;
export function barrierRuns(circuit, T) {
  if (!T) return [];
  const ground = decodeGround(circuit.ground);
  const off = T.width / 2 + BARRIER_GAP;
  const pr = pitRange(T);
  const inPit = new Uint8Array(T.n);
  for (let i = wrap(T, pr.entry - 8), n = 0; n < T.n; i = wrap(T, i + 1), n++) { inPit[i] = 1; if (i === wrap(T, pr.exit + 8)) break; }
  const want = new Uint8Array(T.n * 2);
  for (let i = 0; i < T.n; i++) {
    if (Math.abs(T.k[i]) < 1 / 170) continue;
    const bit = T.k[i] > 0 ? 0 : 1; // the outside of the corner
    for (let o = -10; o <= 10; o++) want[wrap(T, i + o) * 2 + bit] = 1;
  }
  const solid = circuit.props.filter((p) => !['bush', 'flowers', 'marshal', 'balloon'].includes(p.t));
  const runs = [];
  for (const bit of [0, 1]) {
    const side = bit ? 1 : -1;
    const ok = new Uint8Array(T.n);
    for (let i = 0; i < T.n; i++) {
      if (!want[i * 2 + bit] || T.h[i] > 0.4) continue;
      if (inPit[i] && side === T.pit.side) continue;
      const x = T.x[i] + T.nx[i] * side * off, y = T.y[i] + T.ny[i] * side * off;
      if (Math.abs(x) > HALF - 3 || Math.abs(y) > HALF - 3) continue;
      if (groundAt(ground, x, y) === GROUND.water) continue;
      if (nearest(T, x, y).d < off - 1.5) continue;
      if (solid.some((p) => (p.t === 'wall' ? Math.hypot((p.x + (p.x2 ?? p.x)) / 2 - x, (p.y + (p.y2 ?? p.y)) / 2 - y) : Math.hypot(p.x - x, p.y - y)) < footprint(p) + 3)) continue;
      ok[i] = 1;
    }
    let start = ok.indexOf(0);
    if (start < 0) { runs.push({ side, off, idx: Array.from({ length: T.n + 1 }, (_, i) => i % T.n) }); continue; }
    let run = [];
    for (let n = 1; n <= T.n; n++) {
      const i = (start + n) % T.n;
      if (ok[i]) run.push(i);
      else { if (run.length >= 8) runs.push({ side, off, idx: run }); run = []; }
    }
  }
  return runs;
}

// The tribunes: stepped stands for the spectators. A long covered one along the start straight (the side away
// from the pits) and open ones behind the barriers on the outside of the longest corners; only where the ground
// is free: no water, no other piece of road, nothing the child has put there, not on a bridge or a bank.
// Each: { side, lat (its front, from the centre line), rows, roof, idx (consecutive samples), base (the ground
// under it at each) }. One function for the picture, the people on it and the walls a car hits.
export const STAND = { rise: 0.55, depth: 1.05, wall: 0.9, rail: 1.0 };
export function standsOf(circuit, T, terrain, runs = null) {
  if (!T || !terrain) return [];
  runs = runs || barrierRuns(circuit, T);
  const half = T.width / 2, out = [];
  const solid = circuit.props.filter((p) => !['bush', 'flowers', 'marshal', 'balloon'].includes(p.t));
  const segD = (x, y, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1, u = clamp(((x - ax) * dx + (y - ay) * dy) / l, 0, 1); return Math.hypot(x - ax - dx * u, y - ay - dy * u); };
  const at = (i, side, lat) => [T.x[i] + T.nx[i] * side * lat, T.y[i] + T.ny[i] * side * lat];
  const clear = (i, side, lat) => {
    const [x, y] = at(i, side, lat);
    if (Math.abs(x) > HALF - 3 || Math.abs(y) > HALF - 3 || waterAt(terrain, x, y) !== null) return false;
    if (nearest(T, x, y).d < lat - 1.5) return false;          // (another piece of road is nearer than this one)
    for (const p of solid) {
      if (p.t === 'wall') { if (segD(x, y, p.x, p.y, p.x2 ?? p.x, p.y2 ?? p.y) < 3) return false; }
      else if (Math.hypot(p.x - x, p.y - y) < footprint(p) + 2) return false;
    }
    return true;
  };
  const fits = (i, side, lat, rows) => {
    if (T.h[i] > 0.4 || isSpan(T, i)) return false;
    const back = lat + rows * STAND.depth + 1;
    if (side * T.k[i] > 0 && Math.abs(T.k[i]) * back > 0.45) return false;       // (the inside of a tight corner: no room to fan out)
    for (const l of [lat, (lat + back) / 2, back]) if (!clear(i, side, l)) return false;
    const [mx, my] = at(i, side, (lat + back) / 2);
    return Math.abs(groundH(terrain, mx, my) - T.h[i]) < 1.5;
  };
  // of these samples (in order round the lap): the runs that fit, cut into stands with an aisle between
  const cut = (idx, side, lat, rows, roof, len, most) => {
    let run = [], made = 0;
    const flush = () => {
      while (run.length >= 5 && made < most) {
        const part = run.splice(0, len);
        if (part.length >= 5) { out.push({ side, lat, rows, roof, idx: part, base: part.map((i) => { const [mx, my] = at(i, side, lat + rows * STAND.depth / 2); return groundH(terrain, mx, my); }) }); made++; }
        run.shift();
      }
      run = [];
    };
    for (const i of idx) { if (fits(i, side, lat, rows)) run.push(i); else flush(); }
    flush();
    return made;
  };
  // the start straight
  const main = Array.from({ length: 27 }, (_, k) => wrap(T, T.start - 13 + k));
  const sides = T.pit ? [-T.pit.side] : [1, -1];
  for (const side of sides) if (cut(main, side, half + 9, 6, true, 13, 2)) break;
  // the corners: the longest barriers first
  let left = 3;
  for (const r of [...runs].sort((a, b) => b.idx.length - a.idx.length)) {
    if (left <= 0 || r.idx.length < 9) break;
    const mid = r.idx.length >> 1, idx = r.idx.slice(Math.max(1, mid - 5), Math.min(r.idx.length - 1, mid + 5));
    // (not where the start straight's own stand already is)
    if (out.some((s) => s.side === r.side && s.idx.some((i) => idx.includes(i)))) continue;
    left -= cut(idx, r.side, r.off + 2.2, 4, false, 10, 1);
  }
  return out;
}

export function buildColliders(circuit, T, terrain = null) {
  const circles = [], walls = [];
  // the tribunes: their front and their two ends
  for (const s of standsOf(circuit, T, terrain)) {
    const back = s.lat + s.rows * STAND.depth + 0.4, P = (i, lat) => [T.x[i] + T.nx[i] * s.side * lat, T.y[i] + T.ny[i] * s.side * lat];
    for (let k = 1; k < s.idx.length; k++) walls.push([...P(s.idx[k - 1], s.lat - 0.2), ...P(s.idx[k], s.lat - 0.2)]);
    for (const i of [s.idx[0], s.idx[s.idx.length - 1]]) walls.push([...P(i, s.lat - 0.2), ...P(i, back)]);
  }
  for (const p of circuit.props) {
    if (p.t === 'wall') { walls.push([p.x, p.y, p.x2 ?? p.x, p.y2 ?? p.y]); continue; }
    if (['marshal', 'balloon', 'bush', 'flowers'].includes(p.t)) continue;
    const big = p.t.startsWith('lm:') || ['hotel', 'block', 'skyscraper', 'waterfront', 'grandstand', 'house', 'ferris', 'fountain'].includes(p.t);
    const r = big ? footprint(p) * 0.72 : Math.min(1.4, footprint(p) * 0.45);
    if (T) {
      const q = nearest(T, p.x, p.y);
      if (q.d < r + T.width / 2 + 1) continue; // over the road: the road goes under it
    }
    circles.push([p.x, p.y, r]);
  }
  // a coarse grid so a car checks only what's near it
  const G = 60, cell = (2 * HALF) / G, grid = new Map();
  const key = (i, j) => j * G + i;
  const add = (x0, y0, x1, y1, item) => {
    const i0 = clamp(Math.floor((Math.min(x0, x1) + HALF) / cell), 0, G - 1), i1 = clamp(Math.floor((Math.max(x0, x1) + HALF) / cell), 0, G - 1);
    const j0 = clamp(Math.floor((Math.min(y0, y1) + HALF) / cell), 0, G - 1), j1 = clamp(Math.floor((Math.max(y0, y1) + HALF) / cell), 0, G - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = key(i, j);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(item);
    }
  };
  for (const r of barrierRuns(circuit, T)) {
    for (let k = 1; k < r.idx.length; k++) {
      const i = r.idx[k - 1], j = r.idx[k];
      walls.push([T.x[i] + T.nx[i] * r.side * r.off, T.y[i] + T.ny[i] * r.side * r.off, T.x[j] + T.nx[j] * r.side * r.off, T.y[j] + T.ny[j] * r.side * r.off]);
    }
  }
  // (padded by a car's length: a car is looked up by its centre)
  for (const c of circles) add(c[0] - c[2] - 4, c[1] - c[2] - 4, c[0] + c[2] + 4, c[1] + c[2] + 4, { c });
  for (const w of walls) add(Math.min(w[0], w[2]) - 4, Math.min(w[1], w[3]) - 4, Math.max(w[0], w[2]) + 4, Math.max(w[1], w[3]) + 4, { w });
  return { circles, walls, near: (x, y) => grid.get(key(clamp(Math.floor((x + HALF) / cell), 0, G - 1), clamp(Math.floor((y + HALF) / cell), 0, G - 1))) || [] };
}

// Overtake / DRS activation points: the circuit's own, or one at the start of
// each of the two longest straights
export function zonesOf(circuit, T) {
  if (circuit.zones && circuit.zones.length) return circuit.zones.map((z) => wrap(T, Math.round(z.u * T.n)));
  const runs = [];
  let run = 0;
  for (let i = 0; i < 2 * T.n; i++) {
    if (Math.abs(T.k[i % T.n]) < 1 / 200) run++;
    else { if (run > 30 && i - run < T.n) runs.push({ at: wrap(T, i - run + 4), len: run }); run = 0; }
  }
  runs.sort((a, b) => b.len - a.len);
  const out = [];
  for (const r of runs) if (out.every((o) => Math.abs(o - r.at) > 60)) out.push(r.at);
  return out.slice(0, 2);
}

// Where the wings may lie flat (straight mode), a flag per sample: the child's own zones when the circuit has
// any (each from its u, len metres on), or else the stretches the car picks for itself (line.js: straightZones).
export function sZonesOf(circuit, T) {
  const zs = circuit && circuit.szones;
  if (!zs || !zs.length) return straightZones(T);
  const out = new Uint8Array(T.n);
  for (const z of zs) {
    const a = wrap(T, Math.round(z.u * T.n)), n = Math.min(T.n - 1, Math.round((z.len || 150) / STEP));
    for (let k = 0; k <= n; k++) out[wrap(T, a + k)] = 1;
  }
  return out;
}

// ---- making a race -------------------------------------------------------------

// players: [{ id, name, color, human: true, local: bool, number }] – the computer
// cars are added by the rules' `ai` count
export function makeRace(circuit, players = [], opts = {}) {
  // (the track and the ground under it, made as the world makes them: one function for both)
  const { T, ground, terrain } = landOf(circuit);
  if (!T) return null;
  const rules = circuit.rules;
  const R = rng(opts.seed ?? circuit.seed ?? 1);
  // (the racing line and the speeds it allows, worked out now and not in the first corner)
  racingLine(T); speedProfile(T);
  const race = {
    t: 0, phase: 'grid', lightsT: 0, goAt: LIGHTS + 0.4 + R() * 0.8, doneT: 0,
    T, rules, circuit,
    ground, terrain,
    col: buildColliders(circuit, T, terrain),
    zones: zonesOf(circuit, T),
    cars: [], events: [], yellows: [], finishOrder: [], leaderDone: false,
    // the safety car: '' racing, 'vsc' everyone slows, 'sc' the field queues behind it, 'in' it comes in this lap
    sc: { state: '', prog: 0, v: 0, until: 0, cool: 0, n: 0 },
    host: opts.host !== false,
    // the weather as it is now (weather.js): a pure function of the rules, the city's climate, this seed and
    // the race's clock, so every player of a room has the same
    seed: opts.seed ?? circuit.seed ?? 1, biome: (CITY[circuit.city] || {}).biome || 'temperate',
  };
  race.air = weatherAt(rules, race.biome, race.seed, 0);
  race.wx = race.air.kind;
  const humans = players.slice(0, 12);
  const nAI = clamp(Math.min(rules.ai, 12 - humans.length), 0, 12);
  // (the computer drivers' names: the player's own for them, if they gave any)
  const aiNames = Array.isArray(opts.aiNames) ? opts.aiNames : [];
  const list = [...humans.map((p) => ({ ...p, human: true })), ...Array.from({ length: nAI }, (_, k) => ({
    id: 'ai' + k, name: aiNames[k] || AI_NAMES[k % AI_NAMES.length], human: false, local: race.host,
  }))];
  // numbers: a player's own stands (the first to claim it), every other car takes the next free one
  const taken = new Set();
  for (const p of list) if (p.human && Number.isInteger(p.number) && !taken.has(p.number)) taken.add(p.number); else delete p.number;
  let free = 1;
  for (const i of order0(list.length)) { const p = list[i]; if (p.number == null) { while (taken.has(free)) free++; p.number = free; taken.add(free); } }
  // computer cars start ahead in the fun preset so a child catches them up; humans at the back otherwise random
  const order = list.map((_, i) => i);
  if (!rules.catchup) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  else order.sort((a, b) => (list[a].human ? 1 : 0) - (list[b].human ? 1 : 0));
  const usedColors = new Set(humans.map((h) => h.color));
  let ci = 0;
  order.forEach((idx, slot) => {
    const p = list[idx];
    let color = p.color;
    if (!color) { while (usedColors.has(COLORS[ci % COLORS.length])) ci++; color = COLORS[ci++ % COLORS.length]; usedColors.add(color); }
    const car = newCar(race, { ...p, color }, slot);
    car.skill = p.human ? 1 : AI_LEVELS[rules.aiLevel] * (0.97 + R() * 0.05);
    // (a slower driver's car has a little less power too: a child keeps up on the straights)
    car.power = p.human ? 1 : 0.6 + 0.4 * Math.min(1, car.skill);
    race.cars.push(car);
  });
  boxCars(race);
  return race;
}

// Each car's box in the pits (and its garage behind it): in the order of the numbers, from the way in.
// With more cars than garages two share one, and the second waits behind the first (pitDrive).
export function boxCars(race) {
  const n = pitBays(race.T).length;
  [...race.cars].sort((a, b) => (a.number || 0) - (b.number || 0)).forEach((c, k) => { c.pit.box = n ? k % n : 0; });
}

function newCar(race, p, slot) {
  const { T, rules } = race;
  const g = gridSlot(T, slot);
  const q = pointAt(T, g.f, g.lat);
  // (the tyre for the road as it is at the start: rain tyres when the weather is one that changes, or when the rules list them)
  const wetStart = race.air.wet > 0.5 && race.air.snow < 0.5;
  const compound = (rules.weather === 'changing' && tyreFor(race.air, tyresOf(rules))) || (wetStart && rules.compounds.includes('inter') ? 'inter' : (rules.compounds.includes('medium') ? 'medium' : rules.compounds[0]));
  return {
    id: p.id, name: p.name || 'Racer', team: p.team || '', color: p.color, number: p.number, human: !!p.human, local: !!p.local,
    x: q.x, y: q.y, h: q.h, yaw: Math.atan2(q.ty, q.tx), v: 0, vl: 0, yr: 0, steer: 0, thr: 0, brk: 0, roll: 0, pitch: 0,
    gear: 1, rpm: CAR.idle, gn: G, ax: 0, ay: 0, slipF: 0, slipR: 0, use: 0, wheelspin: 0, locked: 0,
    i: Math.floor(g.f), lat: g.lat, prog: -(T.s[T.start] - T.s[Math.floor(g.f)] + T.length) % T.length, lap: 0,
    surface: 'road', finished: false, finishT: 0, place: slot + 1, lapStart: 0, lapTimes: [], best: 0,
    tyre: { c: compound, wear: 0, next: rules.compounds.find((c) => c !== compound) || compound },
    energy: 1, boosting: false, ot: { ready: false, active: false, left: 0 }, drs: false, aero: 0,
    pit: { want: false, state: '', t: 0, stops: 0, box: 0, work: 0, quick: 0, fuelling: false, hold: false }, spin: 0, respawn: 0, ghost: 0, stuck: 0, wrong: 0,
    // (fuel: 1 a full tank. A race shorter than a tank starts with what it needs and a little over.)
    fuel: rules.fuel ? Math.min(1, (rules.laps * 1.06 + 0.1) / tankLaps(rules)) : 1, burnK: 0.92, crew: '',
    damage: 0, flag: '', offT: 0, aiWobble: 0, aiSide: 0, lastHit: 0,
  };
}

// ---- one step ------------------------------------------------------------------

// inputs: Map id → { steer, thr, brk, boost, ot, pit }
// The race's clock against the screen's. The race runs in ticks of DT (and the car's own physics in steps
// of 1/240 s inside each: vehicle.js), whatever the screen does: a frame that took `real` seconds is owed
// real / DT ticks, a slow screen gets several a frame, a quick one (120 Hz) one every other frame.
//   clock: { acc } (seconds owed and not yet run)   → how many ticks to run now
// After them, shownAt(clock) says how far between the last two ticks the picture is to be drawn (0..1), so
// that what is seen moves evenly at any frame rate.
// (LAG: no more than a quarter of a second is ever caught up in one frame: below four frames a second the
// race slows down instead of leaping. A frame of more than a second was no frame: the page was away.)
export const LAG = 0.25;
export function ticksDue(clock, real) {
  if (!(real > 0)) return 0;
  if (real > 1) real = DT;
  clock.acc = Math.min((clock.acc || 0) + real, LAG);
  const n = Math.floor(clock.acc / DT + 1e-9);
  clock.acc = Math.max(0, clock.acc - n * DT);
  return n;
}
export const shownAt = (clock) => Math.min(1, Math.max(0, (clock.acc || 0) / DT));
// A car's pose for the picture: before a tick `keepPose` notes where it is; `showPose(car, a)` puts it a of
// the way from there to where the tick left it (the shortest way round for the heading; not across a jump,
// as when it is put back on the road) and notes the truth; `truePose` gives the truth back before the next tick.
const POSE = ['x', 'y', 'h', 'pitch', 'roll'];
export function keepPose(car) {
  const p = car.pose0 || (car.pose0 = {});
  for (const k of POSE) p[k] = car[k] || 0;
  p.yaw = car.yaw;
}
export function showPose(car, a) {
  const p = car.pose0;
  if (!p || car.shown) return;
  const t = car.pose1 || (car.pose1 = {});
  for (const k of POSE) t[k] = car[k];
  t.yaw = car.yaw;
  car.shown = true;
  if (a >= 1 || Math.hypot(car.x - p.x, car.y - p.y) > 6) return;
  for (const k of POSE) if (t[k] !== undefined) car[k] = p[k] + (t[k] - p[k]) * a;
  car.yaw = p.yaw + Math.atan2(Math.sin(t.yaw - p.yaw), Math.cos(t.yaw - p.yaw)) * a;
}
export function truePose(car) {
  if (!car.shown) return;
  const t = car.pose1;
  for (const k of POSE) if (t[k] !== undefined) car[k] = t[k];
  car.yaw = t.yaw;
  car.shown = false;
}

export function step(race, inputs, dt = DT) {
  race.t += dt;
  race.events.length = 0;
  if (race.phase === 'grid') return;
  if (race.phase === 'lights') {
    race.lightsT += dt;
    const lit = Math.min(5, Math.floor(race.lightsT / (LIGHTS / 5)) + 1);
    if (lit !== race.lit) { race.lit = lit; race.events.push({ type: 'light', n: lit }); }
    if (race.lightsT >= race.goAt) {
      race.phase = 'race'; race.lit = 0; race.raceT0 = race.t;
      for (const c of race.cars) c.lapStart = race.t;
      race.events.push({ type: 'go' });
    }
  }
  const racing = race.phase === 'race' || race.phase === 'done';
  // the weather now (its clock starts with the race)
  race.wxT = racing ? race.t - race.raceT0 : 0;
  weatherAt(race.rules, race.biome, race.seed, race.wxT, race.air);
  if (race.air.kind !== race.wx) { race.events.push({ type: 'weather', kind: race.air.kind, was: race.wx }); race.wx = race.air.kind; }
  for (const car of race.cars) {
    if (!car.local) continue;
    let inp = inputs.get(car.id) || NO_INPUT;
    const robot = !car.human || car.finished, aids = robot ? AI_AIDS : aidsOf(race.rules);
    pitWall(race, car, robot || !!aids.pit);
    if (robot) inp = aiInput(race, car);
    else inp = assisted(race, car, inp, aids);
    // on the grid the cars wait: no creeping, no rolling back (the engine can rev)
    if (!racing) {
      car.v = 0; car.vl = 0; car.yr = 0; car.thr = inp.thr || 0; car.steer = 0; car.gear = 1;
      car.rpm += (CAR.idle + (CAR.launch - CAR.idle) * car.thr - car.rpm) * Math.min(1, dt * 8);
      continue;
    }
    moveCar(race, car, inp, dt, aids);
  }
  bumpCars(race);
  if (racing) raceLogic(race, dt);
  if (racing) safetyCar(race, dt);
}

// ---- the safety car ------------------------------------------------------------------------------
// After a big crash (a car in the water, a hard hit, a car stuck) the host may
// send out a Virtual Safety Car (everyone slows to a set pace) or the Safety
// Car (it drives a lap ahead of the leader, the field queues behind it, no
// overtaking), then "in this lap", then green. Every screen caps its own cars.
export const VSC_V = 36;             // m/s under a VSC (~130 km/h)
export const SC_V = 34;             // the safety car's pace
const SC_GAP = 14;                  // m between cars in the queue

export function incident(race, want) {
  const { rules, sc } = race;
  if (!race.host || race.phase !== 'race' || rules.safetyCar === 'off' || sc.state || race.t < sc.cool || sc.n >= 2) return;
  if (race.t - race.raceT0 < 8) return;
  const lead = race.cars.reduce((a, c) => (!c.finished && (!a || c.prog > a.prog) ? c : a), null);
  if (!lead || lead.lap >= rules.laps - 1) return; // (not on the last lap)
  const kind = rules.safetyCar === 'both' ? want : rules.safetyCar;
  sc.n++;
  if (kind === 'vsc') { sc.state = 'vsc'; sc.until = race.t + 18; }
  else {
    sc.state = 'sc'; sc.prog = lead.prog + 140; sc.v = SC_V;
    sc.until = race.t + Math.min(50, Math.max(28, race.T.length * 0.85 / SC_V));
  }
  race.events.push({ type: sc.state });
}

function safetyCar(race, dt) {
  const { sc, T } = race;
  if (!sc.state) return;
  if (sc.state !== 'vsc') sc.prog += sc.v * dt;
  if (!race.host) return; // (a guest's screen follows the host's)
  const over = () => { sc.state = ''; sc.cool = race.t + 45; race.events.push({ type: 'green' }); };
  if (race.leaderDone) return over();
  if (sc.state === 'vsc' && race.t > sc.until) over();
  else if (sc.state === 'sc' && race.t > sc.until) { sc.state = 'in'; sc.until = race.t + 30; race.events.push({ type: 'scIn' }); }
  else if (sc.state === 'in') {
    // it turns into the pit lane at its entry
    const d = ahead(T, Math.round(scSample(race)) % T.n, pitRange(T).entry);
    if ((d >= 0 && d < 3) || race.t > sc.until) over();
  }
}

// where the safety car is, as a (fractional) sample of the track: progress
// counts from the start line, the samples from the track's first point
// (back: metres behind where it is, for a picture drawn between two ticks)
export function scSample(race, back = 0) {
  const { T, sc } = race;
  const s = (((T.s[T.start] + sc.prog - back) % T.length) + T.length) % T.length;
  return (s / T.length) * T.n;
}

// how fast a car may go while the safety car is out
export function scCap(race, car) {
  const { sc, T } = race;
  if (!sc.state || car.pit.state || car.finished) return Infinity;
  if (sc.state === 'vsc') return VSC_V;
  // queue behind whatever is next ahead on the road: a car or the safety car
  const L = T.length, fwd = (p) => ((p - car.prog) % L + L) % L;
  let d = fwd(sc.prog), v = sc.v;
  for (const o of race.cars) {
    // (not behind a car that is off the road or stopped: the queue goes past a wreck)
    if (o === car || o.pit.state || o.finished || o.respawn > 0 || Math.abs(o.lat) > T.width / 2 + 2 || (o.v < 3 && o.stuck > 0.3)) continue;
    const g = fwd(o.prog);
    if (g > 0.5 && g < d) { d = g; v = Math.max(0, o.v); }
  }
  if (d > 260) return TOP * 0.75;              // (far back: catching up, but not racing)
  return Math.max(4, Math.min(TOP * 0.75, v + (d - SC_GAP) * 0.6));
}

export const NO_INPUT = { steer: 0, thr: 0, brk: 0, boost: false, ot: false, sm: false };

export function startLights(race) {
  if (race.phase !== 'grid') return;
  race.phase = 'lights'; race.lightsT = 0; race.lit = 0;
}

// what is under a point of the car: (x, y), lat metres across the road at the car's sample q
function surfaceAt(race, car, q, x, y, lat) {
  const { T } = race;
  const half = T.width / 2;
  const a = Math.abs(lat);
  if (car.pit.state) return 'road';
  if (a <= half) return 'road';
  if (a <= half + 2.2) return 'kerb';
  // the pit lane is road
  const pr = pitRange(T);
  if (Math.sign(lat) === T.pit.side && a < T.pit.offset + PITS.front && ahead(T, pr.entry, q.i) <= ahead(T, pr.entry, pr.exit)) return 'road';
  const g = groundAt(race.ground, x, y);
  // (water where it stands: a bank or a pier in a painted lake is dry land)
  if (g === GROUND.water) return waterAt(race.terrain, x, y) === null ? 'grass' : 'water';
  if (g === GROUND.sand) return 'sand';
  if (g === GROUND.gravel) return 'sand';
  if (g === GROUND.plaza) return 'plaza';
  return 'grass';
}
// Surfaces: [grip as a share of asphalt's, rolling resistance as a share of the car's weight].
// A slick on grass has about a third of its grip; gravel grips little and drags the car down fast
// (that is what a gravel trap is for). "gentle" is kinder ground for small children.
const SURFACE = {
  normal: { road: [1, 0.015], kerb: [0.92, 0.022], plaza: [0.9, 0.02], grass: [0.42, 0.08], sand: [0.45, 0.32], water: [0.42, 0.08] },
  gentle: { road: [1, 0.015], kerb: [0.95, 0.02], plaza: [0.92, 0.02], grass: [0.6, 0.05], sand: [0.6, 0.2], water: [0.6, 0.05] },
};
// the tyres' grip in this weather, at their wear, as a share of a fresh slick's on a dry road
export function tyreMu(race, car) {
  const c = car.tyre.c, comp = COMPOUNDS[c] || COMPOUNDS.medium;
  // (a slick on a wet road has little to offer; a rain tyre on a dry one overheats: weather.js, for the road as it is now)
  const mu = roadGrip(c, comp.grip, race.air || airOf(race.rules.weather));
  const wear = car.tyre.wear;
  return mu * (1 - 0.08 * wear - (wear > 0.7 ? (0.25 * (wear - 0.7)) / 0.3 : 0));
}
// the wings as they are now: an open flap, wings laid flat (straight mode) and a tow cut drag (and some
// downforce), damage costs both. (A car with its wings flat has less air to lose behind another: less of a tow.)
function aeroOf(car) {
  const d = car.damage || 0, a = car.drs ? 0 : car.aero || 0;
  return { downK: (car.drs ? 0.82 : 1) * (1 - (1 - STRAIGHT.down) * a) * (car.tow ? 0.92 : 1) * (1 - 0.3 * d), dragK: (car.drs ? 0.75 : 1) * (1 - (1 - STRAIGHT.drag) * a) * (car.tow ? 0.8 + 0.08 * a : 1) * (1 + 0.3 * d) };
}
// Straight mode and corner mode (the 2026 cars): in a zone (sZonesOf: the child's own, or line.js:
// straightZones) the wings lie flat while the car is driven straight and hard on a dry road, and are up again
// the moment the brake is touched, the zone ends, the car turns or slides, or the race is neutralised. Like
// Overtake mode it is not for the first lap: race control enables the two together (race.otOn). With the help
// that works the modes (rules.js: aids.modes) and for the computer's drivers they lie flat by themselves; a
// driver without it asks for it (inp.sm: once to lay them flat, again to raise them), and car.smReady says
// when asking will do something. car.aero: 0 corner mode … 1 straight mode (a fifth of a second to lie down).
function wings(race, car, inp, dt, manual = false) {
  const A = race.air, zone = race.straights || (race.straights = sZonesOf(race.circuit, race.T));
  // (how hard it is turning, m/s², smoothed: the yaw of a car over a bump is no corner)
  const now = Math.abs((car.yr || 0) * car.v), turn = Math.abs(clamp(inp.steer || 0, -1, 1));
  car.side = (car.side || 0) + (now - (car.side || 0)) * Math.min(1, dt * 8);
  const was = !!car.aeroOn, side = car.side;
  // (the button: what counts is the press, not the holding)
  const press = manual && !!inp.sm && !car.smKey;
  car.smKey = manual && !!inp.sm;
  const may = race.phase === 'race' && race.otOn && !race.sc.state && zone[car.i] && !car.pit.state && car.respawn <= 0 && !car.air && !(car.spin > 0)
    && (car.surface === 'road' || car.surface === 'kerb') && (inp.brk || 0) < 0.2 && Math.max(A.wet, A.snow) < 0.3;
  // (they open with the car settled, and once open stay so through a lift or a twitch)
  // (and they are up at once when the wheel is turned in earnest, before the car has answered it)
  const settled = car.v > 18 && side < 8 && turn < 0.3 && Math.abs(car.vl || 0) < 2;
  const stay = car.v > 14 && Math.max(side, now) < 15 && turn < 0.5 && Math.abs(car.vl || 0) < 4;
  let open;
  if (manual) open = may && (was ? stay && !press : press && settled);
  else open = may && (was ? stay : !(car.aeroT > 0) && settled && (inp.thr || 0) > 0.3);
  car.smReady = !!(manual && may && !was && !open && settled);
  // (shut, they stay shut for a good second: no flapping at a dab of the brake)
  if (was && !open) car.aeroT = 1.2; else if (car.aeroT > 0) car.aeroT -= dt;
  car.aeroOn = open;
  car.aero = open ? Math.min(1, (car.aero || 0) + dt * 5) : Math.max(0, (car.aero || 0) - dt * 12);
}
// the speed profile for this car as it is (its tyres, its wings' damage; `k` less grip used, for a slower driver)
function profileOf(race, car, k = 1) {
  const d = car.damage || 0;
  return speedProfile(race.T, tyreMu(race, car) * k, 1 - 0.3 * d, 1 + 0.3 * d);
}

// a hit of `hit` m/s against something solid: the noise, the damage, the marshals
function crash(race, car, hit) {
  if (hit > 6 && race.t - car.lastHit > 0.5) {
    car.lastHit = race.t;
    race.events.push({ type: 'bonk', car: car.id, power: hit, x: car.x, y: car.y });
    if (race.rules.damage) car.damage = Math.min(1, car.damage + hit / 110);
    if (hit > 18) addYellow(race, car.i);
    if (hit > 40) incident(race, 'vsc');
  }
}

function moveCar(race, car, inp, dt, aids) {
  const { T, rules } = race;
  if (car.ghost > 0) car.ghost -= dt;
  // being put back on the road after a splash
  if (car.respawn > 0) {
    car.respawn -= dt;
    car.v *= 0.9; car.vl = 0; car.yr = 0; car.aero = 0; car.aeroOn = false;
    if (car.respawn <= 0) placeOnTrack(race, car);
    return;
  }
  // pit lane: the car drives itself (the crew does the rest)
  if (car.pit.state) return pitDrive(race, car, dt);

  // what the wheels stand on: the left pair and the right pair each on their own ground
  const q0 = nearest(T, car.x, car.y, car.i);
  const sx = -Math.sin(car.yaw) * 0.8, sy = Math.cos(car.yaw) * 0.8, across = sx * T.nx[q0.i] + sy * T.ny[q0.i];
  const surf = surfaceAt(race, car, q0, car.x, car.y, q0.lat);
  car.surface = surf;
  if (surf === 'water') {
    car.respawn = 1.3; car.ghost = 2.8;
    race.events.push({ type: 'splash', car: car.id, x: car.x, y: car.y });
    addYellow(race, car.i);
    incident(race, 'sc');
    return;
  }
  const S = SURFACE[rules.offTrack] || SURFACE.normal;
  const [gL, rL] = S[surfaceAt(race, car, q0, car.x + sx, car.y + sy, q0.lat + across)], [gR, rR] = S[surfaceAt(race, car, q0, car.x - sx, car.y - sy, q0.lat - across)];
  const comp = COMPOUNDS[car.tyre.c] || COMPOUNDS.medium;
  const mu = tyreMu(race, car) * (gL + gR) * 0.5;

  // help from the rules
  const boostOn = rules.boost && inp.boost && car.energy > 0.02 && inp.thr > 0.2;
  car.boosting = boostOn;
  if (boostOn) car.energy = Math.max(0, car.energy - 0.3 * dt);
  else car.energy = Math.min(1, car.energy + (0.02 + 0.22 * inp.brk) * rules.boostRegen * dt);
  if (car.ot.ready && rules.overtake === 'overtake' && (inp.ot || !car.human || aids.modes) && !car.ot.active) { car.ot.active = true; car.ot.ready = false; race.events.push({ type: 'otOn', car: car.id }); }
  if (car.ot.active) { car.ot.left -= car.v * dt; if (car.ot.left <= 0) car.ot.active = false; }
  if (car.drs && (inp.brk > 0.2 || car.ot.left <= 0)) car.drs = false;
  if (car.drs) car.ot.left -= car.v * dt;
  if (activeAero(rules)) wings(race, car, inp, dt, car.human && aids !== AI_AIDS && !aids.modes && !inp.modes);

  // the pedals (a foot takes a moment), held to the safety car's pace when it is out
  let thr = clamp(inp.thr || 0, 0, 1), brk = clamp(inp.brk || 0, 0, 1);
  const cap = scCap(race, car);
  if (cap < Infinity) {
    if (car.v > cap - 1.5) thr = Math.min(thr, car.v > cap ? 0 : 0.3);
    if (car.v > cap + 1) brk = Math.max(brk, clamp((car.v - cap) / 12, 0.12, race.sc.state === 'vsc' ? 0.45 : 0.9));
  }
  // stopped with the brake held: reverse
  const reverse = thr < 0.05 && brk > 0.5 && car.v < 0.5 && Math.abs(car.vl) < 1.5;
  // (with no electronics between the foot and the wheels, a key is a pedal pressed progressively:
  // it takes most of a second to reach the floor, and tapping it holds it part way)
  car.thr += (thr - car.thr) * Math.min(1, dt * (thr < car.thr || aids.tc ? 14 : 2.2));
  car.brk += (brk - car.brk) * Math.min(1, dt * (brk < car.brk || aids.abs ? 18 : 3.5));

  // the wheel: its reach shrinks with speed, as the corner the tyres can hold opens out
  // (without the steering aid it turns well past that, and the fronts scrub)
  const { downK, dragK } = aeroOf(car);
  // (hands: quick at walking pace, and nobody throws the wheel from lock to lock at 300 km/h)
  car.steer += (clamp(inp.steer, -1, 1) - car.steer) * Math.min(1, dt * (aids.steer ? 9 : 9 / (1 + Math.abs(car.v) / 25)));
  let delta = car.steer * steerReach(Math.abs(car.v), mu, downK, aids.steer ? 1 : 1.15);
  if (aids.steer && car.v > 8) {
    // the rear is sliding: the front wheels turn the way the car is going (opposite lock)
    const slide = clamp((Math.abs(car.slipR) - PEAK_SLIP * 0.7) / (PEAK_SLIP * 0.6), 0, 1);
    if (slide > 0) delta = clamp(delta + Math.atan2(car.vl + CAR.front * car.yr, car.v) * 0.85 * slide, -CAR.steerLock, CAR.steerLock);
  }

  // the car moves (vehicle.js)
  const px = car.x, py = car.y;
  drive(car, { delta, thr: car.thr, brk: reverse ? 0 : car.brk, reverse }, {
    mu, crr: (rL + rR) * 0.5, crrL: rL, crrR: rR,
    gn: car.air ? 0 : car.gn, slopeX: GRAV * Math.sin(car.pitch || 0), slopeY: GRAV * Math.sin(car.roll || 0),
    // (a full tank is weight to carry: a twentieth less go; an empty one leaves a car that crawls home)
    dragK, downK, powerK: (car.human ? 1 : car.power * (rules.catchup ? catchup(race, car) ** 2.5 : 1)) * (rules.fuel ? (car.fuel > 0 ? 1 - 0.05 * car.fuel : 0.22) : 1),
    extraPower: (boostOn ? 120e3 : 0) + (car.ot.active ? 90e3 : 0),
    tc: aids.tc, abs: aids.abs, esc: aids.esc,
  }, dt);
  // the plot's edge is a wall
  for (const [over, nx, ny] of [[car.x - (HALF - 3), -1, 0], [-car.x - (HALF - 3), 1, 0], [car.y - (HALF - 3), 0, -1], [-car.y - (HALF - 3), 0, 1]]) {
    if (over > 0) { car.x += nx * over; car.y += ny * over; hitWall(car, car.x - nx, car.y - ny, nx, ny); }
  }

  // where on the road now (a car that cut across the grass onto another piece of road is on that one)
  let q = nearest(T, car.x, car.y, car.i);
  if (Math.abs(q.lat) > T.width / 2 + 3) {
    const g = nearest(T, car.x, car.y);
    if (Math.abs(g.lat) < T.width / 2 + 2 && Math.abs(T.h[g.i] - car.h) < 2) q = g;
  }
  // up on a bridge's deck (by the car's own height: a car on the grass below is not): its rails are walls.
  // (Road over water is a deck too. There the land beside it is at the road's height, so only a car at the
  // rail from the road's side is held: one in the water beside the bridge is not pulled onto it.)
  const onBridge = deckOf(race.terrain, T)[q.i] && car.h > T.h[q.i] - 1.5, railAt = T.width / 2 + RAIL - PARAPET - 0.95;
  if (onBridge && Math.abs(q.lat) > railAt && (isSpan(T, q.i) || Math.abs(q.lat) < railAt + 2.5)) {
    const side = Math.sign(q.lat), over = Math.abs(q.lat) - railAt, nx = -T.nx[q.i] * side, ny = -T.ny[q.i] * side;
    car.x += nx * over; car.y += ny * over; q.lat = side * railAt;
    crash(race, car, hitWall(car, car.x - nx * 0.95, car.y - ny * 0.95, nx, ny, 0.1, 0.25));
  }
  let d = q.dist - (car.lastDist ?? q.dist);
  if (d > T.length / 2) d -= T.length; else if (d < -T.length / 2) d += T.length;
  car.prog += d;
  car.lastDist = q.dist;
  car.i = q.i; car.lat = q.lat;
  // the ground under the car: a step too tall to drive up is a wall (the ground rising that much in one
  // step – a bridge's side, a deck's edge; a car that's somehow below the ground is lifted onto it instead)
  const ground = groundUnder(race, car.x, car.y, q.i, car.h);
  if (!car.air && ground > car.h + 0.7 && ground - groundUnder(race, px, py, q.i, car.h) > 0.7) {
    const dx = px - car.x, dy = py - car.y, dl = Math.hypot(dx, dy) || 1, nx = dx / dl, ny = dy / dl;
    car.x = px; car.y = py;
    crash(race, car, hitWall(car, car.x - nx * 0.95, car.y - ny * 0.95, nx, ny, 0.1, 0.3));
  } else verticalMotion(race, car, ground, dt, downK);
  attitude(race, car);

  // tyres wear: by how much of their grip is asked of them, far more when they slide
  const speed = Math.hypot(car.v, car.vl);
  // (a rain tyre on a road that has dried overheats, and is gone in a lap or two)
  const hot = car.tyre.c === 'wet' || car.tyre.c === 'inter' ? 1 + 2.2 * (1 - Math.min(1, Math.max(race.air.wet, race.air.snow) * 1.6)) : 1;
  if (rules.tyreWear > 0 && race.phase === 'race') car.tyre.wear = Math.min(1, car.tyre.wear + dt * rules.tyreWear * comp.wear * hot * (0.0019 + 0.0032 * car.use * car.use + 0.015 * (car.wheelspin + car.locked)));
  // fuel: burnt by the distance and by the foot (lifting early saves some; the boost costs more)
  if (rules.fuel && race.phase === 'race' && !car.finished && car.fuel > 0) {
    const rate = (0.3 + 0.75 * car.thr) * (car.boosting ? 1.25 : 1);
    car.fuel = Math.max(0, car.fuel - ((speed * dt) / (tankLaps(rules) * T.length)) * rate);
    // (how this driver burns it, against the tank's nominal laps: what the pit wall reckons with)
    if (speed > 10) car.burnK += (rate - car.burnK) * Math.min(1, dt / 25);
    if (car.fuel <= 0) race.events.push({ type: 'fuelOut', car: car.id });
  }

  // a spin: the car going more sideways than forwards (the marshals wave yellow)
  if (speed > 12 && Math.abs(car.vl) > Math.abs(car.v) * 0.7) {
    if (car.spin <= 0) { race.events.push({ type: 'spin', car: car.id }); addYellow(race, car.i); }
    car.spin = 0.8;
  } else if (car.spin > 0) car.spin -= dt;

  // stuck (behind a building, facing a wall): back on the road
  if (race.phase === 'race' && speed < 2 && inp.thr > 0.3) { car.stuck += dt; if (car.stuck > 2.5) { car.stuck = 0; car.respawn = 0.6; car.ghost = 2.5; incident(race, 'vsc'); } } else car.stuck = 0;
  // going the wrong way
  const fwd = Math.cos(car.yaw) * T.tx[q.i] + Math.sin(car.yaw) * T.ty[q.i];
  if (fwd < -0.4 && car.v > 5) car.wrong += dt; else car.wrong = Math.max(0, car.wrong - dt * 2);

  collideWorld(race, car);
}

// ---- up and down: the ground, gravity, downforce, flying and landing ---------------------------------

// the height of what is under a point: the road and its earth banks, a bridge
// (or, for a car beneath it, the ground under it), else the plain ground
// The height of the ground at (x, y): the land there (terrain.js: flat, earth banks beside raised road,
// cuttings, lake beds; in water a car's wheels go only so deep), or a piece of road that passes there:
// its deck and shoulder, as the world draws them. A bridge's deck only for a car up on it.
export function groundUnder(race, x, y, hint, carH) {
  const { T } = race, G = groundGrid(T);
  let best = standH(race.terrain, x, y);
  const list = G.cells.get(cellKey(Math.floor(x / G.C), Math.floor(y / G.C)));
  if (!list) return best;
  for (const i of list) {
    const dx = x - T.x[i], dy = y - T.y[i];
    const lat = dx * T.nx[i] + dy * T.ny[i];
    if (Math.abs(lat) > G.reach[i]) continue;
    // along this sample's slice of road, to the next sample (widened on a bend's outside, where slices fan out)
    const along = dx * T.tx[i] + dy * T.ty[i], ds = G.ds[i], tol = 0.5 * ds * Math.abs(lat * T.k[i]) + 0.25;
    if (along < -tol || along > ds + tol) continue;
    const j = wrap(T, i + 1);
    if (isSpan(T, i) && carH < T.h[i] - 1.5) continue;
    const u = clamp(along / ds, 0, 1);
    const h = surfaceH(T, i, lat) * (1 - u) + surfaceH(T, j, lat) * u;
    if (h > best) best = h;
  }
  return best;
}
const cellKey = (cx, cy) => (cx + 4096) * 8192 + (cy + 4096);
// which samples' road reaches each 8 m cell (made once per track)
function groundGrid(T) {
  if (T._ground) return T._ground;
  const C = 8, cells = new Map(), reach = new Float32Array(T.n), ds = new Float32Array(T.n);
  for (let i = 0; i < T.n; i++) {
    const j = wrap(T, i + 1);
    reach[i] = T.width / 2 + (isSpan(T, i) ? RAIL : SHOULDER);
    ds[i] = Math.hypot(T.x[j] - T.x[i], T.y[j] - T.y[i]) || STEP;
    const r = reach[i] + ds[i] + 1, mx = (T.x[i] + T.x[j]) / 2, my = (T.y[i] + T.y[j]) / 2;
    for (let cx = Math.floor((mx - r) / C); cx <= Math.floor((mx + r) / C); cx++) {
      for (let cy = Math.floor((my - r) / C); cy <= Math.floor((my + r) / C); cy++) {
        const k = cellKey(cx, cy);
        let l = cells.get(k);
        if (!l) cells.set(k, (l = []));
        l.push(i);
      }
    }
  }
  return (T._ground = { C, cells, reach, ds });
}

// The car's height: it follows the ground while gravity and the wings hold it there, leaves it over a
// crest it is too fast for, lands. car.gn is how hard the ground pushes back (m/s²): its weight, more
// in a dip, less over a crest, nothing in the air. The tyres' grip goes with it.
function verticalMotion(race, car, ground, dt, downK = 1) {
  const T = race.T, L = racingLine(T), i = car.i;
  const aero = downForce(car.v, downK) / CAR.mass, down = GRAV + aero;
  const vh = car.vh || 0;
  // where gravity and the wings alone would take the car this step
  const free = car.h + (vh - down * dt) * dt;
  // On the road itself the road's own shape says how hard the car is pressed onto it: its weight on
  // the slope, less v² × how sharply the road crests (more in a dip), plus the wings. (The ground
  // measured under the car is too rough to difference twice: it would shake the tyres' load.)
  const onRoad = Math.abs(car.lat || 0) < T.width / 2 + 3 && Math.abs(ground - T.h[i]) < 1.5;
  const along = car.v * (Math.cos(car.yaw) * T.tx[i] + Math.sin(car.yaw) * T.ty[i]);
  const weight = GRAV * Math.cos(car.pitch || 0) * Math.cos(car.roll || 0) - (onRoad ? along * along * L.crest[i] : 0);
  // held on the ground: pressed onto the road, or (anywhere) the ground coming up to meet it
  const held = ground >= free || (onRoad && !car.air && weight + aero > 0 && free - ground < 0.5);
  let gn = 0;
  if (held) {
    const impact = car.air ? -vh : 0;
    // its vertical speed is the road's slope × its speed along it; off the road, the ground's own rise
    // (a step up – a kerb, the seam between two pieces of ground – lifts the car but doesn't throw it:
    // the most a slope can push it up is about a third of its speed)
    car.vh = onRoad ? along * L.slope[i] : clamp((ground - car.h) / dt, -40, Math.abs(car.v) * 0.35 + 0.5);
    car.h = ground;
    gn = clamp(weight, 0.3, 5 * GRAV);
    if (car.air) {
      car.air = false;
      // landing: the harder, the more speed it costs
      if (impact > 3) { const k = 1 - Math.min(0.25, impact * 0.015); car.v *= k; car.vl *= k; race.events.push({ type: 'land', car: car.id, power: impact }); }
    }
  } else {
    // the ground falls away faster than the car: it follows its own path down, and is
    // in the air (no grip) once clear of the ground by more than the tyres and springs take up
    car.h = free; car.vh = vh - down * dt;
    car.air = free - ground > 0.08;
    gn = car.air ? 0 : GRAV * 0.5;
  }
  // (the springs: the load follows the ground with a short lag)
  car.gn += (gn - car.gn) * Math.min(1, dt / 0.07);
}

// pitch and roll from the ground under the four wheels (in the air: as it left)
const WHEELBASE = 3.4, AXLE = 1.6;
export function attitude(race, car) {
  if (car.air) { car.pitch = (car.pitch || 0) * 0.995; car.roll = (car.roll || 0) * 0.99; return; }
  const cx = Math.cos(car.yaw), cy = Math.sin(car.yaw), hint = car.i;
  const at = (f, s) => groundUnder(race, car.x + cx * f - cy * s, car.y + cy * f + cx * s, hint, car.h);
  const hf = at(WHEELBASE / 2, 0), hb = at(-WHEELBASE / 2, 0), hl = at(0, AXLE / 2), hr = at(0, -AXLE / 2);
  // (pitch: nose up is positive; roll: positive lowers the side at +lateral) – eased a little, as springs
  // would, so the seam between the road and its bank doesn't flick the car
  const k = car.local === false ? 1 : 0.35;
  car.pitch = (car.pitch || 0) + (Math.atan2(hf - hb, WHEELBASE) - (car.pitch || 0)) * k;
  car.roll = (car.roll || 0) + (Math.atan2(hr - hl, AXLE) - (car.roll || 0)) * k;
}

// Buildings, walls and barriers: the car's three circles against each; the deepest contact pushes
// the car out and gives it the impulse (off its centre, so a glancing hit turns it along the wall).
function collideWorld(race, car) {
  if (car.ghost > 0) return;
  for (const it of race.col.near(car.x, car.y)) {
    let best = 0, bx = 0, by = 0, bnx = 0, bny = 0;
    for (const [cx, cy, cr] of bodyCircles(car)) {
      let ox, oy, reach;
      if (it.c) { ox = it.c[0]; oy = it.c[1]; reach = it.c[2] + cr; }
      else {
        const [x0, y0, x1, y1] = it.w, ex = x1 - x0, ey = y1 - y0;
        const t = clamp(((cx - x0) * ex + (cy - y0) * ey) / (ex * ex + ey * ey || 1), 0, 1);
        ox = x0 + ex * t; oy = y0 + ey * t; reach = cr + 0.6;
      }
      const dx = cx - ox, dy = cy - oy, d = Math.hypot(dx, dy);
      if (d >= reach || d < 1e-6) continue;
      if (reach - d > best) { best = reach - d; bnx = dx / d; bny = dy / d; bx = cx - bnx * cr; by = cy - bny * cr; }
    }
    if (!best) continue;
    car.x += bnx * best; car.y += bny * best;
    crash(race, car, hitWall(car, bx + bnx * best, by + bny * best, bnx, bny));
  }
}

// Car against car: the nearest pair of their circles; both are pushed apart and exchange an impulse
// at the point they touch (equal masses; a little bounce; friction between bodywork).
function bumpCars(race) {
  if (race.rules.collisions === 'ghost') return;
  const cars = race.cars;
  for (let a = 0; a < cars.length; a++) for (let b = a + 1; b < cars.length; b++) {
    const A = cars[a], B = cars[b];
    if (!A.local && !B.local) continue;
    if (A.ghost > 0 || B.ghost > 0 || A.respawn > 0 || B.respawn > 0 || A.pit.state || B.pit.state) continue;
    if (Math.abs(A.h - B.h) > 3) continue; // one on a bridge, one under it
    if ((B.x - A.x) ** 2 + (B.y - A.y) ** 2 > (2 * CAR_R) ** 2) continue;
    let pen = 0, nx = 0, ny = 0, px = 0, py = 0;
    const ca = bodyCircles(A), cb = bodyCircles(B);
    for (const [ax, ay, ar] of ca) for (const [bx, by, br] of cb) {
      const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy);
      if (d >= ar + br || d < 1e-6) continue;
      if (ar + br - d > pen) { pen = ar + br - d; nx = dx / d; ny = dy / d; px = ax + nx * (ar - pen / 2); py = ay + ny * (ar - pen / 2); }
    }
    if (!pen) continue;
    const ka = A.local ? (B.local ? 0.5 : 1) : 0, kb = B.local ? (A.local ? 0.5 : 1) : 0;
    A.x -= nx * pen * ka; A.y -= ny * pen * ka;
    B.x += nx * pen * kb; B.y += ny * pen * kb;
    const rel = hitCars(A, B, px, py, nx, ny, A.local, B.local);
    if (rel > 4 && race.t - (A.lastBump || 0) > 0.4) { A.lastBump = race.t; race.events.push({ type: 'bump', car: A.id, other: B.id, power: rel, x: px, y: py }); }
    if (race.rules.damage && rel > 8) { if (A.local) A.damage = Math.min(1, A.damage + rel / 150); if (B.local) B.damage = Math.min(1, B.damage + rel / 150); }
  }
}

function placeOnTrack(race, car) {
  const { T } = race;
  const q = nearest(T, car.x, car.y, car.i, 60);
  const f = wrap(T, q.i + 3);
  const p = pointAt(T, f, 0);
  car.x = p.x; car.y = p.y; car.h = p.h; car.yaw = Math.atan2(p.ty, p.tx); car.air = false; car.vh = 0;
  car.v = 14; car.vl = 0; car.yr = 0; car.gear = 0; car.gn = GRAV; car.spin = 0; car.steer = 0;
  car.lastDist = T.s[f]; car.i = f;
  race.events.push({ type: 'respawn', car: car.id });
}

// ---- the pit lane -----------------------------------------------------------------

function pitDrive(race, car, dt) {
  const { T } = race;
  const pr = pitRange(T);
  const side = T.pit.side, off = T.pit.offset;
  const st = car.pit;
  st.t += dt;
  // how far into the pit lane, and the lateral position along it: down the fast lane, and across into its
  // own box in front of its garage for the stop (track.js: pitBays)
  const into = ahead(T, pr.entry, car.i) + (car.fracI || 0) * STEP, len = ahead(T, pr.entry, pr.exit);
  const bays = pitBays(T), box = bays.length ? bays[st.box % bays.length].into : ahead(T, pr.entry, pr.centre);
  let speed = T.pit.speed, lat;
  const ramp = PITS.ramp;
  if (into < ramp) lat = T.width * 0.2 + (off - T.width * 0.2) * (into / ramp);
  else if (into > len - ramp) lat = off - (off - T.width * 0.2) * ((into - (len - ramp)) / ramp);
  else lat = off;
  if (bays.length) lat += PITS.box * pitSwing(box - into);
  lat *= side;
  // (the fuel for the rest of the race and a little over)
  const r = race.rules, fillFor = () => (r.fuel ? Math.max(car.fuel, Math.min(1, ((Math.max(0, r.laps - car.prog / T.length) * Math.max(0.9, car.burnK)) / tankLaps(r)) * 1.05 + 0.04)) : car.fuel);
  // the others in the lane: never into the tail of the one ahead in its own lane
  const along = (o) => ahead(T, pr.entry, o.i) + (o.fracI || 0) * STEP;
  if (st.state !== 'stop') for (const o of race.cars) {
    if (o === car || !o.pit.state) continue;
    // (two that came in together: the one with the lower number is the one ahead; nearer than two lengths
    // nose to nose, it drops back)
    const gap = along(o) - into, first = gap > 0 || (gap === 0 && (o.number || 0) < (car.number || 0));
    if (first && gap < 40 && Math.abs(Math.abs(o.lat) - Math.abs(lat)) < 2.6) speed = Math.min(speed, gap > 10 ? Math.sqrt(Math.max(0, o.v) ** 2 + 10 * (gap - 10)) : Math.max(0, Math.max(0, o.v) - (10 - gap) * 2.5));
  }
  if (st.state === 'in') {
    // (its crew is told what is coming; the box may still be taken by the car it shares it with: it waits
    // in the fast lane, where it would turn in)
    st.fuelling = fillFor() - car.fuel > 0.02;
    const held = race.cars.some((o) => o !== car && o.pit.box === st.box && (o.pit.state === 'stop' || (o.pit.state === 'in' && along(o) > into) || (o.pit.state === 'out' && along(o) < box + 12)));
    if (held) speed = clamp((box - 10 - into) * 1.5, 0, speed);
    else if (into >= box - 0.45) {
      st.state = 'stop'; st.t = 0;
      // (the wheels take a moment; the fuel goes in meanwhile, and takes longer than the wheels when the
      // tank was low)
      st.quick = r.preset === 'fun' ? 1.6 : 2.4;
      st.fill = fillFor();
      st.fuelling = st.fill - car.fuel > 0.02;        // (the hose for more than a splash)
      st.work = Math.max(st.quick, (st.fill - car.fuel) * (r.preset === 'fun' ? 3 : 5));
      race.events.push({ type: 'pitStop', car: car.id });
    }
    else speed = Math.min(speed, 4 + (box - into) * 0.9);
  }
  if (st.state === 'stop') {
    speed = 0;
    // (the work done, it is let go when the fast lane beside it is clear: not into the path of a car coming
    // down it, nor onto the tail of one just gone by. Those waiting clear from the way out backwards, so it
    // is never long; twenty seconds at the very most.)
    const work = st.work || 1.6;
    st.hold = st.t > work - 0.15 && st.t < work + 20 && race.cars.some((o) => {
      if (o === car) return false;
      // (one about to turn in off the road counts too, and one still on the way in; not those in the working lane)
      if (!o.pit.state) return o.pit.want && ahead(T, o.i, pr.entry) < 30;
      if (o.pit.state === 'stop' || Math.abs(o.lat) > off + 3) return false;
      const g = along(o) - into; return g < 10 && (g > -8 || -g - 8 < Math.max(0, o.v) * 1.3);
    });
    if (st.t > work && !st.hold) {
      car.tyre.c = car.tyre.next || car.tyre.c; car.tyre.wear = 0; car.damage = 0; st.stops++;
      car.fuel = st.fill ?? car.fuel; car.crew = ''; car.tyre.at = car.prog; car.tyre.own = false;
      const cs = race.rules.compounds;
      car.tyre.next = cs.find((c) => c !== car.tyre.c) || car.tyre.c;
      st.state = 'out'; st.t = 0;
      race.events.push({ type: 'pitGo', car: car.id });
    }
  }
  if (st.state === 'out' && into >= len - 2) { st.state = ''; st.want = false; }
  // (on the brakes into its box: it stands still while the crew works; and away no harder than its tyres can)
  car.v += Math.min(13 * dt, (speed - car.v) * Math.min(1, dt * (st.state === 'stop' ? 12 : 3)));
  const f = car.i + (car.v * dt) / STEP + (car.fracI || 0);
  car.fracI = f - Math.floor(f);
  const ni = wrap(T, Math.floor(f));
  const p = pointAt(T, ni + car.fracI, lat);
  const yaw = Math.atan2(p.y - car.y, p.x - car.x);
  if (st.state === 'stop') car.yaw += angDiff(Math.atan2(T.ty[ni], T.tx[ni]), car.yaw) * Math.min(1, dt * 8);   // (square in its box)
  else if (car.v > 0.5) car.yaw += angDiff(yaw, car.yaw) * Math.min(1, dt * 8);
  let d = T.s[ni] + car.fracI * STEP - (car.lastDist ?? T.s[ni]);
  if (d > T.length / 2) d -= T.length; else if (d < -T.length / 2) d += T.length;
  car.prog += d; car.lastDist = T.s[ni] + car.fracI * STEP;
  car.x = p.x; car.y = p.y; car.h = p.h; car.i = ni; car.lat = lat; car.steer *= 0.9;
  car.vl = 0; car.yr = 0; car.gear = 1; car.rpm = CAR.idle + car.v * 180; car.air = false; car.vh = 0;
  car.surface = 'road';
}

// ---- the computer drivers -----------------------------------------------------------

// The steering that takes the car to a point `look` metres up the road, lat metres across it
// (pure pursuit: the arc through the rear axle and that point), as a share of the wheel's reach.
function steerTo(race, car, look, lat, mu, downK, reachK = 1) {
  const { T } = race;
  const p = pointAt(T, car.i + look / STEP, lat);
  const dx = p.x - car.x, dy = p.y - car.y, dist = Math.hypot(dx, dy) || 1;
  const eta = angDiff(Math.atan2(dy, dx), car.yaw);
  // the curve of that arc, and the wheel angle that drives it: the geometry's part (wheelbase × curve),
  // and on top the angle the tyres themselves need to make that much side force (they grip by slipping
  // a few degrees: more the harder the corner, and more where the car is light, over a crest)
  const curve = (2 * Math.sin(eta)) / dist, v = Math.abs(car.v);
  const ask = Math.min(1, (v * v * Math.abs(curve)) / Math.max(4, gripAccel(v, mu, downK, car.air ? 2 : Math.max(2, car.gn))));
  const delta = Math.atan(CAR.wheelbase * curve) + Math.sign(curve) * PEAK_SLIP * 0.4 * ask;
  return clamp(delta / steerReach(v, mu, downK, reachK), -1, 1);
}
// the pedals that hold the car to speed vt (and brake in time when vt is falling ahead)
function pedalsFor(car, vt) {
  const e = car.v - vt;
  return { thr: e < -1 ? 1 : e < 0.5 ? clamp(0.25 - e * 0.5, 0, 1) : 0, brk: e > 0.5 ? clamp((e - 0.5) / 3.5, 0, 1) : 0 };
}
// the profile's ceiling a little way ahead (the time a foot and a brake take)
function limitAhead(race, car, P) {
  const { T } = race, n = Math.max(1, Math.round((Math.abs(car.v) * 0.14) / STEP));
  let v = 200;
  for (let k = 0; k <= n; k++) v = Math.min(v, P.lim[wrap(T, car.i + k)]);
  return v;
}

// The other cars, for a driver heading for latT across the road: the speed that keeps it off the
// tail of the one ahead (vCap), and where to go to pass a slower one and to leave room for one
// alongside (latT). The computer's drivers use it, and so does the help a child gets.
function traffic(race, car, latT, P) {
  const { T } = race;
  let vCap = Infinity, beside = 0;
  const cornerSoon = P.lim[wrap(T, car.i + 12)] < car.v + 10 || P.lim[wrap(T, car.i + 5)] < car.v + 6;
  for (const o of race.cars) {
    if (o === car || o.pit.state || o.respawn > 0) continue;
    if (Math.abs(o.h - car.h) > 3) continue;
    const d = ((o.prog - car.prog) % T.length + 1.5 * T.length) % T.length - T.length / 2; // m ahead (+) or behind
    const side = o.lat - car.lat;
    if (d > 0 && d < 70 && (Math.abs(side) < 2.3 || (d > 3 && Math.abs(o.lat - latT) < 2.4))) {
      // in my lane, or where my line is about to take me: no faster than I can brake from to its
      // speed in the room there is (a car's length kept)
      const room = d - 7;
      vCap = Math.min(vCap, room > 0 ? Math.sqrt(Math.max(0, o.v) ** 2 + 2 * 13 * room) : Math.max(0, o.v) - 2);
    }
    // nose to tail beside a car that is ahead, with a corner coming: it has the corner, I lift
    if (d > 1 && d < 7 && Math.abs(side) < 4 && cornerSoon) vCap = Math.min(vCap, Math.max(0, o.v) - 1);
    if (!race.sc.state && d > 2 && d < 30 && Math.abs(o.lat - latT) < 2.6 && o.v < car.v + 3) {
      // slower and on my line: round it, on the side with more road
      if (!car.aiSide) car.aiSide = o.lat > 0 ? -1 : 1;
      latT = clamp(o.lat + car.aiSide * 3.3, -T.width / 2 + 1.5, T.width / 2 - 1.5);
    }
    if (Math.abs(d) < 6.5 && Math.abs(side) < 3.6) beside = Math.abs(side) < 0.3 ? beside : Math.sign(side) * Math.max(Math.abs(beside), 3 - Math.abs(side) + 0.6);
  }
  // (alongside another car: hold a car's width off it, whatever the line says)
  if (beside) latT = beside > 0 ? Math.min(latT, car.lat - Math.max(0, Math.abs(beside) - 0.6)) : Math.max(latT, car.lat + Math.max(0, Math.abs(beside) - 0.6));
  // (which side to pass on is chosen afresh every few seconds)
  if (race.t % 3 < 0.02) car.aiSide = 0;
  return { vCap, latT };
}

function aiInput(race, car) {
  const { T } = race;
  const mu = tyreMu(race, car), { downK } = aeroOf(car);
  // a slower driver leaves more of the grip unused (and so brakes earlier, corners slower)
  const use = 0.72 + 0.28 * Math.min(1, car.skill);
  const P = profileOf(race, car, use);
  const look = 7 + Math.abs(car.v) * 0.32;
  let latT = lineLat(T, car.i + look / STEP);
  // the other cars: don't run into the one ahead, go round a slower one, leave room for one alongside
  let vCap;
  ({ vCap, latT } = traffic(race, car, latT, P));
  // a little wobble for the easy ones
  car.aiWobble += (Math.random() - 0.5) * 0.4;
  car.aiWobble *= 0.98;
  latT = clamp(latT + car.aiWobble * (1 - car.skill) * 6, -T.width / 2 + 1.2, T.width / 2 - 1.2);
  const steer = steerTo(race, car, look, latT, mu, downK);
  // (off the line – passing, or made to by a car alongside – the corner is tighter than the profile's)
  const offLine = Math.abs(car.lat - lineLat(T, car.i)) > 2.5 ? 0.93 : 1;
  let { thr, brk } = pedalsFor(car, Math.min(limitAhead(race, car, P) * offLine, vCap));
  // off the road, or pointing the wrong way after a spin: gently, until it is back
  const facing = Math.cos(car.yaw) * T.tx[car.i] + Math.sin(car.yaw) * T.ty[car.i];
  if (facing < 0.3 || car.surface === 'grass' || car.surface === 'sand') { thr = Math.min(thr, car.v > 22 ? 0 : 0.5); }
  const straight = Math.abs(T.k[wrap(T, car.i + 20)]) < 1 / 250;
  return { steer, thr, brk, boost: straight && car.energy > 0.35 && race.phase === 'race', ot: true };
}

const WET_ROAD = { wet: 1, snow: 0 };
// The pit wall: is it time to come in, and for which tyres? Worn tyres, a stop still owed, fuel that will
// not last, or the wrong tyres for the road as it has become. The computer's drivers do as it says, and so
// does a player's car with the help that drives into the pits (`go`); other players are told (the event),
// and choose. car.crew: what it last asked for.
function pitWall(race, car, go) {
  const r = race.rules, { T } = race;
  if (car.pit.state || car.finished || race.phase !== 'race') return;
  const A = race.air, rainTyre = car.tyre.c === 'wet' || car.tyre.c === 'inter', road = Math.max(A.wet, A.snow);
  const toGo = r.laps - car.prog / T.length, last = toGo < 1;     // (laps still to drive; on the last one)
  let why = '', next = '';
  if (r.tyreWear > 0 && car.tyre.wear > 0.72 && !last) why = 'tyres';
  if (r.pitRequired && car.pit.stops === 0 && car.lap >= Math.ceil(r.laps / 2) && car.lap < r.laps) why = why || 'owed';
  if (r.fuel) {
    // (laps a full tank lasts and laps left in it, at the rate this car burns; laps to the pit entry coming)
    const tank = tankLaps(r) / Math.max(0.6, car.burnK), left = car.fuel * tank;
    // (a car that has just passed the entry is still at it: that is where it turns in)
    let d1 = ahead(T, car.i, pitRange(T).entry); if (T.length - d1 < 8) d1 = 0; d1 /= T.length;
    // It will not last to the flag, nor to the pit entry after the one coming: in at this one. (Called as the
    // car comes up to it, with the tank low: one fill then lasts the rest, the tank being most of a race.)
    if (left < toGo + 0.04 && left < d1 + 1.12 && d1 < 0.45) why = 'fuel';
  }
  if (r.weather === 'changing') {
    const best = tyreFor(A, tyresOf(r));           // (the rain tyre for the road as it is, or '': a slick)
    // (the radar: a stop is worth it for weather that stays a while, not for a shower that is nearly over)
    const turn = turnsIn(r, race.biome, race.seed, race.wxT || 0), wetNow = isWet(A.kind);
    // (once called, the call stands unless the turn is nearly here: no dithering on the way to the pits)
    // (and not with the flag nearly in sight: a stop for the weather in the last lap and a half never pays)
    const worth = toGo > (car.crew === 'rain' || car.crew === 'dry' ? 1 : 1.5);
    if (best && !rainTyre && worth && wetNow && turn > (car.crew === 'rain' ? 25 : 45)) why = 'rain';
    else if (!best && rainTyre && road < 0.25 && worth && !wetNow && turn > (car.crew === 'dry' ? 25 : 40)) why = 'dry';
    // Whatever the stop is for, the tyres that go on are the ones for the road the car will leave the pits on:
    // as it is now, or as the radar says it will be in a moment.
    const then = turn < 25 ? (wetNow ? '' : tyreFor(WET_ROAD, tyresOf(r))) : best;
    if (then) next = then;
    else if (rainTyre || car.tyre.next === 'wet' || car.tyre.next === 'inter') next = r.compounds.find((c) => c !== car.tyre.c) || r.compounds[0];
  }
  // (a call for fuel, worn tyres or the stop that is owed stands until the car has been in; one for the weather is taken back if the weather turns again)
  if (!why && (car.crew === 'fuel' || car.crew === 'tyres' || car.crew === 'owed')) why = car.crew;
  // With no rain tyre to fit: the softest of the rules' tyres that lasts what is left of the race, going by how
  // this set has worn here.
  if (why && !next && r.tyreWear > 0 && r.compounds.length > 1) {
    const onIt = Math.max(0.3, (car.prog - (car.tyre.at || 0)) / T.length), per = car.tyre.wear / onIt / (COMPOUNDS[car.tyre.c] || COMPOUNDS.medium).wear;
    const order = ['soft', 'medium', 'hard'].filter((c) => r.compounds.includes(c));
    next = order.find((c) => per * COMPOUNDS[c].wear * toGo < 0.66) || order[order.length - 1] || '';
  }
  // (the crew's choice of tyres, kept up with the weather until the car is in; a driver's own choice is left alone)
  if (why && next && !car.tyre.own) car.tyre.next = next;
  if (why !== car.crew) {
    car.crew = why;
    if (why) race.events.push({ type: 'crew', car: car.id, why });
  }
  if (why && go) { car.pit.want = true; car.pit.by = why; }
  // (a call for the weather that was taken back: the car stays out)
  else if (!why && go && car.pit.want && (car.pit.by === 'rain' || car.pit.by === 'dry')) { car.pit.want = false; car.pit.by = ''; }
}

// The player's inputs, with the driving aids the rules give (rules.js's levels). The car is not
// changed: these do what a driver would, with the buttons a child has.
function assisted(race, car, inp, aids) {
  const out = { ...inp };
  const r = race.rules;
  if (r.autoThrottle) out.thr = inp.brk > 0.1 ? 0 : 1;
  if (!aids.brake && !aids.follow && !aids.keep) return out;
  const { T } = race;
  const mu = tyreMu(race, car), { downK } = aeroOf(car);
  const look = 7 + Math.abs(car.v) * 0.32, room = T.width / 2 - 1.7;
  if (aids.brake && car.v > 3) {
    // brakes for the corner ahead (a little early: some of the grip kept in hand; earlier still off the racing
    // line, where the corner is tighter), and no throttle while it does
    const offLine = 1 - 0.16 * clamp((Math.abs(car.lat - lineLat(T, car.i)) - 1.5) / 4, 0, 1);
    const P = profileOf(race, car, aids.pace || 0.92);
    // (and for the car ahead: it doesn't drive into the back of it)
    const seen = traffic(race, car, lineLat(T, car.i + look / STEP), P);
    car.passLat = seen.latT;
    const vt = Math.min(limitAhead(race, car, P) * offLine, seen.vCap);
    const p = pedalsFor(car, vt);
    if (p.brk > 0) { out.brk = Math.max(out.brk || 0, p.brk); out.thr = 0; } else out.thr = Math.min(out.thr || 0, Math.max(p.thr, 0.15));
  }
  if (aids.follow && !car.pit.state) {
    // The wheel says where across the road to be, and the car drives there: let go, the racing
    // line; held left or right, that edge of the road. It can't be steered off the road.
    // (all of the road on a straight; near a corner, and in it, only a little off the line)
    const P = profileOf(race, car, aids.pace || 0.92), n = Math.round((Math.abs(car.v) * 1.6 + 10) / STEP);
    let vmin = 200;
    for (let k = 0; k <= n; k += 2) vmin = Math.min(vmin, P.lim[wrap(T, car.i + k)]);
    // (On a dry road with good tyres never less than nearly half of it, and asked for in a quarter of a second:
    // a press that does nothing reads as a wheel that does not work. On a wet or snowy road, or on worn-out
    // tyres, the car cannot change its line like that in a corner without sliding off: there it stays a fifth,
    // and three quarters of a second.)
    const dry = (1 - Math.min(1, Math.max(race.air.wet, race.air.snow) * 2.5)) * clamp((mu - 0.84) / 0.08, 0, 1);
    const free = clamp((vmin / Math.max(12, car.v) - 1.02) / 0.25, 0.2 + 0.25 * dry, 1), quick = DT * (1.3 + 2.7 * dry);
    // (the car is moved across smoothly, a lane change and not a swerve, and looks further up the road)
    car.lane = clamp((car.lane || 0) + clamp(clamp(inp.steer || 0, -1, 1) - (car.lane || 0), -quick, quick), -1, 1);
    // (with nobody steering it goes round a slower car by itself, as the computer's drivers do)
    const far = 9 + Math.abs(car.v) * 0.5, line = lineLat(T, car.i + far / STEP), pass = car.passLat - lineLat(T, car.i + look / STEP);
    const base = clamp(line + (Math.abs(car.lane || 0) < 0.1 && Number.isFinite(pass) ? pass : 0), -room, room), st = car.lane * free, edge = room - 0.6;
    const want = base + st * (st > 0 ? Math.max(0, edge - base) : Math.max(0, base + edge));
    out.steer = steerTo(race, car, far, want, mu, downK);
  } else if (aids.keep && !car.pit.state && car.v > 5) {
    // lane keeping: where the car will be in a moment; nearing the edge, the wheel is turned back
    const rel = angDiff(car.yaw, Math.atan2(T.ty[car.i], T.tx[car.i]));
    // (the road bends away under a car that goes straight on: that counts too)
    const tau = 0.7, bend = T.k[wrap(T, car.i + Math.round((car.v * tau * 0.5) / STEP))];
    const soon = car.lat + (car.v * Math.sin(rel) + car.vl * Math.cos(rel)) * tau - 0.5 * bend * car.v * car.v * tau * tau;
    const w = clamp((Math.abs(soon) - (room - 2.5)) / 2.5, 0, 1);
    if (w > 0) {
      // (it only ever adds steering away from that edge: a driver already turning harder is left alone)
      const mix = (inp.steer || 0) * (1 - w) + steerTo(race, car, look, clamp(car.lat, -room + 1.5, room - 1.5), mu, downK) * w;
      out.steer = soon > 0 ? Math.min(inp.steer || 0, mix) : Math.max(inp.steer || 0, mix);
    }
  }
  return out;
}

function catchup(race, car) {
  let best = -Infinity;
  for (const c of race.cars) if (c.human && !c.finished) best = Math.max(best, c.prog);
  if (best === -Infinity) return 1;
  const gap = car.prog - best;
  return clamp(1 - gap / 1800, 0.85, 1.06);
}

// ---- laps, positions, flags ------------------------------------------------------------

function addYellow(race, i) {
  if (!race.rules.flags) return;
  race.yellows.push({ i, until: race.t + 4 });
  race.events.push({ type: 'yellow', i });
}

function raceLogic(race, dt) {
  const { T, rules } = race;
  // Race control: Overtake mode and DRS are for racing, not for the scrum at the start. They are enabled
  // when the leader has done the first lap, taken away while a safety car is out, and given back at the
  // green. (From what every screen of a room knows, the laps and the safety car, so all agree.)
  if (rules.overtake !== 'none') {
    const on = race.phase === 'race' && !race.sc.state && race.cars.some((c) => c.lap >= 1);
    if (on !== !!race.otOn) {
      race.otOn = on;
      if (on) race.events.push({ type: 'otEnabled' });           // (and straight mode with it: wings())
      else for (const c of race.cars) if (c.local) { c.ot.ready = false; c.drs = false; }
    }
  }
  race.yellows = race.yellows.filter((y) => y.until > race.t);
  const sorted = race.cars.slice().sort((a, b) => (a.finished !== b.finished ? (a.finished ? -1 : 1) : a.finished ? a.finishT - b.finishT : b.prog - a.prog));
  sorted.forEach((c, k) => { c.place = k + 1; });
  const pr = pitRange(T);
  for (let k = 0; k < sorted.length; k++) {
    const car = sorted[k];
    if (car.local) {
      // laps
      const laps = Math.floor(car.prog / T.length);
      if (laps > car.lap) {
        car.lap = laps;
        if (laps >= 1) {
          const lt = race.t - car.lapStart;
          car.lapTimes.push(lt);
          if (!car.best || lt < car.best) car.best = lt;
          race.events.push({ type: 'lap', car: car.id, lap: laps, time: lt });
        }
        car.lapStart = race.t;
        if (laps >= rules.laps && !car.finished) {
          car.finished = true;
          car.finishT = race.t - race.raceT0 + (rules.pitRequired && car.pit.stops === 0 ? 10 : 0);
          race.events.push({ type: 'finish', car: car.id, place: car.place, time: car.finishT });
        }
      }
      // entering the pits
      if (car.pit.want && !car.pit.state && !car.finished && Math.abs(ahead(T, pr.entry, car.i)) < 6 && car.respawn <= 0) {
        car.pit.state = 'in'; car.pit.t = 0; car.fracI = 0;
        car.aero = 0; car.aeroOn = false;          // (the wings are up in the pit lane)
        race.events.push({ type: 'pitIn', car: car.id });
      }
      // Overtake / DRS: within a second of the car ahead at an activation point
      for (const z of race.zones) {
        const was = car.prevI ?? car.i;
        if (ahead(T, was, z) < ahead(T, was, car.i) && ahead(T, was, car.i) < 40) {
          const front = k > 0 ? sorted[k - 1] : null;
          const gapM = front ? front.prog - car.prog : Infinity;
          const close = front && !front.finished && gapM < Math.max(car.v, 20) * 1.0;
          if (rules.overtake === 'overtake' && close && race.otOn) { car.ot.ready = true; car.ot.left = ZONE_LEN; race.events.push({ type: 'otReady', car: car.id }); }
          if (rules.overtake === 'drs' && close && race.otOn) { car.drs = true; car.ot.left = ZONE_LEN; race.events.push({ type: 'drs', car: car.id }); }
          if (!close && car.ot.ready) car.ot.ready = false;
        }
      }
      car.prevI = car.i;
    }
    // slipstream: right behind someone on a straight
    const front = k > 0 ? sorted[k - 1] : null;
    car.tow = !!front && front.prog - car.prog > 3 && front.prog - car.prog < 30 && Math.abs(front.lat - car.lat) < 3;
    // flags for this car
    let flag = '';
    if (rules.flags) {
      if (race.yellows.some((y) => { const d = ahead(T, car.i, y.i); return d < 200; })) flag = 'yellow';
      const behindLapping = race.cars.find((o) => o !== car && o.prog - car.prog > T.length - 60 && o.prog - car.prog < T.length);
      if (behindLapping && !car.finished) flag = 'blue';
      if (car.wrong > 1.2) flag = 'wrong';
      if (race.leaderDone) flag = 'chequered';
    }
    if (flag !== car.flag) { car.flag = flag; if (flag) race.events.push({ type: 'flag', car: car.id, flag }); }
  }
  if (!race.leaderDone && race.cars.some((c) => c.finished)) { race.leaderDone = true; race.events.push({ type: 'chequered' }); }
  if (race.phase === 'race' && race.leaderDone) {
    race.doneT += dt;
    const anyHuman = race.cars.some((c) => c.human), humansLeft = race.cars.some((c) => c.human && !c.finished);
    if (race.cars.every((c) => c.finished) || race.doneT > 45 || (anyHuman && !humansLeft && race.doneT > 6)) {
      race.phase = 'done';
      race.events.push({ type: 'done' });
    }
  }
}

export function standings(race) {
  return race.cars.slice().sort((a, b) => a.place - b.place);
}
