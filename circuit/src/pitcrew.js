// The pit crews. Each car has its box in front of its garage (track.js: pitBays, sim.js: boxCars), and at
// it a crew in helmets and its colours: at every wheel one with the gun, one who takes the old wheel off
// and one who puts the new one on; one with the jack at the nose and one at the tail; one each side to
// steady the car. Where fuel goes in, the one on the garage's side holds the hose instead, with another
// behind to carry it. They wait in the garage, come out when their car is called in, and work to the clock
// of its stop (sim.js: car.pit.t, .quick for the wheels, .work for the whole of it, .fuelling):
//
//   on the jacks · guns on, nuts off · old wheels away · new wheels on (the next compound's colour) ·
//   guns on again · a hand up at each wheel · off the jacks · the light goes green · back to the garage
//
// A figure is jointed (hips, knees, shoulders, elbows; hands and feet are put where they belong and the
// knees and elbows follow) and drawn as instances of five shapes, so all the crews are a handful of draw
// calls. Only the crews at work are moved.
import { THREE } from './gfx.js?v=dbdd284.12150042';
import { wheelParts } from './car.js?v=dbdd284.12150042';
import { pitBays, pointAt, PITS } from './track.js?v=dbdd284.12150042';
import { COMPOUNDS } from './rules.js?v=dbdd284.12150042';

const HIP = 0.92, SPINE = 0.52, SHO_Y = 0.44, SHO = 0.2, HIPW = 0.1, UA = 0.29, FA = 0.27, TH = 0.43, SH = 0.43, ANKLE = 0.08;
const FIGS = 17, LINES = 22;            // figures at a box; pieces of hose there (four air lines of three, the fuel hose of ten)
const LIMBS = FIGS * 8 + LINES;
// (the lane is drawn a little above the height the cars are kept at: the crews stand on the lane, and what
// they do to the car is measured from there)
const GROUND = 0.1, HUB = 0.36 - GROUND;
// the car's wheels, as car.js sets them (front left, front right, rear left, rear right: +z is the car's left)
const WHEELS = [{ x: 1.8, z: 0.8, hw: 0.15, front: true }, { x: 1.8, z: -0.8, hw: 0.15, front: true }, { x: -1.75, z: 0.78, hw: 0.2 }, { x: -1.75, z: -0.78, hw: 0.2 }];
const JACK = { arm: 0.43, handle: 1.1, up: 0.44, rest: 0.3 };     // the lever: its short arm, its long one, the long one's angle with the car up, and how much further up it stands with the car down
const DARK = new THREE.Color('#17181c'), HOSE = new THREE.Color('#0d0e10'), FUEL = new THREE.Color('#b8bcc4');

const ss = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---- shapes ---------------------------------------------------------------------------------------

