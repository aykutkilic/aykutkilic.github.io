// The race, pure (no DOM, no three.js): Node tests it (test/sim.test.mjs).
//
// Cartoon handling, not a simulator: lots of grip, a car always wants to go
// where the stick points, grass slows you, sand slows you more, water gives a
// splash and puts you back on the road. On top of that, whatever the rules
// switch on: tyres that wear, pit stops, Overtake mode, DRS, the Boost
// battery, marshal flags.
//
// In a room every player's own car is moved by their own screen (so steering
// never waits for the network); the host moves the computer cars and keeps
// the race – start lights, positions, flags, the finish. `local` marks the
// cars this screen moves.
import { bankLift, surfaceH, surfaceReach, isSpan, RAIL, build, nearest, pointAt, wrap, gridSlot, ahead, pitRange, STEP, HALF } from './track.js?v=aaffd55.12131754';
import { COMPOUNDS, AI_LEVELS } from './rules.js?v=aaffd55.12131754';
import { decodeGround, groundAt, GROUND, footprint, rng } from './circuit.js?v=aaffd55.12131754';

export const DT = 1 / 60;
export const TOP = 80;              // m/s on a fresh tyre, no help (~290 km/h)
export const CAR_R = 2.3;           // m, a car's bumper circle
export const ZONE_LEN = 380;        // m an Overtake / DRS zone lasts
export const LIGHTS = 4.2;          // s from the first red light to the last
const ACCEL = 17, BRAKE = 40, GRAV = 9.8;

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

export function buildColliders(circuit, T) {
  const circles = [], walls = [];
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
  for (const c of circles) add(c[0] - c[2], c[1] - c[2], c[0] + c[2], c[1] + c[2], { c });
  for (const w of walls) add(w[0] - 2, w[1] - 2, w[2] + 2, w[3] + 2, { w });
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

// ---- making a race -------------------------------------------------------------

// players: [{ id, name, color, human: true, local: bool, number }] – the computer
// cars are added by the rules' `ai` count
export function makeRace(circuit, players = [], opts = {}) {
  const T = build(circuit.track, { pitU: circuit.pitU, startU: circuit.startU });
  if (!T) return null;
  const rules = circuit.rules;
  const R = rng(opts.seed ?? circuit.seed ?? 1);
  const race = {
    t: 0, phase: 'grid', lightsT: 0, goAt: LIGHTS + 0.4 + R() * 0.8, doneT: 0,
    T, rules, circuit,
    ground: decodeGround(circuit.ground),
    col: buildColliders(circuit, T),
    zones: zonesOf(circuit, T),
    cars: [], events: [], yellows: [], finishOrder: [], leaderDone: false,
    // the safety car: '' racing, 'vsc' everyone slows, 'sc' the field queues behind it, 'in' it comes in this lap
    sc: { state: '', prog: 0, v: 0, until: 0, cool: 0, n: 0 },
    weatherGrip: { sun: 1, night: 1, rain: 0.8, snow: 0.72 }[rules.weather] || 1,
    host: opts.host !== false,
  };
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
    race.cars.push(car);
  });
  return race;
}

function newCar(race, p, slot) {
  const { T, rules } = race;
  const g = gridSlot(T, slot);
  const q = pointAt(T, g.f, g.lat);
  const compound = rules.weather === 'rain' && rules.compounds.includes('inter') ? 'inter' : (rules.compounds.includes('medium') ? 'medium' : rules.compounds[0]);
  return {
    id: p.id, name: p.name || 'Racer', team: p.team || '', color: p.color, number: p.number, human: !!p.human, local: !!p.local,
    x: q.x, y: q.y, h: q.h, yaw: Math.atan2(q.ty, q.tx), v: 0, vl: 0, steer: 0, thr: 0, brk: 0, roll: 0, pitch: 0,
    i: Math.floor(g.f), lat: g.lat, prog: -(T.s[T.start] - T.s[Math.floor(g.f)] + T.length) % T.length, lap: 0,
    surface: 'road', finished: false, finishT: 0, place: slot + 1, lapStart: 0, lapTimes: [], best: 0,
    tyre: { c: compound, wear: 0, next: rules.compounds.find((c) => c !== compound) || compound },
    energy: 1, boosting: false, ot: { ready: false, active: false, left: 0 }, drs: false,
    pit: { want: false, state: '', t: 0, stops: 0 }, spin: 0, respawn: 0, ghost: 0, stuck: 0, wrong: 0,
    damage: 0, flag: '', slip: 0, offT: 0, aiWobble: 0, aiSide: 0, lastHit: 0,
  };
}

