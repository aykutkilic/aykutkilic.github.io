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
import { bankLift, surfaceH, isSpan, RAIL, PARAPET, SHOULDER, nearest, pointAt, pointXY, wrap, gridSlot, ahead, pitRange, pitBays, pitSwing, PITS, STEP, HALF } from './track.js?v=228eb98.01010036';
import { landOf, standH, groundH, waterAt, deckOf } from './terrain.js?v=228eb98.01010036';
import { COMPOUNDS, AI_LEVELS, aidsOf, AI_AIDS, tyresOf, tankLaps, activeAero } from './rules.js?v=228eb98.01010036';
import { weatherAt, airOf, roadGrip, tyreFor, turnsIn, isWet } from './weather.js?v=228eb98.01010036';
import { cityOf } from './places.js?v=228eb98.01010036';
import { CAR, G, PEAK_SLIP, drive, hitWall, hitCars, downForce, steerReach, assistedLock, gripAccel } from './vehicle.js?v=228eb98.01010036';
import { carContact, obstacleContact, boundaryContact, wallShape, propShape, HALF_SPINE, RADIUS } from './contact.js?v=228eb98.01010036';
import { racingLine, lineLat, speedProfile, straightZones, STRAIGHT } from './line.js?v=228eb98.01010036';
import { decodeGround, groundAt, GROUND, footprint, rng } from './circuit.js?v=228eb98.01010036';

export const DT = 1 / 60;
export const TOP = 86;              // m/s: the car's top speed on its own power (~310 km/h)
export const CAR_R = HALF_SPINE + RADIUS;           // m from a car's centre to its nose or tail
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
const NON_SOLID = new Set(['bush', 'flowers', 'marshal', 'balloon']);
const BIG_PROPS = new Set(['hotel', 'block', 'skyscraper', 'waterfront', 'grandstand', 'house', 'ferris', 'fountain']);
const EMPTY_ARR = Object.freeze([]);
const _q0 = { i: 0, t: 0, lat: 0, dist: 0, d: 0 };
const _q1 = { i: 0, t: 0, lat: 0, dist: 0, d: 0 };
const _q2 = { i: 0, t: 0, lat: 0, dist: 0, d: 0 };
const _ptXY = { x: 0, y: 0 };
const _ctl = { delta: 0, thr: 0, brk: 0, reverse: false };
const _env = { mu: 1, crr: 0.015, crrL: 0.015, crrR: 0.015, gn: G, slopeX: 0, slopeY: 0, dragK: 1, downK: 1, powerK: 1, extraPower: 0, tc: false, abs: false, esc: false };
const _aiInp = { steer: 0, thr: 0, brk: 0, boost: false, ot: true };
const _assistOut = { steer: 0, thr: 0, brk: 0, boost: false, ot: false, sm: false, modes: false };
const _trafficOut = { vCap: Infinity, latT: 0 };
const _pedalsOut = { thr: 0, brk: 0 };