// (every shape carries a colour at each point and how much of the crew's own colour that point takes)
function tinted(g, color, tint) {
  const q = g.index ? g.toNonIndexed() : g, n = q.attributes.position.count, c = new THREE.Color(color);
  const col = new Float32Array(n * 3), tn = new Float32Array(n).fill(tint);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  q.setAttribute('color', new THREE.BufferAttribute(col, 3));
  q.setAttribute('aTint', new THREE.BufferAttribute(tn, 1));
  q.deleteAttribute('uv');
  return q;
}
function join(list) {
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['aTint', 1]]) {
    const arr = new Float32Array(list.reduce((s, g) => s + g.attributes[name].count * size, 0));
    let o = 0;
    for (const g of list) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  return out;
}
// rings of a body one above the other: [height, half its width, half its depth, colour, tint]
function loft(rings, seg = 10) {
  const pos = [], col = [], tint = [], ind = [];
  rings.forEach(([y, w, d, color, tn], r) => {
    const c = new THREE.Color(color);
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2, cx = Math.cos(a), sz = Math.sin(a);
      pos.push(Math.sign(cx) * Math.pow(Math.abs(cx), 0.75) * d, y, Math.sign(sz) * Math.pow(Math.abs(sz), 0.75) * w);
      col.push(c.r, c.g, c.b); tint.push(tn);
    }
    if (r) for (let j = 0; j < seg; j++) { const a = (r - 1) * (seg + 1) + j, b = a + seg + 1; ind.push(a, b, a + 1, a + 1, b, b + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 1));
  g.setIndex(ind);
  g.computeVertexNormals();
  return g.toNonIndexed();
}
let SHAPES = null;
function shapes() {
  if (SHAPES) return SHAPES;
  const W = '#ffffff';
  // a limb: from 0 to 1 up y, 1 thick at its root and a little less at its end, rounded at both
  const limb = join([
    tinted(new THREE.CylinderGeometry(0.82, 1, 1, 6, 1, true).translate(0, 0.5, 0), W, 1),
    tinted(new THREE.SphereGeometry(1, 6, 4).scale(1, 0.16, 1), W, 1),
    tinted(new THREE.SphereGeometry(0.82, 6, 4).scale(1, 0.16, 1).translate(0, 1, 0), W, 1),
  ]);
  // the body, from the hips (0) up the spine to the neck: overalls, a white band round the chest, a dark belt
  const torso = loft([
    [-0.1, 0.13, 0.095, W, 1], [0.0, 0.168, 0.115, W, 1], [0.1, 0.16, 0.11, W, 1], [0.1, 0.16, 0.11, '#1a1b1f', 0], [0.135, 0.155, 0.108, '#1a1b1f', 0], [0.135, 0.155, 0.108, W, 1],
    [0.24, 0.158, 0.105, W, 1], [0.3, 0.178, 0.115, W, 1], [0.3, 0.178, 0.115, '#f2f2ee', 0], [0.37, 0.196, 0.122, '#f2f2ee', 0], [0.37, 0.196, 0.122, W, 1],
    [0.44, 0.21, 0.118, W, 1], [0.49, 0.17, 0.1, W, 1], [0.52, 0.07, 0.065, W, 1], [0.56, 0.055, 0.055, '#141518', 0],
  ]);
  // the head: a helmet in the crew's colour, its visor dark, the chin bar
  const helmet = tinted(new THREE.SphereGeometry(0.138, 12, 8).scale(1.1, 1.02, 0.96), W, 1);
  {
    const p = helmet.attributes.position, c = helmet.attributes.color, tn = helmet.attributes.aTint;
    for (let i = 0; i < p.count; i += 3) {
      // (a face of the ball at a time, so the visor's edge is clean)
      const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      if (x > 0.052 && y > -0.035 && y < 0.07) for (let k = 0; k < 3; k++) { c.setXYZ(i + k, 0.012, 0.016, 0.022); tn.setX(i + k, 0); }
    }
  }
  const head = join([helmet, tinted(new THREE.BoxGeometry(0.1, 0.07, 0.2).translate(0.1, -0.075, 0), W, 1)]);
  const block = tinted(new THREE.BoxGeometry(1, 1, 1), W, 1);
  // the cloth's own light after dark (the garages' lamps), as the spectators have it
  const night = { value: 0 };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02 });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = night;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTint;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n#ifdef USE_INSTANCING_COLOR\n vColor.xyz = mix(color.xyz, color.xyz * instanceColor.xyz, aTint);\n#endif');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.3;');
  };
  // the tools
  const metal = new THREE.MeshStandardMaterial({ color: '#8d939c', roughness: 0.35, metalness: 0.8 });
  const black = new THREE.MeshStandardMaterial({ color: '#16171a', roughness: 0.6, metalness: 0.2 });
  const part = (g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; };
  const plain = (list) => { const out = new THREE.BufferGeometry(); for (const [name, size] of [['position', 3], ['normal', 3]]) { const arr = new Float32Array(list.reduce((s, g) => s + g.attributes[name].array.length, 0)); let o = 0; for (const g of list) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; } out.setAttribute(name, new THREE.BufferAttribute(arr, size)); } return out; };
  // the wheel gun: its socket at 0, the body out along +z, the grip under it
  const gun = plain([
    part(new THREE.CylinderGeometry(0.035, 0.035, 0.1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.05)),
    part(new THREE.CylinderGeometry(0.062, 0.055, 0.24, 10).rotateX(Math.PI / 2).translate(0, 0, 0.22)),
    part(new THREE.BoxGeometry(0.05, 0.16, 0.06).translate(0, -0.11, 0.27)),
    part(new THREE.TorusGeometry(0.07, 0.012, 5, 10, Math.PI).rotateY(Math.PI / 2).translate(0, 0.06, 0.2)),
  ]);
  // the jack: its axle at 0 on two small wheels, the cradle on the short arm towards -x, the long handle
  // up and away towards +x with a bar across its end (drawn with the car up; turned about z to let it down)
  const a0 = JACK.up, hx = Math.cos(a0) * JACK.handle, hy = Math.sin(a0) * JACK.handle;
  const beam = (x0, y0, x1, y1, t) => { const L = Math.hypot(x1 - x0, y1 - y0); return part(new THREE.BoxGeometry(L, t, t).rotateZ(Math.atan2(y1 - y0, x1 - x0)).translate((x0 + x1) / 2, (y0 + y1) / 2, 0)); };
  const jack = plain([
    beam(0, 0, -JACK.arm, 0.1, 0.05), part(new THREE.BoxGeometry(0.16, 0.035, 0.34).translate(-JACK.arm, 0.125, 0)),
    beam(0, 0, hx, hy, 0.045), beam(0, 0, 0.3, 0, 0.04), beam(0.3, 0, hx * 0.5, hy * 0.5, 0.03),
    part(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6).rotateX(Math.PI / 2)),
  ]);
  const jackDark = plain([
    part(new THREE.CylinderGeometry(0.085, 0.085, 0.06, 10).rotateX(Math.PI / 2).translate(0, 0, 0.19)), part(new THREE.CylinderGeometry(0.085, 0.085, 0.06, 10).rotateX(Math.PI / 2).translate(0, 0, -0.19)),
    part(new THREE.CylinderGeometry(0.024, 0.024, 0.52, 8).rotateX(Math.PI / 2).translate(hx, hy, 0)),
  ]);
  // the fuel hose's end: its mouth at 0, the body out along +z with a handle each side
  const nozzle = plain([
    part(new THREE.CylinderGeometry(0.06, 0.075, 0.12, 12).rotateX(Math.PI / 2).translate(0, 0, 0.06)),
    part(new THREE.CylinderGeometry(0.085, 0.085, 0.3, 12).rotateX(Math.PI / 2).translate(0, 0, 0.27)),
    part(new THREE.CylinderGeometry(0.05, 0.085, 0.12, 12).rotateX(Math.PI / 2).translate(0, 0, 0.48)),
    part(new THREE.CylinderGeometry(0.016, 0.016, 0.5, 6).rotateZ(Math.PI / 2).translate(0, 0, 0.3)),
  ]);
  SHAPES = { limb, torso, head, block, mat, night, metal, black, gun, jack, jackDark, nozzle };
  return SHAPES;
}

// ---- a figure ------------------------------------------------------------------------------------

// What a figure is asked to do, in its box's own measure (x the way the car points, y up, z to the car's
// left; the car's middle on the ground is 0): where its hips are, which way it faces (0: the way the car
// points, a quarter turn: to the car's left), how far it bends forward, and where its hands and feet are.
// A hand or foot left out hangs, or stands, where it would.
function newPose() { return { p: V(), yaw: 0, lean: 0, hl: V(), hr: V(), fl: V(), fr: V(), hasL: false, hasR: false, feet: false }; }

const _f = V(), _s = V(), _u = V(), _fl = V(), _d = V(), _p = V(), _m = V(), _a = V(), _b = V(), _c = V(), _e = V(), _t = V(), _pole = V();
const _q = new THREE.Quaternion(), _M = new THREE.Matrix4(), _M2 = new THREE.Matrix4(), _one = V(1, 1, 1), _sc = V(), UP = V(0, 1, 0), _x = V(), _y = V(), _z = V(), _o = V();

// the joint between a root and where its end is to be (the end is pulled in if it is out of reach)
function solve(root, end, a, b, pole, out) {
  _d.subVectors(end, root);
  let L = _d.length() || 1e-4;
  const max = a + b - 0.004, min = Math.abs(a - b) + 0.02;
  if (L > max || L < min) { const to = L > max ? max : min; _d.multiplyScalar(to / L); end.copy(root).add(_d); L = to; }
  _d.divideScalar(L);
  const x = (a * a - b * b + L * L) / (2 * L), h = Math.sqrt(Math.max(0, a * a - x * x));
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_p.lengthSq() < 1e-6) _p.set(0, 1, 0).addScaledVector(_d, -_d.y);
  _p.normalize();
  return out.copy(root).addScaledVector(_d, x).addScaledVector(_p, h);
}