// ---- one step ------------------------------------------------------------------

// inputs: Map id → { steer, thr, brk, boost, ot, pit }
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
  for (const car of race.cars) {
    if (!car.local) continue;
    let inp = inputs.get(car.id) || NO_INPUT;
    if (!car.human || car.finished) inp = aiInput(race, car);
    else if (race.rules.assist || race.rules.autoThrottle) inp = assisted(race, car, inp);
    // on the grid the cars wait: no creeping, no rolling back (the engine can rev)
    if (!racing) { car.v = 0; car.thr = inp.thr || 0; car.steer = 0; continue; }
    moveCar(race, car, inp, dt);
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
export const VSC_V = TOP * 0.45;     // m/s under a VSC (~130 km/h)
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
export function scSample(race) {
  const { T, sc } = race;
  const s = (((T.s[T.start] + sc.prog) % T.length) + T.length) % T.length;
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

export const NO_INPUT = { steer: 0, thr: 0, brk: 0, boost: false, ot: false };

export function startLights(race) {
  if (race.phase !== 'grid') return;
  race.phase = 'lights'; race.lightsT = 0; race.lit = 0;
}

function surfaceOf(race, car, q) {
  const { T } = race;
  const half = T.width / 2;
  const a = Math.abs(q.lat);
  if (car.pit.state) return 'road';
  if (a <= half) return 'road';
  if (a <= half + 2.2) return 'kerb';
  // the pit lane is road
  const pr = pitRange(T);
  if (Math.sign(q.lat) === T.pit.side && a < T.pit.offset + 4 && ahead(T, pr.entry, q.i) <= ahead(T, pr.entry, pr.exit)) return 'road';
  const g = groundAt(race.ground, car.x, car.y);
  if (g === GROUND.water) return 'water';
  if (g === GROUND.sand) return 'sand';
  if (g === GROUND.gravel) return 'sand';
  if (g === GROUND.plaza) return 'plaza';
  return 'grass';
}

function moveCar(race, car, inp, dt) {
  const { T, rules } = race;
  if (car.ghost > 0) car.ghost -= dt;
  // being put back on the road after a splash
  if (car.respawn > 0) {
    car.respawn -= dt;
    car.v *= 0.9;
    if (car.respawn <= 0) placeOnTrack(race, car);
    return;
  }
  // pit lane: the car drives itself (the crew does the rest)
  if (car.pit.state) return pitDrive(race, car, dt);

  const q0 = nearest(T, car.x, car.y, car.i);
  const surf = surfaceOf(race, car, q0);
  car.surface = surf;
  if (surf === 'water') {
    car.respawn = 1.3; car.ghost = 2.8;
    race.events.push({ type: 'splash', car: car.id, x: car.x, y: car.y });
    addYellow(race, car.i);
    incident(race, 'sc');
    return;
  }

  const comp = COMPOUNDS[car.tyre.c] || COMPOUNDS.medium;
  const wet = rules.weather === 'rain' || rules.weather === 'snow';
  let tyreGrip = comp.grip;
  if (wet) tyreGrip = car.tyre.c === 'wet' ? 1.0 : car.tyre.c === 'inter' ? 0.97 : comp.grip * race.weatherGrip;
  else if (car.tyre.c === 'wet' || car.tyre.c === 'inter') tyreGrip = comp.grip * 0.95;
  const worn = car.tyre.wear > 0.65 ? 1 - 0.4 * Math.min(1, (car.tyre.wear - 0.65) / 0.35) : 1;
  const surfGrip = { road: 1, kerb: 0.95, plaza: 0.92, grass: rules.offTrack === 'gentle' ? 0.8 : 0.62, sand: 0.55 }[surf];
  const surfTop = { road: 1, kerb: 0.97, plaza: 0.9, grass: rules.offTrack === 'gentle' ? 0.62 : 0.45, sand: rules.offTrack === 'gentle' ? 0.42 : 0.3 }[surf];
  const grip = tyreGrip * worn * surfGrip * (1 - car.damage * 0.25);

  car.thr = inp.thr || 0; car.brk = inp.brk || 0;
  // help from the rules
  const boostOn = rules.boost && inp.boost && car.energy > 0.02 && inp.thr > 0.2;
  car.boosting = boostOn;
  if (boostOn) car.energy = Math.max(0, car.energy - 0.3 * dt);
  else car.energy = Math.min(1, car.energy + (0.02 + 0.22 * inp.brk) * rules.boostRegen * dt);
  if (car.ot.ready && rules.overtake === 'overtake' && (inp.ot || !car.human) && !car.ot.active) { car.ot.active = true; car.ot.ready = false; race.events.push({ type: 'otOn', car: car.id }); }
  if (car.ot.active) { car.ot.left -= car.v * dt; if (car.ot.left <= 0) car.ot.active = false; }
  if (car.drs && (inp.brk > 0.2 || car.ot.left <= 0)) car.drs = false;
  if (car.drs) car.ot.left -= car.v * dt;

  let top = TOP * comp.top * surfTop * (1 - car.damage * 0.2) * car.skill;
  if (!car.human && rules.catchup) top *= catchup(race, car);
  if (boostOn) top *= 1.08;
  if (car.ot.active) top *= 1.07;
  if (car.drs) top *= 1.06;
  if (car.tow) top *= 1.03;
  top = Math.min(top, scCap(race, car));

  // speed
  const thr = clamp(inp.thr, 0, 1), brk = clamp(inp.brk, 0, 1), vAbs0 = Math.abs(car.v);
  let a = thr * ACCEL * (1 - car.v / top) * (car.v < 12 ? 1.4 : 1) + (boostOn ? 7 : 0) + (car.ot.active ? 4 : 0);
  if (car.v > top) a = -(car.v - top) * (surf === 'road' || surf === 'kerb' ? 0.6 : 2.2);
  a -= brk * BRAKE * Math.min(1, grip + 0.2);
  a -= 0.6 + car.v * 0.012;
  // the tyres can't push harder than their grip on this ground allows (the wings add to it at speed)
  const traction = grip * (GRAV * Math.cos(car.pitch || 0) + downforce(vAbs0)) * 1.1;
  if (a > traction) a = traction;
  a -= GRAV * Math.sin(car.pitch || 0); // (climbing slows, going down speeds up)
  if (car.air) a = -(0.6 + car.v * 0.012) - GRAV * Math.sin(car.pitch || 0) * 0.3;
  if (car.spin > 0) a = -car.v * 1.6;
  car.v = clamp(car.v + a * dt, -8, 120);
  // (under the safety car the cars brake down to their pace, rather than coast into the one ahead)
  if (race.sc.state && car.v > top + 1) car.v = Math.max(top, car.v - (race.sc.state === 'vsc' ? 9 : 22) * dt);
  if (thr < 0.05 && brk > 0.5 && car.v < 0.5) car.v = Math.max(car.v - 6 * dt, -6); // reverse when held stopped

  // steering: a yaw rate the tyres can hold
  car.steer += (clamp(inp.steer, -1, 1) - car.steer) * Math.min(1, dt * 9);
  const vAbs = Math.abs(car.v);
  const aLat = 30 * grip; // m/s² of cornering (cartoon)
  const maxYaw = Math.min(2.4, aLat / Math.max(vAbs, 6)) * (vAbs < 3 ? vAbs / 3 : 1);
  let yawRate = car.steer * maxYaw * Math.sign(car.v || 1);
  // sliding when asking a lot on a slippery surface
  const want = Math.abs(car.steer) * vAbs * maxYaw / GRAV;
  car.slip += ((want > 2.4 * grip ? 1 : 0) * Math.sign(car.steer) - car.slip) * dt * 3;
  if (car.spin > 0) {
    car.spin -= dt;
    yawRate = 9 * (car.spinDir || 1);
  }
  if (car.air) yawRate *= 0.15; // (in the air the wheels can't turn the car)
  car.yaw += yawRate * dt;
  car.vl += (-car.slip * vAbs * 0.12 - car.vl) * dt * 4;
  // across a steep slope (an earth bank) gravity pulls the car down it
  if (!car.air && Math.abs(car.roll || 0) > 0.08) car.vl += GRAV * Math.sin(car.roll) * 0.5 * dt;

  // move
  const px = car.x, py = car.y;
  const cx = Math.cos(car.yaw), cy = Math.sin(car.yaw);
  car.x += (cx * car.v - cy * car.vl) * dt;
  car.y += (cy * car.v + cx * car.vl) * dt;
  if (Math.abs(car.x) > HALF - 3 || Math.abs(car.y) > HALF - 3) {
    car.x = clamp(car.x, -HALF + 3, HALF - 3); car.y = clamp(car.y, -HALF + 3, HALF - 3);
    car.v *= -0.3;
  }

  // where on the road now (a car that cut across the grass onto another piece of road is on that one)
  let q = nearest(T, car.x, car.y, car.i);
  if (Math.abs(q.lat) > T.width / 2 + 3) {
    const g = nearest(T, car.x, car.y);
    if (Math.abs(g.lat) < T.width / 2 + 2 && Math.abs(T.h[g.i] - car.h) < 2) q = g;
  }
  // up on a bridge's span (by the car's own height: a car on the grass below is not): its rails
  const onBridge = isSpan(T, q.i) && car.h > T.h[q.i] - 1.5;
  if (onBridge && Math.abs(q.lat) > T.width / 2 + RAIL) {
    const s = Math.sign(q.lat), over = Math.abs(q.lat) - (T.width / 2 + RAIL);
    car.x -= T.nx[q.i] * s * over; car.y -= T.ny[q.i] * s * over;
    car.v *= 0.97;
    car.yaw += angDiff(Math.atan2(T.ty[q.i], T.tx[q.i]) + (Math.cos(car.yaw - Math.atan2(T.ty[q.i], T.tx[q.i])) < 0 ? Math.PI : 0), car.yaw) * 0.1;
  }
  let d = q.dist - (car.lastDist ?? q.dist);
  if (d > T.length / 2) d -= T.length; else if (d < -T.length / 2) d += T.length;
  car.prog += d;
  car.lastDist = q.dist;
  car.i = q.i; car.lat = q.lat;
  const onRoad = Math.abs(q.lat) < T.width / 2 + 3;
  // the ground under the car: a step too tall to drive up is a wall (the ground rising that much in one
  // step – a bridge's side, a deck's edge; a car that's somehow below the ground is lifted onto it instead)
  const ground = groundUnder(race, car.x, car.y, q.i, car.h);
  if (!car.air && ground > car.h + 0.7 && ground - groundUnder(race, px, py, q.i, car.h) > 0.7) {
    car.x = px; car.y = py;
    if (Math.abs(car.v) > 4 && race.t - car.lastHit > 0.5) { car.lastHit = race.t; race.events.push({ type: 'bonk', car: car.id, power: Math.abs(car.v) }); }
    car.v *= -0.25; car.vl = 0;
  } else verticalMotion(race, car, ground, dt);
  attitude(race, car);

  // tyres wear
  if (rules.tyreWear > 0 && race.phase === 'race') car.tyre.wear = Math.min(1, car.tyre.wear + dt * rules.tyreWear * comp.wear * (0.0032 + 0.0042 * Math.abs(car.steer) * vAbs / TOP));

  // spinning off on grass when going too fast and steering hard
  if (rules.offTrack === 'normal' && (surf === 'grass' || surf === 'sand') && vAbs > 45 && Math.abs(car.steer) > 0.7 && car.spin <= 0) spinOut(race, car);

  // stuck (behind a building, facing a wall): back on the road
  if (race.phase === 'race' && vAbs < 2 && inp.thr > 0.5) { car.stuck += dt; if (car.stuck > 2.5) { car.stuck = 0; car.respawn = 0.6; car.ghost = 2.5; incident(race, 'vsc'); } } else car.stuck = 0;
  // going the wrong way
  const fwd = cx * T.tx[q.i] + cy * T.ty[q.i];
  if (fwd < -0.4 && car.v > 5) car.wrong += dt; else car.wrong = Math.max(0, car.wrong - dt * 2);

  collideWorld(race, car);
}

// ---- up and down: the ground, gravity, downforce, flying and landing ---------------------------------

// the height of what is under a point: the road and its earth banks, a bridge
// (or, for a car beneath it, the ground under it), else the plain ground
// The height of the ground at (x, y): the highest of every piece of road – its deck, shoulder and earth
// bank – that reaches there, as the world draws them (where two banks overlap, the higher one is the one
// you see and the one the wheels stand on); a bridge's deck only for a car up on it. 0 off them all.
export function groundUnder(race, x, y, hint, carH) {
  const { T } = race, G = groundGrid(T);
  const list = G.cells.get(cellKey(Math.floor(x / G.C), Math.floor(y / G.C)));
  if (!list) return 0;
  let best = 0;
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
// which samples' ground reaches each 8 m cell (made once per track)
function groundGrid(T) {
  if (T._ground) return T._ground;
  const C = 8, cells = new Map(), reach = new Float32Array(T.n), ds = new Float32Array(T.n);
  for (let i = 0; i < T.n; i++) {
    const j = wrap(T, i + 1);
    reach[i] = surfaceReach(T, i);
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

// downforce: the wings press the car down harder the faster it goes (~2.2 g more at top speed)
const downforce = (v) => GRAV * 2.2 * (v / TOP) ** 2;

function verticalMotion(race, car, ground, dt) {
  const down = GRAV + downforce(Math.abs(car.v));
  const vh = car.vh || 0;
  // where gravity and the wings alone would take the car this step
  const free = car.h + (vh - down * dt) * dt;
  if (ground >= free) {
    // the ground holds it up (and pushes it up a slope)
    const impact = car.air ? -vh : 0;
    // (a step up – a kerb, the seam between two pieces of ground – lifts the car but doesn't throw it:
    // the most a slope can push it up is about a third of its speed)
    car.vh = clamp((ground - car.h) / dt, -40, Math.abs(car.v) * 0.35 + 0.5); car.h = ground;
    if (car.air) {
      car.air = false;
      // landing: the harder, the more speed it costs
      if (impact > 3) { car.v *= 1 - Math.min(0.25, impact * 0.015); race.events.push({ type: 'land', car: car.id, power: impact }); }
    }
  } else {
    // the ground falls away faster than the car: it follows its own path down, and is
    // in the air (no grip) once clear of the ground by more than the tyres and springs take up
    car.h = free; car.vh = vh - down * dt;
    car.air = free - ground > 0.05;
  }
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

function spinOut(race, car) {
  car.spin = 0.9; car.spinDir = Math.random() < 0.5 ? -1 : 1;
  addYellow(race, car.i);
  race.events.push({ type: 'spin', car: car.id });
}

function collideWorld(race, car) {
  if (car.ghost > 0) return;
  for (const it of race.col.near(car.x, car.y)) {
    let nx, ny, pen;
    if (it.c) {
      const [x, y, r] = it.c;
      const dx = car.x - x, dy = car.y - y, d = Math.hypot(dx, dy);
      if (d >= r + CAR_R || d < 1e-6) continue;
      nx = dx / d; ny = dy / d; pen = r + CAR_R - d;
    } else {
      const [x0, y0, x1, y1] = it.w;
      const ex = x1 - x0, ey = y1 - y0, l2 = ex * ex + ey * ey || 1;
      const t = clamp(((car.x - x0) * ex + (car.y - y0) * ey) / l2, 0, 1);
      const px = x0 + ex * t, py = y0 + ey * t;
      const dx = car.x - px, dy = car.y - py, d = Math.hypot(dx, dy);
      if (d >= CAR_R + 0.6 || d < 1e-6) continue;
      nx = dx / d; ny = dy / d; pen = CAR_R + 0.6 - d;
    }
    car.x += nx * pen; car.y += ny * pen;
    const cx = Math.cos(car.yaw), cy = Math.sin(car.yaw);
    const into = -(cx * nx + cy * ny); // 1 = head on
    const hit = Math.abs(car.v) * Math.max(0, into);
    car.v *= into > 0.5 ? 0.3 : 0.75;
    // turn along the wall
    car.yaw += angDiff(Math.atan2(cy + ny * Math.max(0, into) * 1.2, cx + nx * Math.max(0, into) * 1.2), car.yaw) * 0.5;
    if (hit > 8 && race.t - car.lastHit > 0.5) {
      car.lastHit = race.t;
      race.events.push({ type: 'bonk', car: car.id, power: hit });
      if (race.rules.damage) car.damage = Math.min(1, car.damage + hit / 120);
      if (hit > 28) spinOut(race, car);
      if (hit > 40) incident(race, 'vsc');
    }
  }
}

function bumpCars(race) {
  if (race.rules.collisions === 'ghost') return;
  const cars = race.cars;
  for (let a = 0; a < cars.length; a++) for (let b = a + 1; b < cars.length; b++) {
    const A = cars[a], B = cars[b];
    if (!A.local && !B.local) continue;
    if (A.ghost > 0 || B.ghost > 0 || A.respawn > 0 || B.respawn > 0 || A.pit.state || B.pit.state) continue;
    if (Math.abs(A.h - B.h) > 3) continue; // one on a bridge, one under it
    const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
    if (d >= CAR_R * 2 || d < 1e-6) continue;
    const nx = dx / d, ny = dy / d, pen = CAR_R * 2 - d;
    const ka = A.local ? (B.local ? 0.5 : 1) : 0, kb = B.local ? (A.local ? 0.5 : 1) : 0;
    A.x -= nx * pen * ka; A.y -= ny * pen * ka;
    B.x += nx * pen * kb; B.y += ny * pen * kb;
    // the speeds along the line between them even out (equal masses, no bounce),
    // and nobody comes out faster than the faster of the two went in
    const ca = Math.cos(A.yaw) * nx + Math.sin(A.yaw) * ny, cb = Math.cos(B.yaw) * nx + Math.sin(B.yaw) * ny;
    const rel = A.v * ca - B.v * cb;
    if (rel > 0) {
      const j = rel * 0.5, top = Math.max(A.v, B.v);
      if (A.local) A.v = clamp(A.v - j * ca, -8, top);
      if (B.local) B.v = clamp(B.v + j * cb, -8, top);
      if (rel > 6 && race.t - (A.lastBump || 0) > 0.4) { A.lastBump = race.t; race.events.push({ type: 'bump', car: A.id, other: B.id, power: rel }); }
      if (race.rules.damage && rel > 10) { if (A.local) A.damage = Math.min(1, A.damage + rel / 150); if (B.local) B.damage = Math.min(1, B.damage + rel / 200); }
    }
  }
}

function placeOnTrack(race, car) {
  const { T } = race;
  const q = nearest(T, car.x, car.y, car.i, 60);
  const f = wrap(T, q.i + 3);
  const p = pointAt(T, f, 0);
  car.x = p.x; car.y = p.y; car.h = p.h; car.yaw = Math.atan2(p.ty, p.tx); car.air = false; car.vh = 0;
  car.v = 14; car.vl = 0; car.slip = 0; car.spin = 0; car.steer = 0;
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
  // how far into the pit lane, and the lateral position along it
  const into = ahead(T, pr.entry, car.i), len = ahead(T, pr.entry, pr.exit), box = ahead(T, pr.entry, pr.centre);
  let speed = T.pit.speed, lat;
  const ramp = 40;
  if (into < ramp) lat = side * (T.width * 0.2 + (off - T.width * 0.2) * (into / ramp));
  else if (into > len - ramp) lat = side * (off - (off - T.width * 0.2) * ((into - (len - ramp)) / ramp));
  else lat = side * off;
  if (st.state === 'in') {
    if (into >= box - 1) { st.state = 'stop'; st.t = 0; race.events.push({ type: 'pitStop', car: car.id }); }
    else speed = Math.min(speed, 4 + (box - into) * 0.9);
  }
  if (st.state === 'stop') {
    speed = 0;
    const work = race.rules.preset === 'fun' ? 1.6 : 2.4;
    if (st.t > work) {
      car.tyre.c = car.tyre.next || car.tyre.c; car.tyre.wear = 0; car.damage = 0; st.stops++;
      const cs = race.rules.compounds;
      car.tyre.next = cs.find((c) => c !== car.tyre.c) || car.tyre.c;
      st.state = 'out'; st.t = 0;
      race.events.push({ type: 'pitGo', car: car.id });
    }
  }
  if (st.state === 'out' && into >= len - 2) { st.state = ''; st.want = false; }
  car.v += (speed - car.v) * Math.min(1, dt * 3);
  const f = car.i + (car.v * dt) / STEP + (car.fracI || 0);
  car.fracI = f - Math.floor(f);
  const ni = wrap(T, Math.floor(f));
  const p = pointAt(T, ni + car.fracI, lat);
  const yaw = Math.atan2(p.y - car.y, p.x - car.x);
  if (car.v > 0.5) car.yaw += angDiff(yaw, car.yaw) * Math.min(1, dt * 8);
  let d = T.s[ni] + car.fracI * STEP - (car.lastDist ?? T.s[ni]);
  if (d > T.length / 2) d -= T.length; else if (d < -T.length / 2) d += T.length;
  car.prog += d; car.lastDist = T.s[ni] + car.fracI * STEP;
  car.x = p.x; car.y = p.y; car.h = p.h; car.i = ni; car.lat = lat; car.steer *= 0.9;
  car.surface = 'road';
}

// ---- the computer drivers -----------------------------------------------------------

function cornerSpeed(race, car, grip) {
  const { T } = race;
  const v = Math.max(car.v, 10);
  const look = Math.min(260, (v * v) / (2 * BRAKE * 0.7) + 30);
  let target = 200;
  for (let d = 0; d < look; d += STEP * 2) {
    const i = wrap(T, car.i + Math.round(d / STEP));
    const k = Math.abs(T.k[i]) + 1e-4;
    const vc = Math.sqrt((26 * grip) / k);
    target = Math.min(target, Math.sqrt(vc * vc + 2 * BRAKE * 0.6 * d));
  }
  return target;
}

function racingLine(race, car) {
  const { T } = race;
  let k = 0;
  for (let d = 20; d < 90; d += STEP * 2) k += T.k[wrap(T, car.i + Math.round(d / STEP))];
  k /= 9;
  return clamp(k * 700, -1, 1) * (T.width / 2 - 2.5);
}

function aiInput(race, car) {
  const { T } = race;
  const grip = (COMPOUNDS[car.tyre.c]?.grip || 1) * race.weatherGrip * (car.tyre.wear > 0.65 ? 0.85 : 1);
  let latT = racingLine(race, car);
  // go round a slower car ahead
  for (const o of race.cars) {
    if (o === car || o.pit.state) continue;
    const gap = ahead(T, car.i, o.i);
    if (!race.sc.state && gap > 2 && gap < 22 && Math.abs(o.lat - car.lat) < 3.2 && o.v < car.v + 3) {
      if (!car.aiSide) car.aiSide = o.lat > 0 ? -1 : 1;
      latT = clamp(o.lat + car.aiSide * 4.5, -T.width / 2 + 2, T.width / 2 - 2);
    }
  }
  if (race.t % 3 < 0.02) car.aiSide = 0;
  // a little wobble for the easy ones
  car.aiWobble += (Math.random() - 0.5) * 0.4;
  car.aiWobble *= 0.98;
  latT += car.aiWobble * (1 - car.skill) * 10;
  const look = 8 + car.v * 0.45;
  const p = pointAt(T, car.i + look / STEP, latT);
  const want = Math.atan2(p.y - car.y, p.x - car.x);
  const steer = clamp(angDiff(want, car.yaw) * 2.6, -1, 1);
  const vt = cornerSpeed(race, car, grip) * (0.86 + car.skill * 0.14);
  const thr = car.v < vt ? 1 : car.v < vt + 3 ? 0.3 : 0;
  const brk = car.v > vt + 3 ? clamp((car.v - vt) / 8, 0, 1) : 0;
  // pit when the tyres are gone, or when a stop is still owed past half way
  const r = race.rules;
  if (!car.pit.want && !car.finished && race.phase === 'race') {
    if ((r.tyreWear > 0 && car.tyre.wear > 0.72) || (r.pitRequired && car.pit.stops === 0 && car.lap >= Math.ceil(r.laps / 2) && car.lap < r.laps)) car.pit.want = true;
  }
  const straight = Math.abs(T.k[wrap(T, car.i + 20)]) < 1 / 250;
  return { steer, thr, brk, boost: straight && car.energy > 0.35 && race.phase === 'race', ot: true };
}

// a child's car gets help: the throttle, and braking for the corner ahead
function assisted(race, car, inp) {
  const out = { ...inp };
  const r = race.rules;
  if (r.autoThrottle) {
    out.thr = inp.brk > 0.1 ? 0 : 1;
  }
  if (r.assist) {
    const vt = cornerSpeed(race, car, (COMPOUNDS[car.tyre.c]?.grip || 1) * race.weatherGrip) * 0.93;
    if (car.v > vt) { out.thr = Math.min(out.thr, 0.2); out.brk = Math.max(out.brk, clamp((car.v - vt) / 10, 0, 0.8)); }
    // steer along the road when nobody is steering; a nudge back when they are
    const { T } = race;
    const p = pointAt(T, car.i + (8 + car.v * 0.45) / STEP, racingLine(race, car) * 0.6);
    const want = Math.atan2(p.y - car.y, p.x - car.x);
    const help = clamp(angDiff(want, car.yaw) * 2.4, -1, 1);
    if (Math.abs(inp.steer) < 0.15) out.steer = help;
    else out.steer = clamp(inp.steer + help * 0.35, -1, 1);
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
        race.events.push({ type: 'pitIn', car: car.id });
      }
      // Overtake / DRS: within a second of the car ahead at an activation point
      for (const z of race.zones) {
        const was = car.prevI ?? car.i;
        if (ahead(T, was, z) < ahead(T, was, car.i) && ahead(T, was, car.i) < 40) {
          const front = k > 0 ? sorted[k - 1] : null;
          const gapM = front ? front.prog - car.prog : Infinity;
          const close = front && !front.finished && gapM < Math.max(car.v, 20) * 1.0;
          if (rules.overtake === 'overtake' && close) { car.ot.ready = true; car.ot.left = ZONE_LEN; race.events.push({ type: 'otReady', car: car.id }); }
          if (rules.overtake === 'drs' && close && race.t - race.raceT0 > 20) { car.drs = true; car.ot.left = ZONE_LEN; race.events.push({ type: 'drs', car: car.id }); }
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