export const BARRIER_GAP = 13;
export function barrierRuns(circuit, T, ground = null) {
  if (!T) return [];
  ground = ground || decodeGround(circuit.ground);
  const off = T.width / 2 + BARRIER_GAP;
  const pr = pitRange(T);
  const inPit = new Uint8Array(T.n);
  const endPit = wrap(T, pr.exit + 8);
  for (let i = wrap(T, pr.entry - 8), n = 0; n < T.n; i = i + 1 < T.n ? i + 1 : 0, n++) { inPit[i] = 1; if (i === endPit) break; }
  const want = new Uint8Array(T.n * 2);
  for (let i = 0; i < T.n; i++) {
    if (Math.abs(T.k[i]) < 1 / 170) continue;
    const bit = T.k[i] > 0 ? 0 : 1; // the outside of the corner
    for (let o = -10; o <= 10; o++) want[wrap(T, i + o) * 2 + bit] = 1;
  }
  const spx = [], spy = [], spr2 = [];
  for (let k = 0; k < circuit.props.length; k++) {
    const p = circuit.props[k];
    if (NON_SOLID.has(p.t)) continue;
    spx.push(p.t === 'wall' ? (p.x + (p.x2 ?? p.x)) * 0.5 : p.x);
    spy.push(p.t === 'wall' ? (p.y + (p.y2 ?? p.y)) * 0.5 : p.y);
    const r = footprint(p) + 3;
    spr2.push(r * r);
  }
  const spN = spx.length;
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
      if (nearest(T, x, y, -1, 40, _q0).d < off - 1.5) continue;
      let blocked = false;
      for (let m = 0; m < spN; m++) {
        const dx = spx[m] - x, dy = spy[m] - y;
        if (dx * dx + dy * dy < spr2[m]) { blocked = true; break; }
      }
      if (blocked) continue;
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
export function standsOf(circuit, T, terrain, runs = null, ground = null) {
  if (!T || !terrain) return [];
  runs = runs || barrierRuns(circuit, T, ground);
  const half = T.width / 2, out = [];
  const wallX0 = [], wallY0 = [], wallX1 = [], wallY1 = [];
  const cpx = [], cpy = [], cpr2 = [];
  for (let k = 0; k < circuit.props.length; k++) {
    const p = circuit.props[k];
    if (NON_SOLID.has(p.t)) continue;
    if (p.t === 'wall') { wallX0.push(p.x); wallY0.push(p.y); wallX1.push(p.x2 ?? p.x); wallY1.push(p.y2 ?? p.y); }
    else { cpx.push(p.x); cpy.push(p.y); const r = footprint(p) + 2; cpr2.push(r * r); }
  }
  const wallN = wallX0.length, cpN = cpx.length;
  const clear = (i, side, lat) => {
    const x = T.x[i] + T.nx[i] * side * lat, y = T.y[i] + T.ny[i] * side * lat;
    if (Math.abs(x) > HALF - 3 || Math.abs(y) > HALF - 3 || waterAt(terrain, x, y) !== null) return false;
    if (nearest(T, x, y, -1, 40, _q0).d < lat - 1.5) return false;          // (another piece of road is nearer than this one)
    for (let m = 0; m < wallN; m++) {
      const ax = wallX0[m], ay = wallY0[m], dx = wallX1[m] - ax, dy = wallY1[m] - ay;
      const l = dx * dx + dy * dy || 1, u = clamp(((x - ax) * dx + (y - ay) * dy) / l, 0, 1);
      const ex = x - ax - dx * u, ey = y - ay - dy * u;
      if (ex * ex + ey * ey < 9) return false;
    }
    for (let m = 0; m < cpN; m++) {
      const dx = cpx[m] - x, dy = cpy[m] - y;
      if (dx * dx + dy * dy < cpr2[m]) return false;
    }
    return true;
  };
  const fits = (i, side, lat, rows) => {
    if (T.h[i] > 0.4 || isSpan(T, i)) return false;
    const back = lat + rows * STAND.depth + 1;
    if (side * T.k[i] > 0 && Math.abs(T.k[i]) * back > 0.45) return false;       // (the inside of a tight corner: no room to fan out)
    const mid = (lat + back) * 0.5;
    if (!clear(i, side, lat) || !clear(i, side, mid) || !clear(i, side, back)) return false;
    const mx = T.x[i] + T.nx[i] * side * mid, my = T.y[i] + T.ny[i] * side * mid;
    return Math.abs(groundH(terrain, mx, my) - T.h[i]) < 1.5;
  };
  // of these samples (in order round the lap): the runs that fit, cut into stands with an aisle between
  const cut = (idx, side, lat, rows, roof, len, most) => {
    let run = [], made = 0;
    const midLat = lat + (rows * STAND.depth) * 0.5;
    const flush = () => {
      while (run.length >= 5 && made < most) {
        const part = run.splice(0, len);
        if (part.length >= 5) {
          out.push({ side, lat, rows, roof, idx: part, base: part.map((i) => groundH(terrain, T.x[i] + T.nx[i] * side * midLat, T.y[i] + T.ny[i] * side * midLat)) });
          made++;
        }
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

export function buildColliders(circuit, T, terrain = null, ground = null) {
  const circles = [], walls = [];
  const runs = barrierRuns(circuit, T, ground);
  // the tribunes: their front and their two ends
  for (const s of standsOf(circuit, T, terrain, runs, ground)) {
    const back = s.lat + s.rows * STAND.depth + 0.4, P = (i, lat) => [T.x[i] + T.nx[i] * s.side * lat, T.y[i] + T.ny[i] * s.side * lat];
    for (let k = 1; k < s.idx.length; k++) walls.push([...P(s.idx[k - 1], s.lat - 0.2), ...P(s.idx[k], s.lat - 0.2)]);
    for (const i of [s.idx[0], s.idx[s.idx.length - 1]]) walls.push([...P(i, s.lat - 0.2), ...P(i, back)]);
  }
  for (let k = 0; k < circuit.props.length; k++) {
    const p = circuit.props[k];
    if (p.t === 'wall') { walls.push([p.x, p.y, p.x2 ?? p.x, p.y2 ?? p.y]); continue; }
    if (NON_SOLID.has(p.t)) continue;
    const big = p.t.startsWith('lm:') || BIG_PROPS.has(p.t);
    const r = big ? footprint(p) * 0.72 : Math.min(1.4, footprint(p) * 0.45);
    if (T) {
      const q = nearest(T, p.x, p.y, -1, 40, _q0);
      if (q.d < r + T.width / 2 + 1) continue; // over the road: the road goes under it
    }
    circles.push([p.x, p.y, r]);
  }
  // a coarse flat grid so a car checks only what's near it
  const G = 60, cell = (2 * HALF) / G, invCell = 1 / cell, grid = new Array(G * G);
  const add = (x0, y0, x1, y1, item) => {
    const i0 = clamp(Math.floor((Math.min(x0, x1) + HALF) * invCell), 0, G - 1), i1 = clamp(Math.floor((Math.max(x0, x1) + HALF) * invCell), 0, G - 1);
    const j0 = clamp(Math.floor((Math.min(y0, y1) + HALF) * invCell), 0, G - 1), j1 = clamp(Math.floor((Math.max(y0, y1) + HALF) * invCell), 0, G - 1);
    for (let j = j0; j <= j1; j++) {
      const row = j * G;
      for (let i = i0; i <= i1; i++) {
        const k = row + i;
        if (grid[k]) grid[k].push(item); else grid[k] = [item];
      }
    }
  };
  for (const r of runs) {
    for (let k = 1; k < r.idx.length; k++) {
      const i = r.idx[k - 1], j = r.idx[k];
      walls.push([T.x[i] + T.nx[i] * r.side * r.off, T.y[i] + T.ny[i] * r.side * r.off, T.x[j] + T.nx[j] * r.side * r.off, T.y[j] + T.ny[j] * r.side * r.off]);
    }
  }
  // (padded by a car's length: a car is looked up by its centre)
  for (const c of circles) add(c[0] - c[2] - 4, c[1] - c[2] - 4, c[0] + c[2] + 4, c[1] + c[2] + 4, propShape(c));
  for (const w of walls) add(Math.min(w[0], w[2]) - 4, Math.min(w[1], w[3]) - 4, Math.max(w[0], w[2]) + 4, Math.max(w[1], w[3]) + 4, wallShape(w));
  return {
    circles, walls,
    near(x, y) {
      let i = Math.floor((x + HALF) * invCell), j = Math.floor((y + HALF) * invCell);
      if (i < 0) i = 0; else if (i >= G) i = G - 1;
      if (j < 0) j = 0; else if (j >= G) j = G - 1;
      return grid[j * G + i] || EMPTY_ARR;
    },
  };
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
    col: buildColliders(circuit, T, terrain, ground),
    zones: zonesOf(circuit, T),
    cars: [], events: [], yellows: [], finishOrder: [], leaderDone: false,
    // the safety car: '' racing, 'vsc' everyone slows, 'sc' the field queues behind it, 'in' it comes in this lap
    sc: { state: '', prog: 0, v: 0, until: 0, cool: 0, n: 0 },
    host: opts.host !== false,
    // the weather as it is now (weather.js): a pure function of the rules, the city's climate, this seed and
    // the race's clock, so every player of a room has the same
    seed: opts.seed ?? circuit.seed ?? 1, biome: cityOf(circuit)?.biome || 'temperate',
    _tyres: tyresOf(rules),
    _dryOrder: ['soft', 'medium', 'hard'].filter((c) => rules.compounds.includes(c)),
    _sorted: [],
    _wxTurn: 999,
    _leadHumanProg: -Infinity,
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
export function keepPose(car) {
  const p = car.pose0 || (car.pose0 = { x: 0, y: 0, h: 0, pitch: 0, roll: 0, yaw: 0 });
  p.x = car.x || 0; p.y = car.y || 0; p.h = car.h || 0; p.pitch = car.pitch || 0; p.roll = car.roll || 0; p.yaw = car.yaw;
}
export function showPose(car, a) {
  const p = car.pose0;
  if (!p || car.shown) return;
  const t = car.pose1 || (car.pose1 = { x: 0, y: 0, h: 0, pitch: 0, roll: 0, yaw: 0 });
  t.x = car.x; t.y = car.y; t.h = car.h; t.pitch = car.pitch; t.roll = car.roll; t.yaw = car.yaw;
  car.shown = true;
  const dx = car.x - p.x, dy = car.y - p.y;
  if (a >= 1 || dx * dx + dy * dy > 36) return;
  car.x = p.x + (t.x - p.x) * a;
  car.y = p.y + (t.y - p.y) * a;
  if (t.h !== undefined) car.h = p.h + (t.h - p.h) * a;
  if (t.pitch !== undefined) car.pitch = p.pitch + (t.pitch - p.pitch) * a;
  if (t.roll !== undefined) car.roll = p.roll + (t.roll - p.roll) * a;
  car.yaw = p.yaw + Math.atan2(Math.sin(t.yaw - p.yaw), Math.cos(t.yaw - p.yaw)) * a;
}
export function truePose(car) {
  if (!car.shown) return;
  const t = car.pose1;
  car.x = t.x; car.y = t.y;
  if (t.h !== undefined) car.h = t.h;
  if (t.pitch !== undefined) car.pitch = t.pitch;
  if (t.roll !== undefined) car.roll = t.roll;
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
  if (race.rules.weather === 'changing') race._wxTurn = turnsIn(race.rules, race.biome, race.seed, race.wxT);
  const L = race.T.length, cars = race.cars;
  let leadHuman = -Infinity;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    const m = c.prog % L;
    c._lapProg = m < 0 ? m + L : m;
    if (c.human && !c.finished && c.prog > leadHuman) leadHuman = c.prog;
  }
  race._leadHumanProg = leadHuman;
  const humanAids = aidsOf(race.rules);
  for (let i = 0; i < cars.length; i++) {
    const car = cars[i];
    if (!car.local) {
      // Remote snapshots are already advanced by the network clock.
      // Estimate one tick of travel without moving the remote car.
      const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
      car.travelX = (c * car.v - s * car.vl) * dt;
      car.travelY = (s * car.v + c * car.vl) * dt;
      continue;
    }
    let inp = inputs.get(car.id) || NO_INPUT;
    const robot = !car.human || car.finished || car.bot, aids = robot ? AI_AIDS : humanAids;
    pitWall(race, car, robot || !!aids.pit);
    if (robot) inp = aiInput(race, car);
    else inp = assisted(race, car, inp, aids);
    // on the grid the cars wait: no creeping, no rolling back (the engine can rev)
    if (!racing) {
      car.v = 0; car.vl = 0; car.yr = 0; car.thr = inp.thr || 0; car.steer = 0; car.gear = 1;
      car.rpm += (CAR.idle + (CAR.launch - CAR.idle) * car.thr - car.rpm) * Math.min(1, dt * 8);
      continue;
    }
    const x = car.x, y = car.y;
    moveCar(race, car, inp, dt, aids);
    car.travelX = car.x - x; car.travelY = car.y - y;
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
  const L = T.length, halfW = T.width / 2 + 2;
  const cp = car._lapProg !== undefined ? car._lapProg : (((car.prog % L) + L) % L);
  let sp = sc.prog % L; if (sp < 0) sp += L;
  let d = sp - cp; if (d < 0) d += L;
  let v = sc.v;
  const cars = race.cars;
  for (let i = 0; i < cars.length; i++) {
    const o = cars[i];
    // (not behind a car that is off the road or stopped: the queue goes past a wreck)
    if (o === car || o.pit.state || o.finished || o.respawn > 0 || Math.abs(o.lat) > halfW || (o.v < 3 && o.stuck > 0.3)) continue;
    const op = o._lapProg !== undefined ? o._lapProg : (((o.prog % L) + L) % L);
    let g = op - cp; if (g < 0) g += L;
    if (g > 0.5 && g < d) { d = g; v = o.v > 0 ? o.v : 0; }
  }
  if (d > 260) return TOP * 0.75;              // (far back: catching up, but not racing)
  return Math.max(4, Math.min(TOP * 0.75, v + (d - SC_GAP) * 0.6));
}

export const NO_INPUT = { steer: 0, thr: 0, brk: 0, boost: false, ot: false, sm: false };

// A friend has left the race: the computer drives their car on from where it is. (On the host's screen,
// where the computer's cars are driven; it tells the others where the car is, as it does for those.)
export function handOver(race, car) {
  if (!car || !car.human || (car.local && !car.bot)) return;
  car.human = false; car.local = true; car.remote = null; car.bot = false; car.netErr = null;
  car.skill = AI_LEVELS[race.rules.aiLevel]; car.power = 0.6 + 0.4 * Math.min(1, car.skill);
  car.prevI = car.i; car.pose0 = null; car.respawn = 0; car.lastDist = undefined;
}

// A friend whose connection is lost for a moment: the computer drives their car until they are back, as an
// average driver (the 'normal' level, whatever the race's own computer cars are), and gives it back after a
// countdown (net.js). `bot` marks a car its player is still in: it is theirs again when they are back.
//   botDrive(car, on): this screen's own car, driven by the computer (on) or by its player again
//   takeOver(race, car): the host takes a friend's car on (it is driven here now)
//   handBack(car, now): the host lets it go (it follows the network again, from where it is now)
export function botDrive(car, on) {
  car.bot = !!on;
  car.skill = on ? AI_LEVELS.normal : 1;
  car.power = on ? 0.6 + 0.4 * Math.min(1, car.skill) : 1;
}
export function takeOver(race, car) {
  if (!car || !car.human || car.local) return;
  car.local = true; car.remote = null; car.netErr = null;
  botDrive(car, true);
  car.prevI = car.i; car.pose0 = null; car.lastDist = undefined;
}
export function handBack(car, now) {
  if (!car || !car.bot) return;
  botDrive(car, false);
  car.local = false; car.pose0 = null; car.netErr = null;
  car.remote = { x: car.x, y: car.y, h: car.h, yaw: car.yaw, v: car.v, vl: car.vl || 0, yr: car.yr || 0, prog: car.prog, at: now };
}
// The room changed hands in a race (net.js): a car the host's screen drove (a computer car) is driven here now,
// from where it is (driveHere); or one driven here is the new host's to drive, and follows the network from
// where it is (letGo).
export function driveHere(car) {
  if (!car || car.local) return;
  car.local = true; car.remote = null; car.netErr = null;
  car.prevI = car.i; car.pose0 = null; car.lastDist = undefined;
}
export function letGo(car, now) {
  if (!car || !car.local) return;
  car.local = false; car.pose0 = null; car.netErr = null; car.bot = false;
  car.remote = { x: car.x, y: car.y, h: car.h, yaw: car.yaw, v: car.v, vl: car.vl || 0, yr: car.yr || 0, prog: car.prog, at: now };
}
// This screen's car back from the host after a countdown: as the host's computer left it (`s`, net.js's
// unpacked state; `at`: when that was, on this screen's clock), carried on to now, and driven here again.
export function takeBack(race, car, s, now) {
  const age = clamp((now - s.at) / 1000, 0, REMOTE_HOLD);
  predictPose(s, age, _pred);
  car.x = _pred.x; car.y = _pred.y; car.yaw = _pred.yaw; car.prog = _pred.prog; car.h = s.h;
  car.v = s.v; car.vl = s.vl || 0; car.yr = s.yr || 0;
  const q = nearest(race.T, car.x, car.y, car.i);
  car.i = q.i; car.lat = q.lat; car.prevI = q.i; car.lastDist = undefined;
  car.local = true; car.remote = null; car.netErr = null; car.pose0 = null;
  car.stuck = 0; car.spin = 0;
  botDrive(car, false);
}

// ---- a friend's car, between what the network says ----------------------------------------------------
// The network says where a friend's car was, how fast it was going and turning, and when (on this screen's
// clock: net.js). Every tick it is carried on from there to now, as it was going (and its progress round the
// lap with it, which the help that brakes for the car ahead and the computer's drivers go by). A new report
// that puts it somewhere else is eased in over a short while, and one far off is jumped to (a car put back on
// the road). No further than half a second on from the last report: past that it waits where it is.
export const REMOTE_HOLD = 0.5;
const NET_EASE = 0.12;            // s: how quickly a correction is eased out
const _pred = { x: 0, y: 0, yaw: 0, prog: 0 };
// where a car is `age` seconds after the state s: turning at its rate, at its speed forward and sideways
export function predictPose(s, age, out) {
  const yr = s.yr || 0, mid = s.yaw + yr * age * 0.5, c = Math.cos(mid), n = Math.sin(mid), vl = s.vl || 0;
  out.x = s.x + (c * s.v - n * vl) * age;
  out.y = s.y + (n * s.v + c * vl) * age;
  out.yaw = s.yaw + yr * age;
  out.prog = s.prog + s.v * age;
  return out;
}
const _old = { x: 0, y: 0, yaw: 0, prog: 0 };
const ageOf = (s, now) => clamp((now - s.at) / 1000, 0, REMOTE_HOLD);
export function followRemote(race, car, now) {
  const r = car.remote;
  if (!r || car.local) return;
  let e = car.netErr;
  if (e) {
    const k = Math.exp(-Math.max(0, now - e.t) / 1000 / NET_EASE);
    e.t = now; e.x *= k; e.y *= k; e.yaw *= k; e.prog *= k; e.h *= k;
  }
  predictPose(r, ageOf(r, now), _pred);
  if (r.fresh) {
    // A new report. Where it puts the car now, against where the last one put it now (and what was still being
    // eased out of that): the difference is eased out from here. (Not against where the car was drawn a tick
    // ago, which is a tick's way behind.)
    r.fresh = false;
    const o = r.prev;
    r.prev = null;
    if (!e) e = car.netErr = { x: 0, y: 0, yaw: 0, prog: 0, h: 0, t: now };
    if (o) {
      predictPose(o, ageOf(o, now), _old);
      const ex = _old.x + e.x - _pred.x, ey = _old.y + e.y - _pred.y, ep = _old.prog + e.prog - _pred.prog;
      if (!Number.isFinite(ex + ey + ep) || ex * ex + ey * ey > 100 || Math.abs(ep) > 30) { e.x = e.y = e.yaw = e.prog = e.h = 0; }
      else {
        e.x = ex; e.y = ey; e.prog = ep; e.h += o.h - r.h;
        e.yaw = Math.atan2(Math.sin(_old.yaw + e.yaw - _pred.yaw), Math.cos(_old.yaw + e.yaw - _pred.yaw));
      }
    }
  }
  if (e) { car.x = _pred.x + e.x; car.y = _pred.y + e.y; car.yaw = _pred.yaw + e.yaw; car.prog = _pred.prog + e.prog; car.h = r.h + e.h; }
  else { car.x = _pred.x; car.y = _pred.y; car.yaw = _pred.yaw; car.prog = _pred.prog; car.h = r.h; }
  const m = car.prog % race.T.length; car._lapProg = m < 0 ? m + race.T.length : m;
  // where on the road that is (the help that brakes for and passes other cars goes by it)
  const q = nearest(race.T, car.x, car.y, car.i);
  if (Math.abs(q.lat) > race.T.width) { const g = nearest(race.T, car.x, car.y); car.i = g.i; car.lat = g.lat; } else { car.i = q.i; car.lat = q.lat; }
}

export function startLights(race) {
  if (race.phase !== 'grid') return;
  race.phase = 'lights'; race.lightsT = 0; race.lit = 0;
}

// what is under a point of the car: (x, y), lat metres across the road at the car's sample q
export function surfaceAt(race, car, q, x, y, lat) {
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
const _aeroOut = { downK: 1, dragK: 1 };
function aeroOf(car) {
  const d = car.damage || 0, a = car.drs ? 0 : car.aero || 0;
  _aeroOut.downK = (car.drs ? 0.82 : 1) * (1 - (1 - STRAIGHT.down) * a) * (car.tow ? 0.92 : 1) * (1 - 0.3 * d);
  _aeroOut.dragK = (car.drs ? 0.75 : 1) * (1 - (1 - STRAIGHT.drag) * a) * (car.tow ? 0.8 + 0.08 * a : 1) * (1 + 0.3 * d);
  return _aeroOut;
}
// Straight mode and corner mode (the 2026 cars): in a zone (sZonesOf: the child's own, or line.js:
// straightZones) the wings lie flat while the car is driven straight and hard on a dry road, and are up again
// the moment the brake is touched, the zone ends, the road bends, the car goes on turning or slides, or the race
// is neutralised. Pulling out to pass and back in is no corner: they stay flat through it. Like
// Overtake mode it is not for the first lap: race control enables the two together (race.otOn). With the help
// that works the modes (rules.js: aids.modes) and for the computer's drivers they lie flat by themselves; a
// driver without it asks for it (inp.sm: once to lay them flat, again to raise them), and car.smReady says
// when asking will do something. car.aero: 0 corner mode … 1 straight mode (a fifth of a second to lie down).
const LANE_T = 1.2;                 // s of turning one way that is still a change of lane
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
  // (they open with the car settled, and once open stay so through a lift, a twitch or a change of lane. A key
  // or a thumb button is all of the wheel or none, so how far it is turned says nothing: what counts is how long
  // the car is turned one way, LANE_T, and whether the road itself asks for a corner)
  const settled = car.v > 18 && side < 8 && turn < 0.3 && Math.abs(car.vl || 0) < 2;
  // (turning more than the road does: following a long gentle bend is driving straight on)
  const bend = race.T.k[car.i] * car.v * car.v, over = (car.yr || 0) * car.v - bend;
  const way = turn >= 0.5 ? Math.sign(inp.steer) : Math.abs(over) >= 15 ? Math.sign(over) : 0;
  car.turnT = way && way === car.turnWay ? (car.turnT || 0) + dt : 0;
  car.turnWay = way;
  const stay = car.v > 14 && Math.abs(bend) < 15 && car.turnT < LANE_T && Math.abs(car.vl || 0) < Math.max(4, car.v * 0.12);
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
function profileOf(race, car, k = 1, muVal = -1) {
  const d = car.damage || 0;
  const mu = (muVal >= 0 ? muVal : tyreMu(race, car)) * k;
  const dn = 1 - 0.3 * d, dr = 1 + 0.3 * d;
  const pk = Math.round(mu * 50) * 16777216 + Math.round(dn * 20) * 65536 + Math.round(dr * 20) * 256 + 20;
  if (car._profKey === pk && car._profT === race.T) return car._prof;
  const P = speedProfile(race.T, mu, dn, dr);
  car._profKey = pk; car._profT = race.T; car._prof = P;
  return P;
}

// Deformation follows impact energy, with a dead band for light taps.
function impactDamage(joules) {
  const equivalentSpeed = Math.sqrt(2 * joules / CAR.mass);
  return Math.min(.55, (Math.max(0, equivalentSpeed - 6) / 65) ** 2);
}

// Full and High help catch a violent rotation after the impulse. Leave
// linear momentum and the player's steering alone, even in Fun.
function catchSpin(race, car) {
  if (!car.local || !car.human || car.air || !aidsOf(race.rules).keep) return;
  car.yr = clamp(car.yr, -2.4, 2.4);
}

// a hit of `hit` m/s against something solid: the noise, the damage, the marshals
function crash(race, car, point, nx, ny, bounce, friction) {
  const { x, y } = point;
  const hit = hitWall(car, x, y, nx, ny, bounce, friction, point);
  if (hit > 4) catchSpin(race, car);
  if (hit > 6 && race.t - car.lastHit > 0.5) {
    car.lastHit = race.t;
    race.events.push({ type: 'bonk', car: car.id, power: hit, x, y });
    if (race.rules.damage) car.damage = Math.min(1, car.damage + impactDamage(point.crush));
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
  const q0 = nearest(T, car.x, car.y, car.i, 6, _q0);
  const sy0 = Math.sin(car.yaw), cy0 = Math.cos(car.yaw);
  const sx = -sy0 * 0.8, sy = cy0 * 0.8, across = sx * T.nx[q0.i] + sy * T.ny[q0.i];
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
  const sL = S[surfaceAt(race, car, q0, car.x + sx, car.y + sy, q0.lat + across)];
  const sR = S[surfaceAt(race, car, q0, car.x - sx, car.y - sy, q0.lat - across)];
  const gL = sL[0], rL = sL[1], gR = sR[0], rR = sR[1];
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
  // A keyboard often has both pedals held while changing from W to S.
  if (aids.tc && brk > 0) thr *= 1 - clamp(brk * 2, 0, 1);
  // stopped with the brake held: reverse
  const reverse = (inp.thr || 0) < 0.05 && thr < 0.05 && brk > 0.5 && car.v < 0.5 && Math.abs(car.vl) < 1.5;
  // (with no electronics between the foot and the wheels, a key is a pedal pressed progressively:
  // it takes most of a second to reach the floor, and tapping it holds it part way)
  car.brk += (brk - car.brk) * Math.min(1, dt * (brk < car.brk || aids.abs ? 18 : 3.5));

  // the wheel: its reach shrinks with speed, as the corner the tyres can hold opens out
  // (without the steering aid it turns well past that, and the fronts scrub)
  const ae = aeroOf(car), downK = ae.downK, dragK = ae.dragK;
  // (hands: quick at walking pace, and nobody throws the wheel from lock to lock at 300 km/h)
  const wheel = clamp(inp.steer, -1, 1);
  // Cross the centre progressively on a reversal. Letting go should
  // straighten the wheel promptly, even at the end of a fast straight.
  let response = aids.steer ? 9 : 9 / (1 + Math.abs(car.v) / 25);
  if (aids.rateControl) response = wheel === 0 ? 19 : wheel * car.steer < 0 ? 6 : 15;
  else if (!aids.steer && wheel === 0) response = 12;
  car.steer += (wheel - car.steer) * Math.min(1, dt * response);
  let delta = aids.rateControl ? assistedLock(car, mu, downK)
    : car.steer * steerReach(Math.abs(car.v), mu, downK, aids.steer ? 1 : 1.15);
  if (aids.rateControl) {
    // Ease off the accelerator as the driver asks for the whole grip in a corner.
    if (car.v > 8) thr *= 1 - .85 * Math.abs(car.steer) ** 1.5;
  } else if (aids.steer && car.v > 8) {
    // the rear is sliding: the front wheels turn the way the car is going (opposite lock)
    const slide = clamp((Math.abs(car.slipR) - PEAK_SLIP * 0.7) / (PEAK_SLIP * 0.6), 0, 1);
    if (slide > 0) delta = clamp(delta + Math.atan2(car.vl + CAR.front * car.yr, car.v) * 0.85 * slide, -CAR.steerLock, CAR.steerLock);
  }

  car.thr += (thr - car.thr) * Math.min(1, dt * (thr < car.thr || aids.tc ? 14 : 2.2));

  // the car moves (vehicle.js)
  const px = car.x, py = car.y;
  car.wheelAngle = delta;
  _ctl.delta = delta; _ctl.thr = car.thr; _ctl.brk = reverse ? 0 : car.brk; _ctl.reverse = reverse;
  _env.muL = gL; _env.muR = gR;
  _env.mu = mu; _env.crr = (rL + rR) * 0.5; _env.crrL = rL; _env.crrR = rR;
  _env.gn = car.air ? 0 : car.gn; _env.slopeX = GRAV * Math.sin(car.pitch || 0); _env.slopeY = GRAV * Math.sin(car.roll || 0);
  _env.dragK = dragK; _env.downK = downK;
  // (a player's car the computer drives while they are away: an average driver's power, and no catching up)
  _env.powerK = (car.human ? (car.bot ? car.power : 1) : car.power * (rules.catchup ? catchup(race, car) ** 2.5 : 1)) * (rules.fuel ? (car.fuel > 0 ? 1 - 0.05 * car.fuel : 0.22) : 1);
  _env.extraPower = (boostOn ? 120e3 : 0) + (car.ot.active ? 90e3 : 0);
  _env.tc = aids.tc; _env.abs = aids.abs; _env.esc = aids.esc;
  drive(car, _ctl, _env, dt);
  // Plot edges and bridge rails use the same footprint as placed walls.
  if (Math.abs(car.x) > HALF - CAR_R) boundary(race, car, -Math.sign(car.x), 0, HALF - Math.abs(car.x));
  if (Math.abs(car.y) > HALF - CAR_R) boundary(race, car, 0, -Math.sign(car.y), HALF - Math.abs(car.y));

  // where on the road now (a car that cut across the grass onto another piece of road is on that one)
  let q = nearest(T, car.x, car.y, car.i, 6, _q1);
  if (Math.abs(q.lat) > T.width / 2 + 3) {
    const g = nearest(T, car.x, car.y, -1, 40, _q2);
    if (Math.abs(g.lat) < T.width / 2 + 2 && Math.abs(T.h[g.i] - car.h) < 2) q = g;
  }
  // up on a bridge's deck (by the car's own height: a car on the grass below is not): its rails are walls.
  // (Road over water is a deck too. There the land beside it is at the road's height, so only a car at the
  // rail from the road's side is held: one in the water beside the bridge is not pulled onto it.)
  const onBridge = deckOf(race.terrain, T)[q.i] && car.h > T.h[q.i] - 1.5, railAt = T.width / 2 + RAIL - PARAPET;
  if (onBridge && Math.abs(q.lat) > railAt - CAR_R && (isSpan(T, q.i) || Math.abs(q.lat) < railAt + 1.55)) {
    const side = Math.sign(q.lat);
    q.lat -= side * boundary(race, car, -T.nx[q.i] * side, -T.ny[q.i] * side, railAt - Math.abs(q.lat));
  }
  let d = q.dist - (car.lastDist ?? q.dist);
  if (d > T.length / 2) d -= T.length; else if (d < -T.length / 2) d += T.length;
  car.prog += d;
  const mp = car.prog % T.length; car._lapProg = mp < 0 ? mp + T.length : mp;
  car.lastDist = q.dist;
  car.i = q.i; car.lat = q.lat;
  // the ground under the car: a step too tall to drive up is a wall (the ground rising that much in one
  // step – a bridge's side, a deck's edge; a car that's somehow below the ground is lifted onto it instead)
  const ground = groundUnder(race, car.x, car.y, q.i, car.h);
  if (!car.air && ground > car.h + 0.7 && ground - groundUnder(race, px, py, q.i, car.h) > 0.7) {
    const dx = px - car.x, dy = py - car.y, dl = Math.sqrt(dx * dx + dy * dy) || 1, nx = dx / dl, ny = dy / dl;
    car.x = px; car.y = py;
    crash(race, car, { x: car.x - nx * RADIUS, y: car.y - ny * RADIUS }, nx, ny, 0.1, 0.3);
  } else verticalMotion(race, car, ground, dt, downK);
  attitude(race, car);

  // tyres wear: by how much of their grip is asked of them, far more when they slide
  const speed = Math.sqrt(car.v * car.v + car.vl * car.vl);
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
  if (race.phase === 'race' && speed < 2 && inp.thr > 0.3) {
    car.stuck += dt;
    const quick = car.human && aids.keep && race.t - car.lastHit < 3 && car.lastHit > 0;
    if (car.stuck > (quick ? 1.15 : 2.5)) {
      car.stuck = 0; car.respawn = quick ? .35 : .6; car.ghost = 2.5;
      if (!quick) incident(race, 'vsc');
    }
  } else car.stuck = 0;
  // going the wrong way
  const fwd = Math.cos(car.yaw) * T.tx[q.i] + Math.sin(car.yaw) * T.ty[q.i];
  if (fwd < -0.4 && car.v > 5) car.wrong += dt; else car.wrong = Math.max(0, car.wrong - dt * 2);

  collideWorld(race, car, px, py);
}

// ---- up and down: the ground, gravity, downforce, flying and landing ---------------------------------

// the height of what is under a point: the road and its earth banks, a bridge
// (or, for a car beneath it, the ground under it), else the plain ground
// The height of the ground at (x, y): the land there (terrain.js: flat, earth banks beside raised road,
// cuttings, lake beds; in water a car's wheels go only so deep), or a piece of road that passes there:
// its deck and shoulder, as the world draws them. A bridge's deck only for a car up on it.
export function groundUnder(race, x, y, hint, carH) {
  const { T } = race, G = T._ground || groundGrid(T);
  let best = standH(race.terrain, x, y);
  const cx = Math.floor(x * G.invC) - G.minCx, cy = Math.floor(y * G.invC) - G.minCy;
  if (cx < 0 || cy < 0 || cx >= G.gw || cy >= G.gh) return best;
  const list = G.cells[cy * G.gw + cx];
  if (!list) return best;
  const Tx = T.x, Ty = T.y, Tnx = T.nx, Tny = T.ny, Ttx = T.tx, Tty = T.ty, Tk = T.k, Th = T.h;
  const reach = G.reach, dsArr = G.ds, spanArr = G.span, n = T.n;
  for (let m = 0; m < list.length; m++) {
    const i = list[m];
    const dx = x - Tx[i], dy = y - Ty[i];
    const lat = dx * Tnx[i] + dy * Tny[i];
    const alat = lat < 0 ? -lat : lat;
    if (alat > reach[i]) continue;
    // along this sample's slice of road, to the next sample (widened on a bend's outside, where slices fan out)
    const along = dx * Ttx[i] + dy * Tty[i], ds = dsArr[i];
    const ak = Tk[i] < 0 ? -Tk[i] : Tk[i];
    const tol = 0.5 * ds * alat * ak + 0.25;
    if (along < -tol || along > ds + tol) continue;
    if (spanArr[i] && carH < Th[i] - 1.5) continue;
    const j = i + 1 < n ? i + 1 : 0;
    const u = along <= 0 ? 0 : along >= ds ? 1 : along / ds;
    const h = surfaceH(T, i, lat) * (1 - u) + surfaceH(T, j, lat) * u;
    if (h > best) best = h;
  }
  return best;
}
// which samples' road reaches each 8 m cell (made once per track)
function groundGrid(T) {
  if (T._ground) return T._ground;
  const C = 8, invC = 1 / C, n = T.n;
  const reach = new Float32Array(n), ds = new Float32Array(n), span = new Uint8Array(n);
  const exArr = new Float32Array(n), eyArr = new Float32Array(n), mxArr = new Float32Array(n), myArr = new Float32Array(n);
  let minCx = Infinity, minCy = Infinity, maxCx = -Infinity, maxCy = -Infinity;
  for (let i = 0; i < n; i++) {
    const j = i + 1 < n ? i + 1 : 0;
    const sp = isSpan(T, i) ? 1 : 0;
    span[i] = sp;
    const R = T.width / 2 + (sp ? RAIL : SHOULDER);
    reach[i] = R;
    const dx = T.x[j] - T.x[i], dy = T.y[j] - T.y[i];
    const d = Math.sqrt(dx * dx + dy * dy) || STEP;
    ds[i] = d;
    const pad = 0.5 * d * R * Math.abs(T.k[i]) + 0.35;
    const tx = Math.abs(T.tx[i]), ty = Math.abs(T.ty[i]), nx = Math.abs(T.nx[i]), ny = Math.abs(T.ny[i]);
    const ex = tx * (d * 0.5 + pad) + nx * R + 0.5;
    const ey = ty * (d * 0.5 + pad) + ny * R + 0.5;
    const mx = (T.x[i] + T.x[j]) * 0.5, my = (T.y[i] + T.y[j]) * 0.5;
    exArr[i] = ex; eyArr[i] = ey; mxArr[i] = mx; myArr[i] = my;
    const x0 = Math.floor((mx - ex) * invC), x1 = Math.floor((mx + ex) * invC);
    const y0 = Math.floor((my - ey) * invC), y1 = Math.floor((my + ey) * invC);
    if (x0 < minCx) minCx = x0; if (x1 > maxCx) maxCx = x1;
    if (y0 < minCy) minCy = y0; if (y1 > maxCy) maxCy = y1;
  }
  const gw = Math.max(1, maxCx - minCx + 1), gh = Math.max(1, maxCy - minCy + 1);
  const cells = new Array(gw * gh);
  for (let i = 0; i < n; i++) {
    const x0 = Math.floor((mxArr[i] - exArr[i]) * invC) - minCx, x1 = Math.floor((mxArr[i] + exArr[i]) * invC) - minCx;
    const y0 = Math.floor((myArr[i] - eyArr[i]) * invC) - minCy, y1 = Math.floor((myArr[i] + eyArr[i]) * invC) - minCy;
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * gw;
      for (let cx = x0; cx <= x1; cx++) {
        const k = row + cx;
        if (cells[k]) cells[k].push(i); else cells[k] = [i];
      }
    }
  }
  return (T._ground = { C, invC, minCx, minCy, gw, gh, cells, reach, ds, span });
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

// Static obstacles take none of the impulse or position correction.
function boundary(race, car, nx, ny, clearance) {
  const hit = boundaryContact(car, nx, ny, clearance);
  if (!hit) return 0;
  car.x += nx * hit.depth; car.y += ny * hit.depth;
  crash(race, car, hit, nx, ny, .1, .25);
  return hit.depth;
}

function collideWorld(race, car, oldX, oldY) {
  if (car.ghost > 0) return;
  const list = race.col.near(car.x, car.y);
  if (!list.length) return;
  const ax = Math.cos(car.yaw), ay = Math.sin(car.yaw);
  for (const obstacle of list) {
    const hit = obstacleContact(car, obstacle, oldX, oldY, ax, ay);
    if (!hit) continue;
    const { nx, ny, depth } = hit;
    car.x -= nx * depth; car.y -= ny * depth;
    crash(race, car, hit, -nx, -ny);
  }
}

// Each screen resolves only the cars it owns.
export function bumpCars(race) {
  if (race.rules.collisions === 'ghost') return;
  const cars = race.cars, lim2 = (2 * CAR_R) ** 2;
  for (let a = 0; a < cars.length; a++) {
    const A = cars[a];
    if (A.ghost > 0 || A.respawn > 0 || A.pit.state) continue;
    for (let b = a + 1; b < cars.length; b++) {
      const B = cars[b];
      if (!A.local && !B.local) continue;
      if (B.ghost > 0 || B.respawn > 0 || B.pit.state) continue;
      if (Math.abs(A.h - B.h) > 3) continue; // one on a bridge, one under it
      const ddx = B.x - A.x, ddy = B.y - A.y;
      if (ddx * ddx + ddy * ddy > lim2) {
        // A fast crossing can finish outside the bounding circles.
        const vx = (B.travelX || 0) - (A.travelX || 0), vy = (B.travelY || 0) - (A.travelY || 0);
        const t = clamp((ddx * vx + ddy * vy) / (vx * vx + vy * vy || 1), 0, 1);
        if ((ddx - vx * t) ** 2 + (ddy - vy * t) ** 2 > lim2) continue;
      }
      const hit = carContact(A, B);
      if (!hit) continue;
      const { nx, ny, depth: pen, x: px, y: py } = hit;
      // (each car is pushed half the way out: a friend's car takes its half on its own screen)
      const ka = A.local ? 0.5 : 0, kb = B.local ? 0.5 : 0;
      A.x -= nx * pen * ka; A.y -= ny * pen * ka;
      B.x += nx * pen * kb; B.y += ny * pen * kb;
      const rel = hitCars(A, B, px, py, nx, ny, A.local, B.local, undefined, undefined, hit);
      if (rel <= 4) continue;
      catchSpin(race, A); catchSpin(race, B);
      // Cool down each pair separately. A chain reaction may involve
      // multiple cars, while one sustained rub should count only once.
      const times = A.bumpTimes ??= new Map();
      if (race.t - (times.get(B.id) ?? -Infinity) < .35) continue;
      times.set(B.id, race.t);
      race.events.push({ type: 'bump', car: A.id, other: B.id, power: rel, x: px, y: py });
      if (race.rules.damage) {
        const loss = impactDamage(hit.crush * .5);
        if (A.local) A.damage = Math.min(1, A.damage + loss);
        if (B.local) B.damage = Math.min(1, B.damage + loss);
      }
    }
  }
}

function placeOnTrack(race, car) {
  const { T } = race;
  const q = nearest(T, car.x, car.y, car.i, 60);
  const f = wrap(T, q.i + 3);
  const p = pointAt(T, f, 0);
  car.x = p.x; car.y = p.y; car.h = p.h; car.yaw = Math.atan2(p.ty, p.tx); car.air = false; car.vh = 0;
  car.stuck = car.wrong = car.axF = car.ayF = car.slipF = car.slipR = 0;
  car.v = 14; car.vl = 0; car.yr = 0; car.gear = 0; car.gn = GRAV; car.spin = 0; car.steer = car.wheelAngle = 0;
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
  let speed = T.pit.speed, lat, freeTravel = Infinity;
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
    if (!first || gap >= 40 || Math.abs(Math.abs(o.lat) - Math.abs(lat)) >= 2.6) continue;
    // Adjacent garages are 12 m apart. The normal 10 m queue gap
    // stops a car before it can turn out alongside the next garage.
    // A speed target alone cannot prevent overlap during brake lag.
    freeTravel = Math.min(freeTravel, Math.max(0, gap - 6));
    const clearance = st.state === 'out' && o.pit.state === 'stop' ? 6 : 10;
    const room = gap - clearance, aheadSpeed = Math.max(0, o.v);
    speed = Math.min(speed, room > 0 ? Math.sqrt(aheadSpeed ** 2 + 10 * room) : Math.max(0, aheadSpeed + 2.5 * room));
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
      // A car leaving another box has already committed to the fast lane,
      // even while its wheels are still in the working lane.
      if (o.pit.state === 'stop' || (o.pit.state === 'in' && Math.abs(o.lat) > off + 3)) return false;
      const gap = along(o) - into;
      // Look through the merge. A car just released behind us can cover
      // eleven metres in 1.3 seconds even when its current speed is zero.
      const horizon = 1.3, speed = Math.max(0, o.v);
      const travel = speed * horizon + (o.pit.state === 'out'
        ? Math.min(.5 * 13 * horizon ** 2, Math.max(0, T.pit.speed - speed) * horizon) : 0);
      if (gap >= 10 || gap <= -8 - travel) return false;
      // A team-mate queuing for this very box cannot move until we
      // clear it. Cars behind that queue cannot accelerate through it.
      const queued = race.cars.some((q) => q.pit.state === 'in' && q.pit.box === st.box
        && along(q) >= along(o) && along(q) <= into - 6);
      return !queued;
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
  if (car.v * dt > freeTravel) car.v = freeTravel / dt;
  const f = car.i + (car.v * dt) / STEP + (car.fracI || 0);
  car.fracI = f - Math.floor(f);
  const ni = wrap(T, Math.floor(f));
  const p = pointAt(T, ni + car.fracI, lat);
  const yaw = Math.atan2(p.y - car.y, p.x - car.x);
  if (st.state === 'stop') car.yaw += angDiff(Math.atan2(T.ty[ni], T.tx[ni]), car.yaw) * Math.min(1, dt * 8);   // (square in its box)
  else if (car.v > 0.5) car.yaw += angDiff(yaw, car.yaw) * Math.min(1, dt * 8);
  let d = T.s[ni] + car.fracI * STEP - (car.lastDist ?? T.s[ni]);
  if (d > T.length / 2) d -= T.length; else if (d < -T.length / 2) d += T.length;
  car.prog += d;
  const mp = car.prog % T.length; car._lapProg = mp < 0 ? mp + T.length : mp;
  car.lastDist = T.s[ni] + car.fracI * STEP;
  car.x = p.x; car.y = p.y; car.h = p.h; car.i = ni; car.lat = lat; car.steer *= 0.9; car.wheelAngle = 0;
  car.vl = 0; car.yr = 0; car.gear = 1; car.rpm = CAR.idle + car.v * 180; car.air = false; car.vh = 0;
  car.surface = 'road';
}

// ---- the computer drivers -----------------------------------------------------------

// The steering that takes the car to a point `look` metres up the road, lat metres across it
// (pure pursuit: the arc through the rear axle and that point), as a share of the wheel's reach.
function steerTo(race, car, look, lat, mu, downK, reachK = 1) {
  const { T } = race;
  const p = pointXY(T, car.i + look / STEP, lat, _ptXY);
  const dx = p.x - car.x, dy = p.y - car.y, dist = Math.sqrt(dx * dx + dy * dy) || 1;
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
  _pedalsOut.thr = e < -1 ? 1 : e < 0.5 ? clamp(0.25 - e * 0.5, 0, 1) : 0;
  _pedalsOut.brk = e > 0.5 ? clamp((e - 0.5) / 3.5, 0, 1) : 0;
  return _pedalsOut;
}
// the profile's ceiling a little way ahead (the time a foot and a brake take)
function limitAhead(race, car, P) {
  const { T } = race, n = Math.max(1, Math.round((Math.abs(car.v) * 0.14) / STEP));
  const lim = P.lim, tn = T.n;
  let v = 200, idx = car.i;
  for (let k = 0; k <= n; k++) {
    if (lim[idx] < v) v = lim[idx];
    if (++idx === tn) idx = 0;
  }
  return v;
}

// The other cars, for a driver heading for latT across the road: the speed that keeps it off the
// tail of the one ahead (vCap), and where to go to pass a slower one and to leave room for one
// alongside (latT). The computer's drivers use it, and so does the help a child gets.
function traffic(race, car, latT, P) {
  const { T } = race, L = T.length, halfL = L * 0.5;
  let vCap = Infinity, beside = 0;
  const cornerSoon = P.lim[wrap(T, car.i + 12)] < car.v + 10 || P.lim[wrap(T, car.i + 5)] < car.v + 6;
  const cp = car._lapProg !== undefined ? car._lapProg : (((car.prog % L) + L) % L);
  const cars = race.cars, scOn = !!race.sc.state, halfW15 = T.width / 2 - 1.5;
  for (let i = 0; i < cars.length; i++) {
    const o = cars[i];
    if (o === car || o.pit.state || o.respawn > 0) continue;
    if (Math.abs(o.h - car.h) > 3) continue;
    const op = o._lapProg !== undefined ? o._lapProg : (((o.prog % L) + L) % L);
    let d = op - cp;
    if (d > halfL) d -= L; else if (d < -halfL) d += L;
    const side = o.lat - car.lat, aSide = side < 0 ? -side : side;
    if (d > 0 && d < 70 && (aSide < 2.3 || (d > 3 && Math.abs(o.lat - latT) < 2.4))) {
      const room = d - 7, ov = o.v > 0 ? o.v : 0;
      const cap = room > 0 ? Math.sqrt(ov * ov + 26 * room) : ov - 2;
      if (cap < vCap) vCap = cap;
    }
    if (d > 1 && d < 7 && aSide < 4 && cornerSoon) {
      const cap = (o.v > 0 ? o.v : 0) - 1;
      if (cap < vCap) vCap = cap;
    }
    if (!scOn && d > 2 && d < 30 && Math.abs(o.lat - latT) < 2.6 && o.v < car.v + 3) {
      if (!car.aiSide) car.aiSide = o.lat > 0 ? -1 : 1;
      latT = clamp(o.lat + car.aiSide * 3.3, -halfW15, halfW15);
    }
    if (d > -6.5 && d < 6.5 && aSide < 3.6) {
      if (aSide >= 0.3) {
        const ab = beside < 0 ? -beside : beside, nb = 3 - aSide + 0.6;
        beside = (side > 0 ? 1 : -1) * (nb > ab ? nb : ab);
      }
    }
  }
  if (beside) {
    const ab = (beside < 0 ? -beside : beside) - 0.6;
    const push = ab > 0 ? ab : 0;
    latT = beside > 0 ? Math.min(latT, car.lat - push) : Math.max(latT, car.lat + push);
  }
  if (race.t % 3 < 0.02) car.aiSide = 0;
  _trafficOut.vCap = vCap; _trafficOut.latT = latT;
  return _trafficOut;
}

function aiInput(race, car) {
  const { T } = race;
  const mu = tyreMu(race, car), downK = aeroOf(car).downK;
  // a slower driver leaves more of the grip unused (and so brakes earlier, corners slower)
  const use = 0.72 + 0.28 * Math.min(1, car.skill);
  const P = profileOf(race, car, use, mu);
  const look = 7 + Math.abs(car.v) * 0.32;
  let latT = lineLat(T, car.i + look / STEP);
  // the other cars: don't run into the one ahead, go round a slower one, leave room for one alongside
  const tr = traffic(race, car, latT, P);
  const vCap = tr.vCap; latT = tr.latT;
  // a little wobble for the easy ones
  car.aiWobble += (Math.random() - 0.5) * 0.4;
  car.aiWobble *= 0.98;
  latT = clamp(latT + car.aiWobble * (1 - car.skill) * 6, -T.width / 2 + 1.2, T.width / 2 - 1.2);
  const steer = steerTo(race, car, look, latT, mu, downK);
  // (off the line – passing, or made to by a car alongside – the corner is tighter than the profile's)
  const L = T.line || racingLine(T);
  const offLine = Math.abs(car.lat - L.lat[car.i]) > 2.5 ? 0.93 : 1;
  const ped = pedalsFor(car, Math.min(limitAhead(race, car, P) * offLine, vCap));
  let thr = ped.thr, brk = ped.brk;
  // off the road, or pointing the wrong way after a spin: gently, until it is back
  const facing = Math.cos(car.yaw) * T.tx[car.i] + Math.sin(car.yaw) * T.ty[car.i];
  if (facing < 0.3 || car.surface === 'grass' || car.surface === 'sand') { thr = Math.min(thr, car.v > 22 ? 0 : 0.5); }
  const straight = Math.abs(T.k[wrap(T, car.i + 20)]) < 1 / 250;
  _aiInp.steer = steer; _aiInp.thr = thr; _aiInp.brk = brk;
  _aiInp.boost = straight && car.energy > 0.35 && race.phase === 'race';
  _aiInp.ot = true;
  return _aiInp;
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
    const haveTyres = race._tyres || (race._tyres = tyresOf(r));
    const best = tyreFor(A, haveTyres);           // (the rain tyre for the road as it is, or '': a slick)
    // (the radar: a stop is worth it for weather that stays a while, not for a shower that is nearly over)
    const turn = race._wxTurn, wetNow = isWet(A.kind);
    // (once called, the call stands unless the turn is nearly here: no dithering on the way to the pits)
    // (and not with the flag nearly in sight: a stop for the weather in the last lap and a half never pays)
    const worth = toGo > (car.crew === 'rain' || car.crew === 'dry' ? 1 : 1.5);
    if (best && !rainTyre && worth && wetNow && turn > (car.crew === 'rain' ? 25 : 45)) why = 'rain';
    else if (!best && rainTyre && road < 0.25 && worth && !wetNow && turn > (car.crew === 'dry' ? 25 : 40)) why = 'dry';
    // Whatever the stop is for, the tyres that go on are the ones for the road the car will leave the pits on:
    // as it is now, or as the radar says it will be in a moment.
    const then = turn < 25 ? (wetNow ? '' : tyreFor(WET_ROAD, haveTyres)) : best;
    if (then) next = then;
    else if (rainTyre || car.tyre.next === 'wet' || car.tyre.next === 'inter') next = r.compounds.find((c) => c !== car.tyre.c) || r.compounds[0];
  }
  // (a call for fuel, worn tyres or the stop that is owed stands until the car has been in; one for the weather is taken back if the weather turns again)
  if (!why && (car.crew === 'fuel' || car.crew === 'tyres' || car.crew === 'owed')) why = car.crew;
  // With no rain tyre to fit: the softest of the rules' tyres that lasts what is left of the race, going by how
  // this set has worn here.
  if (why && !next && r.tyreWear > 0 && r.compounds.length > 1) {
    const onIt = Math.max(0.3, (car.prog - (car.tyre.at || 0)) / T.length), per = car.tyre.wear / onIt / (COMPOUNDS[car.tyre.c] || COMPOUNDS.medium).wear;
    const order = race._dryOrder || (race._dryOrder = ['soft', 'medium', 'hard'].filter((c) => r.compounds.includes(c)));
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
  const out = _assistOut;
  out.steer = inp.steer || 0; out.thr = inp.thr || 0; out.brk = inp.brk || 0;
  out.boost = !!inp.boost; out.ot = !!inp.ot; out.sm = !!inp.sm; out.modes = !!inp.modes;
  const r = race.rules;
  if (r.autoThrottle) out.thr = inp.brk > 0.1 ? 0 : 1;
  // If Fun is switched to Medium its auto gas would otherwise keep the
  // pedal floored into hairpins. Let the speed plan work the pedals only.
  const autoPedals = aids.brake || (aids.rateControl && r.autoThrottle);
  if (!autoPedals && !aids.follow && !aids.keep) return out;
  const { T } = race;
  const mu = tyreMu(race, car), downK = aeroOf(car).downK;
  const look = 7 + Math.abs(car.v) * 0.32, room = T.width / 2 - 1.7;
  let P = null, lookLat = NaN;
  if (autoPedals && car.v > 3) {
    // brakes for the corner ahead (a little early: some of the grip kept in hand; earlier still off the racing
    // line, where the corner is tighter), and no throttle while it does
    const L = T.line || racingLine(T);
    const offLine = 1 - 0.16 * clamp((Math.abs(car.lat - L.lat[car.i]) - 1.5) / 4, 0, 1);
    P = profileOf(race, car, aids.pace || 0.92, mu);
    lookLat = lineLat(T, car.i + look / STEP);
    // (and for the car ahead: it doesn't drive into the back of it)
    const seen = traffic(race, car, lookLat, P);
    car.passLat = seen.latT;
    const vt = Math.min(limitAhead(race, car, P) * offLine, seen.vCap);
    const p = pedalsFor(car, vt);
    if (p.brk > 0) { out.brk = Math.max(out.brk || 0, p.brk); out.thr = 0; } else out.thr = Math.min(out.thr || 0, Math.max(p.thr, 0.15));
  }
  if (aids.follow && !car.pit.state) {
    // The wheel says where across the road to be, and the car drives there: let go, the racing
    // line; held left or right, that edge of the road. It can't be steered off the road.
    // (all of the road on a straight; near a corner, and in it, only a little off the line)
    if (!P) P = profileOf(race, car, aids.pace || 0.92, mu);
    const n = Math.round((Math.abs(car.v) * 1.6 + 10) / STEP);
    let vmin = 200;
    for (let k = 0; k <= n; k += 2) {
      const lv = P.lim[wrap(T, car.i + k)];
      if (lv < vmin) vmin = lv;
    }
    const dry = (1 - Math.min(1, Math.max(race.air.wet, race.air.snow) * 2.5)) * clamp((mu - 0.84) / 0.08, 0, 1);
    const free = clamp((vmin / Math.max(12, car.v) - 1.02) / 0.25, 0.2 + 0.25 * dry, 1), quick = DT * (1.3 + 2.7 * dry);
    car.lane = clamp((car.lane || 0) + clamp(clamp(inp.steer || 0, -1, 1) - (car.lane || 0), -quick, quick), -1, 1);
    const far = 9 + Math.abs(car.v) * 0.5, line = lineLat(T, car.i + far / STEP);
    if (Number.isNaN(lookLat)) lookLat = lineLat(T, car.i + look / STEP);
    const pass = car.passLat - lookLat;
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
  const best = race._leadHumanProg;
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
  const { T, rules } = race, cars = race.cars;
  // Race control: Overtake mode and DRS are for racing, not for the scrum at the start. They are enabled
  // when the leader has done the first lap, taken away while a safety car is out, and given back at the
  // green. (From what every screen of a room knows, the laps and the safety car, so all agree.)
  if (rules.overtake !== 'none') {
    let anyLap1 = false;
    for (let i = 0; i < cars.length; i++) if (cars[i].lap >= 1) { anyLap1 = true; break; }
    const on = race.phase === 'race' && !race.sc.state && anyLap1;
    if (on !== !!race.otOn) {
      race.otOn = on;
      if (on) race.events.push({ type: 'otEnabled' });           // (and straight mode with it: wings())
      else for (let i = 0; i < cars.length; i++) if (cars[i].local) { cars[i].ot.ready = false; cars[i].drs = false; }
    }
  }
  if (race.yellows.length) {
    let w = 0;
    for (let i = 0; i < race.yellows.length; i++) if (race.yellows[i].until > race.t) race.yellows[w++] = race.yellows[i];
    race.yellows.length = w;
  }
  const sorted = race._sorted || (race._sorted = []);
  sorted.length = cars.length;
  for (let i = 0; i < cars.length; i++) sorted[i] = cars[i];
  // Insertion sort (O(C) when nearly sorted, zero allocations)
  for (let i = 1; i < sorted.length; i++) {
    const x = sorted[i];
    let j = i - 1;
    while (j >= 0) {
      const y = sorted[j];
      const cmp = x.finished !== y.finished ? (x.finished ? -1 : 1) : x.finished ? x.finishT - y.finishT : y.prog - x.prog;
      if (cmp >= 0) break;
      sorted[j + 1] = y;
      j--;
    }
    sorted[j + 1] = x;
  }
  for (let k = 0; k < sorted.length; k++) sorted[k].place = k + 1;
  const pr = pitRange(T), leadProg = sorted.length ? sorted[0].prog : 0;
  const zones = race.zones, hasYellows = race.yellows.length > 0;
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
      if (zones.length) {
        const was = car.prevI ?? car.i;
        const stepDist = ahead(T, was, car.i);
        if (stepDist > 0 && stepDist < 40) {
          for (let zi = 0; zi < zones.length; zi++) {
            if (ahead(T, was, zones[zi]) < stepDist) {
              const front = k > 0 ? sorted[k - 1] : null;
              const gapM = front ? front.prog - car.prog : Infinity;
              const close = front && !front.finished && gapM < Math.max(car.v, 20);
              if (rules.overtake === 'overtake' && close && race.otOn) { car.ot.ready = true; car.ot.left = ZONE_LEN; race.events.push({ type: 'otReady', car: car.id }); }
              if (rules.overtake === 'drs' && close && race.otOn) { car.drs = true; car.ot.left = ZONE_LEN; race.events.push({ type: 'drs', car: car.id }); }
              if (!close && car.ot.ready) car.ot.ready = false;
            }
          }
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
      if (hasYellows) {
        for (let yi = 0; yi < race.yellows.length; yi++) {
          if (ahead(T, car.i, race.yellows[yi].i) < 200) { flag = 'yellow'; break; }
        }
      }
      if (!car.finished && leadProg - car.prog > T.length - 60) {
        for (let j = 0; j < k; j++) {
          const dp = sorted[j].prog - car.prog;
          if (dp > T.length - 60 && dp < T.length) { flag = 'blue'; break; }
        }
      }
      if (car.wrong > 1.2) flag = 'wrong';
      if (race.leaderDone) flag = 'chequered';
    }
    if (flag !== car.flag) { car.flag = flag; if (flag) race.events.push({ type: 'flag', car: car.id, flag }); }
  }
  if (!race.leaderDone) {
    for (let i = 0; i < cars.length; i++) if (cars[i].finished) { race.leaderDone = true; race.events.push({ type: 'chequered' }); break; }
  }
  if (race.phase === 'race' && race.leaderDone) {
    race.doneT += dt;
    let anyHuman = false, humansLeft = false, allFin = true;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c.finished) allFin = false;
      if (c.human) { anyHuman = true; if (!c.finished) humansLeft = true; }
    }
    if (allFin || race.doneT > 45 || (anyHuman && !humansLeft && race.doneT > 6)) {
      race.phase = 'done';
      race.events.push({ type: 'done' });
    }
  }
}

export function standings(race) {
  return race.cars.slice().sort((a, b) => a.place - b.place);
}