// ---- a crew ----------------------------------------------------------------------------------------

export class PitCrew {
  // layer: where to hang everything (the world's layer of cars, emptied with them)
  constructor(layer, race, { shadows = true } = {}) {
    const S = shapes(), T = race.T, bays = pitBays(T);
    this.race = race; this.kits = []; this.S = S; this.far = []; this.seen = true;
    this.group = new THREE.Group();
    layer.add(this.group);
    if (!bays.length) return;
    const side = T.pit.side, off = T.pit.offset;
    // a box for every garage with a car
    const byBay = new Map();
    for (const car of [...race.cars].sort((p, q) => (p.number || 0) - (q.number || 0))) { const b = car.pit.box % bays.length; if (!byBay.has(b)) byBay.set(b, []); byBay.get(b).push(car); }
    const n = byBay.size;
    const inst = (geo, count) => { const m = new THREE.InstancedMesh(geo, S.mat, count); m.castShadow = shadows; m.receiveShadow = true; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(m); return m; };
    this.limb = inst(S.limb, n * LIMBS); this.torso = inst(S.torso, n * FIGS); this.head = inst(S.head, n * FIGS); this.block = inst(S.block, n * FIGS * 4);
    const fuel = !!race.rules.fuel;
    let k = 0;
    for (const [b, cars] of [...byBay].sort((p, q) => p[0] - q[0])) {
      const q = pointAt(T, bays[b].f, side * (off + PITS.box));
      const kit = {
        k: k++, bay: b, cars, car: cars[0], g: side, x: q.x, y: q.y, h: q.h, yaw: Math.atan2(q.ty, q.tx),
        out: 0, at: -1, state: '', U: 0, t: 0, post: 9, still: true, frame: new THREE.Matrix4(), figs: [], blend: 0, sx: q.x, sy: q.y, sh: q.h, syaw: 0, served: null,
        pulled: false, spent: false, idle: 0, hose: V(), rigAt: V(), close: 0, work: 2.4, fuelling: false,
      };
      kit.syaw = kit.yaw;
      for (let f = 0; f < FIGS; f++) kit.figs.push({ x: 0, z: 0, yaw: 0, phase: f * 1.7, has: false });
      // what stays where it is: the light over the box on its arm, and the fuel rig beside the garage door
      const still = new THREE.Group();
      still.position.set(q.x, q.h + GROUND, q.y); still.rotation.y = -kit.yaw;
      const zf = side * (PITS.front - PITS.box);
      const bar = (w, hh, d, x, y, z, m = S.black) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), m); o.position.set(x, y, z); o.castShadow = shadows; o.userData.own = true; still.add(o); return o; };
      bar(0.1, 0.1, Math.abs(zf) + 1.9, 0.5, 3.3, (zf - side * 1.9) / 2);
      bar(2.7, 0.08, 0.08, 1.85, 3.3, 0); bar(0.05, 0.75, 0.05, 3.2, 2.93, 0); bar(0.1, 0.3, 0.62, 3.2, 2.42, 0);
      kit.red = new THREE.Mesh(new THREE.CircleGeometry(0.1, 16).rotateY(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff2a20', toneMapped: false })); kit.red.position.set(3.14, 2.42, 0.15);
      kit.green = new THREE.Mesh(new THREE.CircleGeometry(0.1, 16).rotateY(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#2bff5a', toneMapped: false })); kit.green.position.set(3.14, 2.42, -0.15);
      for (const o of [kit.red, kit.green]) { o.userData.own = true; o.userData.ownMat = true; still.add(o); }
      if (fuel) {
        kit.rigAt.set(-4.3, 1.85, zf - side * 0.55);
        bar(0.75, 1.9, 0.7, -4.3, 0.95, zf - side * 0.55, new THREE.MeshStandardMaterial({ color: '#c9ccd2', roughness: 0.4, metalness: 0.5 })).userData.ownMat = true;
        bar(0.5, 0.3, 0.04, -4.3, 1.45, zf - side * 0.91, new THREE.MeshBasicMaterial({ color: '#1d5f8a' })).userData.ownMat = true;
      }
      this.group.add(still);
      // what moves: the guns, the jacks, the hose's end, and eight wheels (four that come off, four that go on)
      const live = kit.live = new THREE.Group();
      live.matrixAutoUpdate = false;
      const mesh = (geo, m) => { const o = new THREE.Mesh(geo, m); o.castShadow = shadows; live.add(o); return o; };
      kit.guns = WHEELS.map(() => mesh(S.gun, S.metal));
      const accent = new THREE.MeshStandardMaterial({ color: cars[0].color, roughness: 0.5, metalness: 0.3 });
      kit.accent = accent;
      kit.jacks = [0, 1].map(() => { const j = new THREE.Group(); const a = new THREE.Mesh(S.jack, accent), d = new THREE.Mesh(S.jackDark, S.black); a.userData.ownMat = true; a.castShadow = d.castShadow = shadows; j.add(a, d); live.add(j); return j; });
      kit.nozzle = mesh(S.nozzle, S.metal); kit.nozzle.visible = fuel;
      const wheel = (w) => { const P = wheelParts(w.front), o = new THREE.Group(), ty = new THREE.Mesh(P.tyre, P.tyreMat); ty.castShadow = shadows; const st = new THREE.Mesh(P.stripe, P.stripeMat('#ffffff')); o.add(ty, new THREE.Mesh(P.face, P.rimMat), st); o.userData.stripe = st; o.visible = false; live.add(o); return o; };
      kit.old = WHEELS.map(wheel); kit.fresh = WHEELS.map(wheel);
      kit.live = live;
      live.visible = false;
      this.group.add(live);
      this.kits.push(kit);
    }
    this.pose = newPose();
    // (drawn only with the pits in sight: one ball round all the boxes and garages, set by hand, as the pieces
    // of hose not in use lie folded to nothing at the world's middle)
    const mid = V(), box = new THREE.Box3();
    for (const kit of this.kits) box.expandByPoint(mid.set(kit.x, kit.h, kit.y));
    const ball = box.getBoundingSphere(new THREE.Sphere()); ball.radius += 26;
    for (const m of [this.limb, this.torso, this.head, this.block]) { m.boundingSphere = ball.clone(); this.far.push(m); }
    this.ball = ball;
    for (const kit of this.kits) { this.colour(kit); this.place(kit, 0); }
    this.flush();
  }

  // the crew's colours are its car's (of two that share a garage, the first's: it is one crew)
  colour(kit) {
    const c = new THREE.Color(kit.cars[0].color);
    // (a very dark car's crew would be lost in the garage's shade: a shade lighter)
    const hsl = {}; c.getHSL(hsl); if (hsl.l < 0.16) c.setHSL(hsl.h, hsl.s, 0.16);
    const L = kit.k * LIMBS, B = kit.k * FIGS;
    for (let i = 0; i < FIGS * 8; i++) this.limb.setColorAt(L + i, c);
    for (let i = FIGS * 8; i < LIMBS; i++) this.limb.setColorAt(L + i, i < FIGS * 8 + 12 ? HOSE : FUEL);
    for (let f = 0; f < FIGS; f++) { this.torso.setColorAt(B + f, c); this.head.setColorAt(B + f, c); for (let j = 0; j < 4; j++) this.block.setColorAt((B + f) * 4 + j, DARK); }
    for (const m of [this.limb, this.torso, this.head, this.block]) m.instanceColor.needsUpdate = true;
  }
  flush() { for (const m of [this.limb, this.torso, this.head, this.block]) if (m) m.instanceMatrix.needsUpdate = true; }

  // Every frame. dt: 0 while the race is paused. models: Map id → car model (car.js), to lift on the jacks
  // and to take the wheels off. cue(kind, car): a sound is due ('gun', 'drop', 'go').
  // (`eye`: where the picture is taken from. From across the circuit the crews and their tools are a few
  // dots, and are left out; the arms with the lights and the fuel rigs stay.)
  update(dt, models, night = 0, cue = null, eye = null) {
    if (!this.kits.length) return;
    const seen = !eye || eye.distanceTo(this.ball.center) < this.ball.radius + 280;
    if (seen !== this.seen) { this.seen = seen; for (const o of this.far) o.visible = seen; }
    this.S.night.value = night;
    const T = this.race.T;
    let moved = false;
    for (const kit of this.kits) {
      // whose stop it is: the car standing in the box, else the one coming, else the one called in
      const rank = (c) => (c.pit.state === 'stop' ? 4 : c.pit.state === 'in' ? 3 : c.pit.state === 'out' ? 2 : c.pit.want && this.near(c) ? 1 : 0);
      let car = kit.cars[0];
      for (const c of kit.cars) if (rank(c) > rank(car)) car = c;
      kit.car = car;
      const st = car.pit, state = st.state === 'x' ? 'in' : st.state, r = rank(car);
      // out of the garage, and back when the car has gone
      const want = r >= 3 || r === 1 || (r === 2 && st.t < 0.9) ? 1 : 0;
      const was = kit.out;
      kit.out = Math.min(1, Math.max(0, kit.out + (want ? dt / 2.1 : -dt / 3.2)));
      // how near the car is to its mark, and the clock of the stop (2.4 units for the wheels, whatever they take)
      const cy = Math.cos(kit.yaw), sy = Math.sin(kit.yaw);
      const d = (kit.x - car.x) * cy + (kit.y - car.y) * sy;
      let close = 0, U = 0, t = 0, post = 9;
      if (state === 'in') close = 1 - ss(d, 0.25, 2.6);
      else if (state === 'stop') { close = 1; t = st.t; U = (t / (st.quick || 2.4)) * 2.4; kit.sx = car.x; kit.sy = car.y; kit.sh = car.h; kit.syaw = car.yaw; }
      else if (state === 'out') { close = 1; U = 9; t = 99; post = st.t; }
      else if (kit.state === 'out' || kit.post < 9) { close = 1; U = 9; t = 99; post = kit.post + dt; }
      if (state !== kit.state && state === 'in') { kit.sx = kit.x; kit.sy = kit.y; kit.sh = kit.h; kit.syaw = kit.yaw; }
      // (they stand to the car where it really stopped, not where it was to)
      kit.blend = state === 'stop' ? Math.min(1, kit.blend + dt * 7) : state === 'in' || !kit.out ? 0 : kit.blend;
      if (kit.out <= 0 && post >= 9) post = 9;
      const busy = kit.out > 0 || was > 0 || state !== kit.state;
      // the sounds of the player's own stop
      if (cue && state === 'stop' && kit.state === 'stop') { for (const [at, kind] of [[0.1, 'gun'], [1.35, 'gun'], [2.02, 'drop']]) if (kit.U < at && U >= at) cue(kind, car); }
      if (cue && kit.state === 'stop' && state === 'out') cue('go', car);
      kit.state = state; kit.U = U; kit.t = t; kit.post = post; kit.close = close; kit.work = st.work || st.quick || 2.4; kit.fuelling = !!(st.fuelling && this.race.rules.fuel);
      // the light: red while they work, green to go
      const go = state === 'out' || (state === 'stop' && t > kit.work - 0.12 && !st.hold);
      kit.red.visible = (state === 'stop' || state === 'in') && !go; kit.green.visible = go && post < 2.5;
      kit.live.visible = seen && (kit.out > 0.001 || state !== '');
      const m = models && models.get(car.id);
      // (a moment more once they are back in the garage, to turn round)
      kit.idle = busy ? 0 : kit.idle + dt;
      if (busy || kit.idle < 0.8) { this.place(kit, dt, m); moved = true; kit.still = false; } else if (!kit.still) { this.place(kit, dt, m); moved = true; kit.still = true; }
    }
    if (moved) this.flush();
  }
  // called in and near enough the pits for the crew to come out
  near(car) {
    const T = this.race.T, e = (T.pit.centre - T.pit.half + T.n * 4) % T.n;
    let d = T.s[e] - T.s[car.i]; if (d < 0) d += T.length;
    return d < 320 || d > T.length - 30;
  }

  // one box: every figure and tool to where the stop's clock has them
  place(kit, dt, model = null) {
    const g = kit.g, U = kit.U, c = kit.close * ss(kit.out, 0.75, 1), F = this.pose, rules = this.race.rules;
    // the box's own measure onto the world: where the car is to stop, or stopped
    const b = kit.blend, yaw = kit.yaw + Math.atan2(Math.sin(kit.syaw - kit.yaw), Math.cos(kit.syaw - kit.yaw)) * b;
    _M.makeRotationY(-yaw).setPosition(lerp(kit.x, kit.sx, b), lerp(kit.h, kit.sh, b) + GROUND, lerp(kit.y, kit.sy, b));
    kit.frame.copy(_M);
    kit.live.matrix.copy(_M); kit.live.matrixWorldNeedsUpdate = true;
    const fuelling = kit.fuelling, t = kit.t, post = kit.post, stop = kit.state === 'stop';
    // the stop, piece by piece (each 0..1)
    const liftF = ss(U, 0.05, 0.28) * (1 - ss(U, 2.0, 2.12)), liftR = ss(U, 0.14, 0.38) * (1 - ss(U, 2.02, 2.14));
    const gunOn = Math.max(ss(U, 0.04, 0.12) * (1 - ss(U, 0.5, 0.58)), ss(U, 1.32, 1.4) * (1 - ss(U, 1.86, 1.94)));
    const done = ss(U, 1.92, 2.04), aside = ss(U, 2.08, 2.38);
    const pull = ss(U, 0.5, 0.92), push = ss(U, 0.64, 1.24), away = ss(U, 1.5, 1.95);
    // (the wheels in hand: the old ones from when they come off until they are back in the garage, the new
    // ones from the garage until they are on)
    if (kit.out <= 0 || (kit.state === 'in' && U === 0 && kit.pulled && kit.close < 0.5)) kit.pulled = kit.spent = false;
    if (stop && U >= 0.5) kit.pulled = true;
    if (U >= 1.3) kit.spent = true;
    const zf = PITS.front - PITS.box, base = kit.k * FIGS;
    // (with no fuel to put in, the hose hangs on its rig)
    if (rules.fuel && !fuelling) { kit.nozzle.position.set(kit.rigAt.x + 0.2, 1.25, kit.rigAt.z - g * 0.5); kit.nozzle.rotation.set(Math.PI / 2, 0, 0); kit.hose.set(kit.rigAt.x + 0.2, 1.75, kit.rigAt.z - g * 0.5); }
    for (let f = 0; f < FIGS; f++) {
      const fig = kit.figs[f];
      F.hasL = F.hasR = F.feet = false; F.lean = 0.04; fig.kneel = 0;
      // where it waits in the garage, and how far out of it it is (those for the far side go first)
      const wheel = f < 12 ? WHEELS[Math.floor(f / 3)] : null, o = wheel ? Math.sign(wheel.z) : 0, far = wheel ? o !== g : f === 14;
      const role = f < 12 ? f % 3 : f;
      const e = ss(kit.out * 1.3 - (far ? 0 : 0.14) - (f % 3) * 0.04 - (f >= 12 ? 0.06 : 0), 0, 1), at = ss(e, 0.85, 1);
      let gx, gz;
      if (wheel) { gx = (wheel.front ? 2.6 : -2.2) + (role - 1) * 0.85 + (far ? 0.35 : 0); gz = zf + (far ? 1.5 : 2.8) + (role === 1 ? 0.3 : 0); }
      else { gx = [0.55, -0.55, 0.2, -0.95, -3.4][f - 12]; gz = zf + [1.2, 4.3, 3.6, 3.9, 1.9][f - 12]; }
      const G = _a.set(gx, 0, g * gz);
      // (what he carries is before him, whichever way he walks)
      const cf = Math.cos(fig.yaw), sf = Math.sin(fig.yaw), rx = -sf >= 0 ? 1 : -1;
      const home = -g * Math.PI / 2;      // (facing the lane)
      if (wheel) {
        const face = wheel.z + o * wheel.hw, hub = _b.set(wheel.x, HUB, wheel.z), wi = Math.floor(f / 3);
        // (those on the far side stand off until the car is in: it comes in across them. And when it is done
        // those at the front step back: it goes out across them.)
        const clear = far ? 1.2 : 0.4, back = wheel.front ? aside : 0;
        if (role === 0) {
          // the gun: on one knee at the wheel, the gun on the nut, off it while the wheels change, on again, then a hand up
          const kz = face + o * 0.8, wz = kz + o * clear, kneel = at;
          F.p.set(lerp(G.x, wheel.x - 0.03 - back * 0.5, e), lerp(HIP, 0.47, kneel), lerp(G.z, lerp(wz, kz, c) + o * 0.6 * aside, e));
          F.yaw = e < 1 ? home : -o * Math.PI / 2; F.lean = lerp(0.05, lerp(0.3, 0.5, gunOn), kneel) - done * 0.25;
          const off = (1 - gunOn) * 0.3 + (1 - c) * 0.12, shake = gunOn > 0.9 && stop ? Math.sin(performance.now() * 0.09 + f) * 0.006 : 0;
          const tip = _c.set(lerp(F.p.x + cf * 0.4, wheel.x + shake - back * 0.5, kneel), lerp(1.0, HUB + (1 - gunOn) * 0.07, kneel), lerp(F.p.z + sf * 0.4, F.p.z - o * (0.77 - off), kneel));
          // (when it is done, the gun comes down beside the knee)
          tip.y -= done * 0.14; tip.z += o * done * 0.12; tip.x += done * 0.16;
          const gun = kit.guns[wi]; gun.position.copy(tip); gun.rotation.set(0, kneel > 0.5 ? (o > 0 ? 0 : Math.PI) : Math.atan2(-cf, -sf), 0);
          const bx = kneel > 0.5 ? 0 : -cf, bz = kneel > 0.5 ? o : -sf;      // (the way the gun's body lies from its socket)
          F.hr.set(tip.x + bx * 0.27, tip.y - 0.1, tip.z + bz * 0.27); F.hl.set(tip.x + bx * 0.13 - 0.02, tip.y + 0.01, tip.z + bz * 0.13); F.hasL = F.hasR = true;
          if (done > 0) F.hl.lerp(_t.set(F.p.x - 0.1, F.p.y + 1.1, F.p.z + o * 0.05), done * (1 - ss(post, 0.5, 1)));
          if (kneel > 0) {
            // one foot forward flat, the other knee on the ground
            F.feet = true; fig.kneel = kneel;
            F.fl.set(F.p.x + o * 0.15, ANKLE, F.p.z - o * 0.3); F.fr.set(F.p.x - o * 0.13, ANKLE + 0.03, F.p.z + o * 0.4);
            // (standing up, the feet come back under him)
            if (kneel < 1) { F.fl.lerp(_t.set(F.p.x - sf * -HIPW, ANKLE, F.p.z + cf * -HIPW), 1 - kneel); F.fr.lerp(_t.set(F.p.x - sf * HIPW, ANKLE, F.p.z + cf * HIPW), 1 - kneel); }
          }
          // the air line, from the arm overhead down to the gun
          // (reeled in while the gun is in the garage)
          this.line(kit, wi * 3, 3, _t.set(0.5, 3.25, wheel.z + o * 0.5), _e.set(tip.x + bx * 0.36, tip.y, tip.z + bz * 0.36), 0.55, at > 0 ? 0.014 : 0);
        } else if (role === 1) {
          // towards the car's end, the one who takes the old wheel: in to it as the nut comes off, then back out with it
          const dx = (wheel.front ? 1 : -1) * 0.66, reach = c * (1 - pull);
          const K = _e.set(wheel.x + dx * lerp(1.5, 0.86, reach) - back * 1.6, 0, face + o * lerp(0.72 + clear * 0.8, 0.62, reach));
          F.p.set(lerp(G.x, K.x, e), lerp(HIP, 0.8, reach) - kit.pulled * 0.02, lerp(G.z, K.z, e));
          F.yaw = e < 1 ? home : Math.atan2(hub.z - F.p.z, hub.x - F.p.x);
          F.lean = lerp(0.05, 0.55, reach) + (kit.pulled ? 0.1 : 0);
          const old = kit.old[wi];
          old.visible = !!kit.pulled && kit.out > 0.02;
          const wc = _t.set(F.p.x + cf * 0.4, 0.64, F.p.z + sf * 0.4);
          if (kit.pulled) { old.position.set(lerp(hub.x, wc.x, pull), lerp(hub.y, wc.y, pull), lerp(hub.z, wc.z, pull) + o * 0.3 * Math.sin(pull * Math.PI)); wc.copy(old.position); }
          else wc.copy(hub);
          const grip = kit.pulled ? 1 : ss(U, 0.26, 0.5) * c;
          if (grip > 0) {
            F.hl.set(wc.x - rx * 0.25, wc.y + 0.2, wc.z + o * 0.12 * (1 - pull)); F.hr.set(wc.x + rx * 0.25, wc.y + 0.2, wc.z + o * 0.12 * (1 - pull));
            if (grip < 1) { F.hl.lerp(_d.set(F.p.x + cf * 0.3 + sf * 0.2, F.p.y + 0.12, F.p.z + sf * 0.3 - cf * 0.2), 1 - grip); F.hr.lerp(_d.set(F.p.x + cf * 0.3 - sf * 0.2, F.p.y + 0.12, F.p.z + sf * 0.3 + cf * 0.2), 1 - grip); }
            F.hasL = F.hasR = true;
          }
        } else {
          // towards its middle, the one with the new wheel: waiting with it stood on the ground before him,
          // in with it as the old one clears, holding it on for the gun, then back
          const dx = (wheel.front ? -1 : 1) * 0.66, in1 = push * (1 - away) * c;
          const K = _e.set(wheel.x + dx * lerp(1.0, 0.8, in1), 0, face + o * lerp(0.72 + clear * 0.8, 0.6, in1));
          F.p.set(lerp(G.x, K.x, e), lerp(HIP, 0.82, in1), lerp(G.z, K.z, e));
          F.yaw = e < 1 ? home : Math.atan2(hub.z - F.p.z, hub.x - F.p.x);
          F.lean = 0.1 + in1 * 0.42;
          const fresh = kit.fresh[wi], carried = !kit.spent;
          fresh.visible = carried && kit.out > 0.02;
          const held = _t.set(F.p.x + cf * 0.42, lerp(0.68, HUB + 0.02, at * (1 - push)), F.p.z + sf * 0.42);
          fresh.position.set(lerp(held.x, hub.x, push), lerp(held.y, hub.y, push), lerp(held.z, hub.z, push) + o * 0.3 * Math.sin(push * Math.PI));
          const grip = carried ? 1 : 1 - away;
          if (grip > 0) {
            const wp = carried ? fresh.position : hub;
            F.hl.set(wp.x - rx * 0.25, wp.y + 0.22, wp.z + o * 0.12 * push); F.hr.set(wp.x + rx * 0.25, wp.y + 0.22, wp.z + o * 0.12 * push);
            if (grip < 1) { F.hl.lerp(_d.set(F.p.x + sf * 0.24, F.p.y - 0.05, F.p.z - cf * 0.24), 1 - grip); F.hr.lerp(_d.set(F.p.x - sf * 0.24, F.p.y - 0.05, F.p.z + cf * 0.24), 1 - grip); }
            F.hasL = F.hasR = true;
          }
        }
      } else if (f === 12 || f === 13) {
        // The jacks: a lever on two small wheels, pushed before him. At the nose he stands where the car is
        // to stop and it drives onto the jack; at the tail he comes in behind it. Down on the handle and the
        // car is up; let go and it is down; then out of the way.
        const front = f === 12, dir = front ? 1 : -1, lift = front ? liftF : liftR;
        const d = kit.state === 'in' ? Math.max(0, (kit.x - kit.car.x) * Math.cos(kit.yaw) + (kit.y - kit.car.y) * Math.sin(kit.yaw)) : 0;
        const behind = front ? 1 : Math.max(ss(kit.close, 0.75, 1), ss(U, 0, 0.12));
        const th = JACK.up + JACK.rest * (1 - lift), reach = 0.36 + Math.cos(th) * JACK.handle;
        const ax = front ? 2.75 + JACK.arm + 0.3 * (1 - kit.close) + aside * 0.35 : -(2.62 + JACK.arm) - Math.min(1.2, d) - 0.5 * ss(U, 2.16, 2.4);
        const K = _c.set(ax + dir * reach, 0, front ? g * aside * 2.0 : g * 1.75 * (1 - behind));
        F.p.set(lerp(G.x, K.x, e), lerp(HIP, 0.87, at) - lift * 0.07, lerp(G.z, K.z, e));
        F.yaw = e < 1 ? home : front ? Math.PI : 0; F.lean = 0.1 + at * 0.06 + lift * 0.4;
        const jack = kit.jacks[front ? 0 : 1];
        jack.position.set(F.p.x + cf * reach, 0.085, F.p.z + sf * reach);
        jack.rotation.set(0, Math.atan2(sf, -cf), th - JACK.up);
        const hx = F.p.x + cf * 0.36, hz = F.p.z + sf * 0.36, hy = 0.085 + Math.sin(th) * JACK.handle;
        F.hl.set(hx + sf * 0.19, hy, hz - cf * 0.19); F.hr.set(hx - sf * 0.19, hy, hz + cf * 0.19); F.hasL = F.hasR = true;
        // (his weight on it: one foot forward, one back)
        if (at >= 1) { F.feet = true; F.fl.set(F.p.x + cf * 0.26 + sf * 0.13, ANKLE, F.p.z + sf * 0.26 - cf * 0.13); F.fr.set(F.p.x - cf * 0.3 - sf * 0.13, ANKLE, F.p.z - sf * 0.3 + cf * 0.13); }
      } else if (f === 14 || (f === 15 && !fuelling)) {
        // one each side to hold the car steady on the jacks
        const o2 = f === 14 ? -g : g, hold = c * (1 - ss(U, 1.96, 2.1));
        const K = _c.set(0.05, 0, o2 * lerp(o2 === g ? 2.0 : 2.5, 1.42, c * (1 - aside)));
        F.p.set(lerp(G.x, K.x, e), lerp(HIP, 0.87, hold), lerp(G.z, K.z, e));
        F.yaw = e < 1 ? home : -o2 * Math.PI / 2; F.lean = 0.06 + hold * 0.42;
        if (hold > 0.02) {
          F.hl.set(0.05 - o2 * 0.2, 0.52, o2 * 0.76); F.hr.set(0.05 + o2 * 0.2, 0.52, o2 * 0.76);
          if (hold < 1) { F.hl.lerp(_d.set(F.p.x - o2 * 0.2, F.p.y + 0.15, F.p.z - o2 * 0.3), 1 - hold); F.hr.lerp(_d.set(F.p.x + o2 * 0.2, F.p.y + 0.15, F.p.z - o2 * 0.3), 1 - hold); }
          F.hasL = F.hasR = true;
        }
      } else if (f === 15) {
        // the fuel: the hose's end onto the car's filler, held there while the fuel runs, and off
        const on = stop ? ss(t, 0.08, 0.45) * (1 - ss(t, kit.work - 0.5, kit.work - 0.16)) : 0;
        const K = _c.set(-0.35, 0, g * lerp(2.35, lerp(1.8, 1.52, on), c));
        F.p.set(lerp(G.x, K.x, e), lerp(HIP, 0.86, on), lerp(G.z, K.z, e));
        F.yaw = home; F.lean = 0.08 + on * 0.38;
        const tip = _b.set(lerp(F.p.x + cf * 0.45, -0.45, on), lerp(1.02, 0.54, on), lerp(F.p.z + sf * 0.45, g * 0.5, on));
        kit.nozzle.position.copy(tip); kit.nozzle.rotation.set(-lerp(0.1, 0.3, on), Math.atan2(-cf, -sf), 0, 'YXZ');
        F.hl.set(tip.x - cf * 0.3 + sf * 0.22, tip.y + 0.07, tip.z - sf * 0.3 - cf * 0.22); F.hr.set(tip.x - cf * 0.3 - sf * 0.22, tip.y + 0.07, tip.z - sf * 0.3 + cf * 0.22); F.hasL = F.hasR = true;
        kit.hose.set(tip.x - cf * 0.52, tip.y + 0.16, tip.z - sf * 0.52);
      } else {
        // behind him, the hose over the arms (by the rig in the garage when no fuel goes in)
        const K = _c.set(-1.0, 0, g * lerp(3.5, 2.95, c)), e2 = fuelling ? e : 0;
        F.p.set(lerp(G.x, K.x, e2), HIP, lerp(G.z, K.z, e2));
        F.yaw = home; F.lean = 0.08;
        if (rules.fuel) {
          // the hose: from the rig by the door, over his hands, to its end
          const mid = _b.set(F.p.x + cf * 0.3, 1.1, F.p.z + sf * 0.3);
          F.hl.set(mid.x + sf * 0.17, 1.08, mid.z - cf * 0.17); F.hr.set(mid.x - sf * 0.17, 1.08, mid.z + cf * 0.17); F.hasL = F.hasR = true;
          this.line(kit, 12, 5, kit.rigAt, mid, 0.6, 0.04);
          this.line(kit, 17, 5, mid, kit.hose, 0.28, 0.04);
        }
      }
      this.figure(kit, base + f, fig, F, dt, e > 0.001 && e < 0.999);
    }
    if (!rules.fuel) for (let i = 12; i < LINES; i++) this.limb.setMatrixAt(kit.k * LIMBS + FIGS * 8 + i, _M2.makeScale(0, 0, 0));
    // the wheels in hand show the compounds: the car's own on the old ones, the next on the new
    const next = COMPOUNDS[kit.car.tyre.next] || COMPOUNDS[kit.car.tyre.c], now = COMPOUNDS[kit.car.tyre.c], W = wheelParts(true);
    if (kit.state === 'in' || (stop && U < 0.5)) for (let i = 0; i < 4; i++) { kit.old[i].userData.stripe.material = W.stripeMat(now ? now.color : '#ffffff'); kit.fresh[i].userData.stripe.material = W.stripeMat(next ? next.color : '#ffffff'); }
    // the car: up on the jacks, its own wheels gone while they are off, the new ones' colour as each goes on
    if (model) {
      if (stop) { model.body.position.y += (liftF + liftR) * 0.03; model.body.rotation.z += ((liftF - liftR) * 0.06) / 3.55; }
      for (const w of model.wheels) {
        w.w.visible = !(stop && U >= 0.5 && U < 1.3);
        if (stop && U >= 1.3 && next && !w.fresh) { w.hub.material = W.stripeMat(next.color); w.fresh = true; }
        if (!stop) w.fresh = false;
      }
    }
  }

  // a piece of hose in n lengths from a to b, hanging by `sag`
  line(kit, first, n, a, b, sag, r) {
    const at = kit.k * LIMBS + FIGS * 8 + first;
    _x.copy(a);
    for (let k = 1; k <= n; k++) {
      const u = k / n;
      _y.lerpVectors(a, b, u); _y.y -= sag * 4 * u * (1 - u);
      this.bone(this.limb, at + k - 1, kit.frame, _x, _y, r);
      _x.copy(_y);
    }
  }

  // a limb from a to b (in the box's measure), r thick
  bone(mesh, i, frame, a, b, r) {
    _m.copy(a).applyMatrix4(frame); _o.copy(b).applyMatrix4(frame);
    _z.subVectors(_o, _m);
    const L = _z.length() || 1e-4;
    _q.setFromUnitVectors(UP, _z.divideScalar(L));
    mesh.setMatrixAt(i, _M2.compose(_m, _q, _sc.set(r, L, r)));
  }

  // One figure from what it is asked (pose F), onto the instances. moving: on its way between the garage
  // and the box (it faces where it goes, and walks).
  figure(kit, n, fig, F, dt, moving) {
    const frame = kit.frame, P = F.p;
    // how fast it goes over the ground: its legs walk, and it turns to where it is going
    let v = 0, vx = 0, vz = 0;
    if (dt > 0 && fig.has) { vx = (P.x - fig.x) / dt; vz = (P.z - fig.z) / dt; v = Math.hypot(vx, vz); }
    const walk = moving ? Math.min(1, v / 0.7) : Math.min(1, Math.max(0, (v - 0.5) / 1.2)) * (1 - (fig.kneel || 0));
    if (dt > 0) fig.phase += Math.min(0.5, v * dt) * (Math.PI * 2 / 1.35);
    let yaw = F.yaw;
    if (moving && v > 0.4) yaw = Math.atan2(vz, vx);
    if (!fig.has) fig.yaw = yaw;
    fig.yaw += Math.atan2(Math.sin(yaw - fig.yaw), Math.cos(yaw - fig.yaw)) * Math.min(1, dt * 11);
    fig.x = P.x; fig.z = P.z; fig.has = true;
    yaw = fig.yaw;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), ph = fig.phase;
    _f.set(cy, 0, sy); _s.set(-sy, 0, cy);                 // forward, and to its right
    const lean = F.lean + walk * 0.1, hipY = P.y - walk * (0.02 + 0.02 * Math.cos(ph * 2));
    _u.set(cy * Math.sin(lean), Math.cos(lean), sy * Math.sin(lean));             // up its spine
    _fl.set(cy * Math.cos(lean), -Math.sin(lean), sy * Math.cos(lean));           // out of its chest
    const L = kit.k * LIMBS + (n - kit.k * FIGS) * 8;
    // body and head
    _M2.makeBasis(_fl, _u, _s).setPosition(P.x, hipY, P.z).premultiply(frame);
    this.torso.setMatrixAt(n, _M2);
    const hl = lean * 0.45;
    _x.set(cy * Math.cos(hl), -Math.sin(hl), sy * Math.cos(hl)); _y.set(cy * Math.sin(hl), Math.cos(hl), sy * Math.sin(hl));
    _M2.makeBasis(_x, _y, _s).setPosition(P.x + _u.x * (SPINE + 0.13), hipY + _u.y * (SPINE + 0.13), P.z + _u.z * (SPINE + 0.13)).premultiply(frame);
    this.head.setMatrixAt(n, _M2);
    for (const side of [-1, 1]) {
      const left = side < 0, i0 = L + (left ? 0 : 2), j0 = L + (left ? 4 : 6), bi = n * 4 + (left ? 0 : 1);
      const sw = Math.sin(ph + (left ? 0 : Math.PI)), up = Math.max(0, Math.cos(ph + (left ? 0 : Math.PI)));
      // a leg: hip, knee, ankle, and the foot
      _a.set(P.x + _s.x * side * HIPW, hipY - 0.03, P.z + _s.z * side * HIPW);
      _b.set(P.x + _s.x * side * HIPW * 1.15 + cy * 0.02, ANKLE, P.z + _s.z * side * HIPW * 1.15 + sy * 0.02);
      if (F.feet) _b.copy(left ? F.fl : F.fr);
      if (walk > 0) { _t.set(P.x + _s.x * side * HIPW + cy * sw * 0.33, ANKLE + up * 0.13, P.z + _s.z * side * HIPW + sy * sw * 0.33); _b.lerp(_t, walk); }
      _pole.set(cy + _s.x * side * 0.2, 0.25, sy + _s.z * side * 0.2);
      solve(_a, _b, TH, SH, _pole, _c);
      this.bone(this.limb, i0, frame, _a, _c, 0.078); this.bone(this.limb, i0 + 1, frame, _c, _b, 0.06);
      // (the foot: flat when the leg stands on it, toes down behind a knee that is on the ground)
      const flat = _c.y > 0.2 || !F.feet;
      _x.copy(_f); if (!flat) _x.set(cy * 0.3, -0.95, sy * 0.3).normalize();
      _y.crossVectors(_s, _x).normalize();
      _M2.makeBasis(_x, _y, _s); _e.set(0.27, 0.085, 0.105); _M2.scale(_e);
      _t.copy(_b).addScaledVector(_x, flat ? 0.075 : 0.1).addScaledVector(_y, flat ? -0.036 : 0.0);
      this.block.setMatrixAt(bi + 2, _M2.setPosition(_t).premultiply(frame));
      // an arm: shoulder, elbow, wrist, and the hand
      _a.set(P.x + _u.x * SHO_Y + _s.x * side * SHO, hipY + _u.y * SHO_Y, P.z + _u.z * SHO_Y + _s.z * side * SHO);
      const has = left ? F.hasL : F.hasR;
      if (has) _b.copy(left ? F.hl : F.hr);
      else _b.set(_a.x + _s.x * side * 0.05 + cy * (0.04 - sw * 0.2 * walk), _a.y - (UA + FA - 0.04) + walk * 0.06, _a.z + _s.z * side * 0.05 + sy * (0.04 - sw * 0.2 * walk));
      _pole.set(-cy * 0.7 + _s.x * side * 0.6, -0.5, -sy * 0.7 + _s.z * side * 0.6);
      solve(_a, _b, UA, FA, _pole, _c);
      this.bone(this.limb, j0, frame, _a, _c, 0.052); this.bone(this.limb, j0 + 1, frame, _c, _b, 0.043);
      _x.subVectors(_b, _c).normalize(); _y.crossVectors(_s, _x); if (_y.lengthSq() < 1e-4) _y.set(0, 1, 0); _y.normalize(); _z.crossVectors(_x, _y);
      _M2.makeBasis(_x, _y, _z); _e.set(0.11, 0.05, 0.09); _M2.scale(_e);
      _t.copy(_b).addScaledVector(_x, 0.035);
      this.block.setMatrixAt(bi, _M2.setPosition(_t).premultiply(frame));
    }
  }
}
