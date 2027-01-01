// A modern open-wheel racing car, built from code: a lofted monocoque and
// nose, undercut sidepods with letterbox inlets, engine cover with an airbox
// and fin, floor, multi-element front wing, rear wing with a DRS flap and beam
// wing, halo, mirrors, suspension arms, a driver's helmet, and wheels with
// shouldered tyres, rims and a compound stripe. Painted bodywork (clear-coated)
// in a livery of two colours over bare carbon, the car's number and the
// circuit's sponsor as decals. No real team liveries.
//
// The car faces +x, 5.6 m long, wheels 0.36 m in radius. The shape is built
// once and shared by every car, and every car of a race is drawn together
// (Fleet): one draw for all the bodies, one for all the helmets, one for each
// size of wheel, one for all the numbers and logos… whatever the number of cars.
// carModel() returns the same pieces as before ({ group, body, wheels, flap,
// glow, shadow, light }) – they are places now, not meshes: the fleet draws
// each car where its pieces are. The body sits on the wheels on springs
// (chassis): it rolls, dives, squats and rides the kerbs while the wheels stay
// on the road.
import { CAR } from './vehicle.js?v=3ebeea7.01011127';
import { THREE, drawLogo } from './gfx.js?v=3ebeea7.01011127';
import { haloMat, haloSheet } from './night.js?v=3ebeea7.01011127';
import { carbon, rim, rimBlur } from './textures.js?v=3ebeea7.01011127';

export const WHEEL_R = 0.36;

// ---- shapes ----------------------------------------------------------------------------------

// Catmull-Rom through a list of keyframes, per parameter
function densify(keys, sub = 5) {
  const out = [];
  const K = keys.length;
  const at = (i) => keys[Math.max(0, Math.min(K - 1, i))];
  for (let i = 0; i < K - 1; i++) {
    for (let s = 0; s < sub; s++) {
      const t = s / sub, o = {};
      for (const k of Object.keys(keys[i])) {
        const p0 = at(i - 1)[k] ?? keys[i][k], p1 = keys[i][k], p2 = at(i + 1)[k] ?? p1, p3 = at(i + 2)[k] ?? p2;
        o[k] = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
      }
      out.push(o);
    }
  }
  out.push({ ...keys[K - 1] });
  return out;
}

// A body of rounded cross-sections along x. Each station: x, half width w,
// bottom yb, top yt, centre zc, squareness n (2 = ellipse, higher = boxier).
// Undercut: wb and zcb, the half width and the centre at the bottom (the lower
// half goes over to them, so the section narrows in under its shoulder).
function loft(keys, seg = 22, sub = 5) {
  const st = densify(keys, sub);
  const pos = [], uv = [], ind = [];
  const ring = (s, j) => {
    const a = (j / seg) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), e = 2 / (s.n || 2.5);
    const yc = (s.yb + s.yt) / 2, hh = (s.yt - s.yb) / 2;
    const u = sn < 0 ? Math.pow(-sn, 0.8) : 0, w = s.w + ((s.wb ?? s.w) - s.w) * u, zc = (s.zc || 0) + ((s.zcb ?? s.zc ?? 0) - (s.zc || 0)) * u;
    return [s.x, yc + hh * Math.sign(sn) * Math.pow(Math.abs(sn), e), zc + w * Math.sign(c) * Math.pow(Math.abs(c), e)];
  };
  st.forEach((s, i) => { for (let j = 0; j <= seg; j++) { pos.push(...ring(s, j)); uv.push(j / seg, i / (st.length - 1)); } });
  const R = seg + 1;
  for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * R + j, b = a + 1, c = a + R, d = c + 1;
    ind.push(a, b, c, b, d, c);   // (facing out: stations run from the nose back, the ring round anticlockwise seen from the nose)
  }
  const body = st.length * R;
  // end caps (own vertices, so the edge stays crisp)
  for (const [s, front] of [[st[0], false], [st[st.length - 1], true]]) {
    const base = pos.length / 3;
    pos.push(s.x, (s.yb + s.yt) / 2, s.zc || 0); uv.push(0.5, 0.5);
    for (let j = 0; j <= seg; j++) { pos.push(...ring(s, j)); uv.push(0.5, 0.5); }
    for (let j = 0; j < seg; j++) front ? ind.push(base, base + 1 + j, base + 2 + j) : ind.push(base, base + 2 + j, base + 1 + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ind);
  g.computeVertexNormals();
  // (the first and last vertex of each ring are one point: one normal for both, or the seam shows as a line)
  const n = g.attributes.normal;
  for (let i = 0; i < st.length; i++) {
    const a = i * R, b = a + seg;
    if (b >= body) break;
    const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}

// a flat plate from an outline in (x, z), thickness t, at height y
function plate(pts, t, y) {
  const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
  g.rotateX(Math.PI / 2); // shape (x, y) → world (x, z); thickness downwards
  g.translate(0, y + t, 0);
  return g;
}
// an upright plate from an outline in (x, y), thickness t, centred on z
function fin(pts, t, z = 0) {
  const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
  g.translate(0, 0, z - t / 2);
  return g;
}
// a wing element: chord c along x, span s along z, thickness t, angle a (nose down negative)
function wing(c, s, t, x, y, a, z = 0) {
  const g = new THREE.BoxGeometry(c, t, s);
  g.rotateZ(a); g.translate(x, y, z);
  return g;
}
// a thin round rod between two points
function rod(a, b, r = 0.018) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(r, r, len, 6);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return g;
}
// (scale() mirrors the normals too: only the triangles' order needs turning round)
function mirrorZ(g) { const m = g.clone(); m.scale(1, 1, -1); flip(m); return m; }
// after a mirror the triangles face inward: turn them round
function flip(g) {
  if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } g.index.needsUpdate = true; }
  else {
    for (const k of Object.keys(g.attributes)) {
      const at = g.attributes[k], n = at.itemSize;
      for (let i = 0; i < at.count; i += 3) for (let c = 0; c < n; c++) { const t = at.array[(i + 1) * n + c]; at.array[(i + 1) * n + c] = at.array[(i + 2) * n + c]; at.array[(i + 2) * n + c] = t; }
      at.needsUpdate = true;
    }
  }
  return g;
}

// What each part of the shape is: the fleet's shaders colour it by this.
const PAINT = 0, ACCENT = 1, HELMET = 2, BLACK = 3, CARBON = 4, INLET = 5, VISOR = 6;
const RUBBER = 0, RIM = 1, STRIPE = 2;
// merge geometries (position, normal, uv – uv made up where missing – and what each part is: `slot`,
// a second number per vertex `kind`)
function merge(list) {
  const parts = list.map((e) => (Array.isArray(e) ? e : [e, 0, 0])).map(([g, slot, kind]) => [g.index ? g.toNonIndexed() : g, slot, kind || 0]);
  let n = 0;
  for (const [g] of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), sl = new Float32Array(n), kd = new Float32Array(n);
  let o = 0;
  for (const [g, slot, kind] of parts) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    sl.fill(slot, o, o + c); kd.fill(kind, o, o + c);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('slot', new THREE.BufferAttribute(sl, 1));
  out.setAttribute('kind', new THREE.BufferAttribute(kd, 1));
  out.computeBoundingSphere();
  return out;
}

// ---- the shared shape ------------------------------------------------------------------------

// where the head turns (the helmet is drawn about it)
const NECK = [0.14, 0.64, 0];
const AXLES = [[1.8, 0.8, 1], [1.8, -0.8, 1], [-1.75, 0.78, 0], [-1.75, -0.78, 0]];

let SHAPE = null;
function shape() {
  if (SHAPE) return SHAPE;
  const B = [];   // the body: [geometry, slot]
  const add = (slot, ...gs) => { for (const g of gs) B.push([g, slot]); };

  // monocoque, nose and the tail
  add(PAINT, loft([
    { x: 2.98, w: 0.07, yb: 0.17, yt: 0.25, n: 2 },
    { x: 2.75, w: 0.12, yb: 0.16, yt: 0.31, n: 2.2 },
    { x: 2.3, w: 0.17, yb: 0.14, yt: 0.41, n: 2.4 },
    { x: 1.8, w: 0.23, yb: 0.12, yt: 0.5, n: 2.6 },
    { x: 1.3, w: 0.31, yb: 0.1, yt: 0.58, n: 2.9 },
    { x: 0.85, w: 0.38, yb: 0.09, yt: 0.63, n: 3.1 },
    { x: 0.2, w: 0.42, yb: 0.09, yt: 0.62, n: 3.3 },
    { x: -0.5, w: 0.39, yb: 0.09, yt: 0.62, n: 3.2 },
    { x: -1.2, w: 0.3, yb: 0.1, yt: 0.56, n: 3 },
    { x: -1.8, w: 0.19, yb: 0.13, yt: 0.47, n: 2.8 },
    { x: -2.2, w: 0.12, yb: 0.18, yt: 0.39, n: 2.6 },
    { x: -2.4, w: 0.07, yb: 0.23, yt: 0.33, n: 2.4 },
  ], 28));
  // engine cover and airbox (narrow, on top)
  add(PAINT, loft([
    { x: -0.1, w: 0.14, yb: 0.58, yt: 0.99, n: 2.6 },
    { x: -0.25, w: 0.17, yb: 0.5, yt: 1.0, n: 2.6 },
    { x: -0.55, w: 0.165, yb: 0.5, yt: 1.0, n: 2.6 },
    { x: -1.05, w: 0.13, yb: 0.48, yt: 0.86, n: 2.4 },
    { x: -1.6, w: 0.09, yb: 0.44, yt: 0.68, n: 2.2 },
    { x: -2.15, w: 0.05, yb: 0.38, yt: 0.5, n: 2 },
  ], 20));
  add(INLET, new THREE.CircleGeometry(1, 20).scale(0.1, 0.08, 1).rotateY(Math.PI / 2).translate(-0.097, 0.87, 0));
  // sidepods: a broad flat shoulder, cut away underneath (the floor shows below it), falling to the
  // rear in a ramp; a wide letterbox inlet at the front
  const pod = loft([
    { x: 1.05, zc: 0.6, w: 0.2, yb: 0.2, yt: 0.52, n: 3.6, wb: 0.12, zcb: 0.55 },
    { x: 0.85, zc: 0.62, w: 0.27, yb: 0.16, yt: 0.56, n: 4.2, wb: 0.15, zcb: 0.52 },
    { x: 0.35, zc: 0.62, w: 0.27, yb: 0.14, yt: 0.555, n: 4.2, wb: 0.16, zcb: 0.52 },
    { x: -0.35, zc: 0.57, w: 0.24, yb: 0.13, yt: 0.49, n: 3.6, wb: 0.15, zcb: 0.48 },
    { x: -1.05, zc: 0.45, w: 0.17, yb: 0.13, yt: 0.38, n: 3, wb: 0.12, zcb: 0.4 },
    { x: -1.6, zc: 0.33, w: 0.1, yb: 0.15, yt: 0.29, n: 2.6 },
    { x: -1.95, zc: 0.25, w: 0.06, yb: 0.17, yt: 0.24, n: 2.2 },
  ], 22);
  add(PAINT, pod, mirrorZ(pod));
  for (const s of [-1, 1]) {
    const slot = new THREE.Shape();
    slot.moveTo(-0.16, -0.045); slot.lineTo(0.16, -0.045); slot.quadraticCurveTo(0.19, 0.07, 0.15, 0.09); slot.lineTo(-0.15, 0.09); slot.quadraticCurveTo(-0.19, 0.07, -0.16, -0.045);
    add(INLET, new THREE.ShapeGeometry(slot).rotateY(Math.PI / 2).translate(1.06, 0.41, s * 0.6));
  }
  // cockpit opening, headrest
  add(BLACK, loft([
    { x: 0.78, w: 0.18, yb: 0.6, yt: 0.645, n: 2.2 },
    { x: 0.45, w: 0.27, yb: 0.6, yt: 0.645, n: 3 },
    { x: 0.0, w: 0.26, yb: 0.6, yt: 0.645, n: 3 },
    { x: -0.12, w: 0.2, yb: 0.6, yt: 0.645, n: 2.5 },
  ], 18, 4));
  // floor with its edges, and the diffuser
  add(CARBON, plate([[1.3, 0.42], [1.0, 0.86], [-1.5, 0.9], [-1.95, 0.68], [-2.15, 0.42], [-2.15, -0.42], [-1.95, -0.68], [-1.5, -0.9], [1.0, -0.86], [1.3, -0.42]], 0.03, 0.05));
  for (const s of [-1, 1]) add(CARBON, fin([[1.0, 0.05], [-1.5, 0.05], [-1.5, 0.13], [1.0, 0.1]], 0.02, s * 0.88));
  add(CARBON, wing(0.45, 1.0, 0.03, -2.3, 0.15, -0.3));
  // front wing: main plane (painted), two flaps, endplates
  add(PAINT, wing(0.4, 1.95, 0.028, 2.78, 0.09, -0.06));
  for (const s of [-1, 1]) {
    add(CARBON, wing(0.24, 0.72, 0.022, 2.56, 0.15, -0.3, s * 0.6), wing(0.17, 0.72, 0.02, 2.42, 0.22, -0.52, s * 0.6));
    add(ACCENT, fin([[2.95, 0.04], [2.35, 0.04], [2.3, 0.3], [2.55, 0.33], [2.95, 0.15]], 0.02, s * 0.99));
  }
  // rear wing: endplates, main plane, beam wing, the pylon
  for (const s of [-1, 1]) add(ACCENT, fin([[-2.08, 0.42], [-2.78, 0.42], [-2.8, 1.02], [-2.18, 1.02], [-2.08, 0.75]], 0.022, s * 0.51));
  add(CARBON, wing(0.34, 1.0, 0.04, -2.5, 0.86, -0.12), wing(0.26, 0.9, 0.03, -2.42, 0.46, -0.18), fin([[-2.25, 0.36], [-2.6, 0.36], [-2.6, 0.84], [-2.4, 0.84]], 0.03));
  // shark fin
  add(PAINT, fin([[-0.55, 0.99], [-2.2, 0.97], [-2.2, 0.62], [-1.6, 0.68], [-1.0, 0.84]], 0.014));
  // halo with its pylon
  const halo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    [-0.3, 0.62, 0.36], [-0.08, 0.88, 0.34], [0.32, 0.93, 0.22], [0.5, 0.93, 0], [0.32, 0.93, -0.22], [-0.08, 0.88, -0.34], [-0.3, 0.62, -0.36],
  ].map((p) => new THREE.Vector3(...p))), 30, 0.028, 8);
  add(BLACK, halo, rod([0.5, 0.93, 0], [0.76, 0.6, 0], 0.03));
  // mirrors on stalks
  for (const s of [-1, 1]) {
    // (their glass is put on for the car one drives: mirror.js)
    // (out beyond the halo, where the driver sees them past it)
    add(PAINT, new THREE.BoxGeometry(0.07, 0.095, 0.19).translate(0.66, 0.8, s * 0.72));
    add(BLACK, rod([0.66, 0.765, s * 0.66], [0.72, 0.58, s * 0.36], 0.012));
  }
  // suspension arms (front and rear, both sides)
  for (const s of [-1, 1]) {
    for (const [ax, w] of [[1.8, 0.8], [-1.75, 0.78]]) {
      const hub = w - 0.12;
      add(CARBON, rod([ax + 0.25, 0.42, s * 0.25], [ax, 0.44, s * hub]), rod([ax - 0.25, 0.42, s * 0.28], [ax, 0.44, s * hub]));
      add(CARBON, rod([ax + 0.25, 0.2, s * 0.22], [ax, 0.24, s * hub]), rod([ax - 0.3, 0.2, s * 0.26], [ax, 0.24, s * hub]));
      add(CARBON, rod([ax - 0.05, 0.25, s * (hub - 0.05)], [ax - 0.25, 0.55, s * 0.22], 0.014));
    }
  }
  // T-camera
  add(BLACK, new THREE.BoxGeometry(0.12, 0.05, 0.1).translate(-0.3, 1.03, 0));
  SHAPE = { body: merge(B) };

  // the driver's head: helmet and visor, about the neck
  const up = 0.76 - NECK[1];
  SHAPE.head = merge([
    [new THREE.SphereGeometry(0.135, 18, 12).translate(0.14 - NECK[0], up, 0), HELMET],
    [new THREE.SphereGeometry(0.137, 18, 6, Math.PI - 0.8, 1.6, 1.25, 0.42).translate(0.14 - NECK[0], up, 0), VISOR],
  ]);

  // decals: number on the nose and the fin (kind 1), sponsor on the pods and endplates (kind 0)
  const D = [];
  D.push([new THREE.PlaneGeometry(0.34, 0.34).rotateX(-Math.PI / 2).rotateZ(-0.17).translate(2.0, 0.478, 0), 0, 1]);
  for (const s of [-1, 1]) {
    const f = new THREE.PlaneGeometry(0.42, 0.26); if (s < 0) f.rotateY(Math.PI); f.translate(-1.35, 0.8, s * 0.009);
    D.push([f, 0, 1]);
    const p = new THREE.PlaneGeometry(0.38, 0.19); if (s < 0) p.rotateY(Math.PI); p.translate(0.35, 0.41, s * 0.885);
    D.push([p, 0, 0]);
    const e = new THREE.PlaneGeometry(0.42, 0.36); if (s < 0) e.rotateY(Math.PI); e.translate(-2.45, 0.73, s * 0.523);
    D.push([e, 0, 0]);
  }
  SHAPE.decals = merge(D);

  // wheels: a shouldered tyre, rim faces, the compound stripe
  const tyre = (W) => {
    const pr = [[0.235, -W / 2], [0.33, -W / 2], [0.352, -W / 2 + 0.025], [WHEEL_R, -W / 2 + 0.06], [WHEEL_R, W / 2 - 0.06], [0.352, W / 2 - 0.025], [0.33, W / 2], [0.235, W / 2]];
    return new THREE.LatheGeometry(pr.map(([r, y]) => new THREE.Vector2(r, y)), 24).rotateX(Math.PI / 2);
  };
  const faces = (W) => merge([new THREE.CircleGeometry(0.235, 20).translate(0, 0, W / 2 - 0.03), new THREE.CircleGeometry(0.235, 20).rotateY(Math.PI).translate(0, 0, -W / 2 + 0.03)]);
  const stripe = (W) => merge([new THREE.RingGeometry(0.27, 0.292, 24).translate(0, 0, W / 2 + 0.002), new THREE.RingGeometry(0.27, 0.292, 24).rotateY(Math.PI).translate(0, 0, -W / 2 - 0.002)]);
  const wheel = (W) => ({ tyre: tyre(W), face: faces(W), stripe: stripe(W) });
  SHAPE.wheel = { front: wheel(0.3), rear: wheel(0.4) };
  // (all three in one, for the fleet)
  for (const k of ['front', 'rear']) { const w = SHAPE.wheel[k]; w.all = merge([[w.tyre, RUBBER], [w.face, RIM], [w.stripe, STRIPE]]); }
  const flap = new THREE.BoxGeometry(0.24, 0.03, 1.0).translate(-0.12, 0, 0);
  flap.rotateZ(-0.55);
  SHAPE.flap = merge([[flap, CARBON]]);
  SHAPE.lightGeo = new THREE.BoxGeometry(0.03, 0.06, 0.14);
  SHAPE.shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  SHAPE.glowGeo = new THREE.ConeGeometry(0.09, 0.9, 8).rotateZ(Math.PI / 2).translate(-0.45, 0.42, 0);   // (from the exhaust back: it stretches from there)
  return SHAPE;
}

// ---- materials -------------------------------------------------------------------------------

// The livery, drawn on the body by its own shader from where each point is on the car (no picture, so
// it is sharp at any distance): the car's colour, a second colour in one of four patterns, and bare
// carbon under it all. Every part says what it is (slot): paint, the second colour, helmet, black,
// carbon, the dark of an inlet, the visor; each its own colour, roughness, metal and clear coat.
// (the varyings whole vec4s and vec3s, one to a line: some GPUs' drivers pack loose floats among them wrongly)
const BODY_VARY = `
  varying vec4 vCarA;
  varying vec4 vCarB;
  varying vec3 vCarC;
  varying vec3 vCarD;
  varying vec2 vCarUv;`;
const BODY_VS_HEAD = `
  attribute float slot;
  attribute vec3 iMain;
  attribute vec3 iAccent;
  attribute vec3 iHelmet;
  attribute float iLivery;` + BODY_VARY;
const BODY_VS_MAIN = `
  vCarA = vec4(position, slot); vCarB = vec4(iMain, iLivery); vCarC = iAccent; vCarD = iHelmet; vCarUv = uv;`;
const BODY_FS_HEAD = BODY_VARY + `
  uniform sampler2D tCarbon;
  #define vObj vCarA.xyz
  #define vSlot vCarA.w
  #define vMain vCarB.rgb
  #define vLivery vCarB.w
  #define vAccent vCarC
  #define vHelmet vCarD
  float cR, cM, cC, cPx;
  vec3 cWeave;
  // (how much of the car a pixel covers, and the carbon's weave, are taken before any branch: inside one
  // a GPU may not know how a value changes from pixel to pixel)
  float edge(float d) { return smoothstep(-cPx, cPx, d); }
  vec3 weave() { return cWeave; }
  vec3 livery() {
    vec3 p = vObj;
    // where the paint stops and the carbon begins: low along the car, rising a little to the tail
    float cut = 0.255 + 0.03 * clamp(-p.x, 0.0, 2.5);
    float low = edge(cut - p.y) * (1.0 - edge(p.x - 2.45));
    float a;
    if (vLivery < 0.5) a = edge(0.075 - abs(p.z)) * edge(p.y - 0.33);                          // a stripe along the top
    else if (vLivery < 1.5) a = edge(p.x + 0.7 * p.y - 1.45);                                 // the front, cut on a slant
    else if (vLivery < 2.5) a = edge(0.05 - abs(p.y - 0.47 + 0.14 * (p.x - 0.4))) * edge(abs(p.z) - 0.18);   // a flash along the flanks
    else a = edge(-(p.x + 0.8 * p.y) - 0.55);                                                 // the tail
    vec3 c = mix(vMain, vAccent, a);
    // (a fine line of the second colour along the top of the carbon)
    c = mix(c, vAccent, edge(0.014 - abs(p.y - cut - 0.03)) * (1.0 - edge(p.x - 2.45)));
    c = mix(c, weave(), low);
    cR = mix(0.32, 0.5, low); cC = mix(1.0, 0.15, low); cM = mix(0.25, 0.1, low);
    return c;
  }`;
const BODY_FS_COLOR = `
  cR = 0.32; cM = 0.25; cC = 1.0;
  cPx = (length(dFdx(vObj)) + length(dFdy(vObj))) * 0.6 + 1e-4;
  cWeave = texture2D(tCarbon, vCarUv * 6.0).rgb;
  {
    int s = int(vSlot + 0.5);
    vec3 col;
    if (s == ${PAINT}) col = livery();
    else if (s == ${ACCENT}) col = vAccent;
    else if (s == ${HELMET}) { col = vHelmet; cR = 0.25; cM = 0.05; }
    else if (s == ${BLACK}) { col = vec3(0.0068, 0.0074, 0.0091); cR = 0.5; cM = 0.2; cC = 0.25; }
    else if (s == ${CARBON}) { col = weave(); cR = 0.5; cM = 0.1; cC = 0.15; }
    else if (s == ${INLET}) { col = vec3(0.0015); cR = 1.0; cM = 0.0; cC = 0.0; }
    else { col = vec3(0.0052, 0.0091, 0.0137); cR = 0.05; cM = 0.6; }
    diffuseColor.rgb = col;
  }`;
let _bodyMat = null;
function bodyMat() {
  if (_bodyMat) return _bodyMat;
  const m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.32, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tCarbon = { value: carbon() };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + BODY_VS_HEAD).replace('#include <begin_vertex>', '#include <begin_vertex>' + BODY_VS_MAIN);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>' + BODY_FS_HEAD)
      .replace('#include <color_fragment>', BODY_FS_COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = cR;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = cM;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n #ifdef USE_CLEARCOAT\n material.clearcoat *= cC;\n #endif');
  };
  m.customProgramCacheKey = () => 'cm-car-body';
  return (_bodyMat = m);
}
// The wheels: tyre, rim (sharp, or blurred by the speed it turns at), the compound's stripe.
let _wheelMat = null;
function wheelMat() {
  if (_wheelMat) return _wheelMat;
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tRim = { value: rim() }; sh.uniforms.tRimBlur = { value: rimBlur() };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n attribute float slot;\n attribute float iBlur;\n attribute float iHeat;\n attribute vec3 iStripe;\n varying vec4 vWheelA;\n varying vec4 vWheelB;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vWheelA = vec4(iStripe, iBlur); vWheelB = vec4(uv, slot, iHeat);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n uniform sampler2D tRim;\n uniform sampler2D tRimBlur;\n varying vec4 vWheelA;\n varying vec4 vWheelB;\n float cR, cM;')
      .replace('#include <color_fragment>', `cR = 0.88; cM = 0.0; {
        int s = int(vWheelB.z + 0.5);
        vec3 rimC = mix(texture2D(tRim, vWheelB.xy).rgb, texture2D(tRimBlur, vWheelB.xy).rgb, vWheelA.w);
        if (s == ${RUBBER}) diffuseColor.rgb = vec3(0.0116, 0.0123, 0.0137);
        else if (s == ${RIM}) { diffuseColor.rgb = rimC; cR = 0.35; cM = 0.7; }
        else { diffuseColor.rgb = vWheelA.rgb; cR = 0.6; }
      }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = cR;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = cM;')
      // (after dark: the brakes, red hot behind the rim)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vWheelB.w > 0.01 && int(vWheelB.z + 0.5) == ${RIM}) {
          float ring = length(vWheelB.xy - 0.5) * 2.0;
          totalEmissiveRadiance += mix(vec3(1.0, 0.04, 0.005), vec3(1.0, 0.17, 0.025), vWheelB.w) * vWheelB.w * vWheelB.w * 0.75 * smoothstep(0.28, 0.42, ring) * (1.0 - smoothstep(0.74, 0.9, ring));
        }`);
  };
  m.customProgramCacheKey = () => 'cm-car-wheel';
  return (_wheelMat = m);
}
// Numbers and logos: one picture for all the cars of a race (the fleet's), each car its own number in it.
const CELLS = 8;
function decalMat(map) {
  const m = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n attribute float kind;\n attribute vec2 iCell;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n vMapUv = uv / ${CELLS.toFixed(1)} + (kind > 0.5 ? iCell : vec2(0.0, ${((CELLS - 1) / CELLS).toFixed(4)}));`);
  };
  m.customProgramCacheKey = () => 'cm-car-decal';
  return m;
}

// the pieces the pit crews carry (pitcrew.js), as they were: separate materials
const shared = {};
function sharedMats() {
  if (shared.tyre) return shared;
  shared.tyre = new THREE.MeshStandardMaterial({ color: '#1b1c1f', roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
  shared.rim = new THREE.MeshStandardMaterial({ map: rim(), roughness: 0.35, metalness: 0.7 });
  return shared;
}
function accentOf(color) {
  const c = new THREE.Color(color), hsl = {};
  c.getHSL(hsl);
  return hsl.l > 0.55 ? '#16181c' : '#f4f4f4';
}

// ---- the model -------------------------------------------------------------------------------

// A car's places: where its body, wheels, flap… are. Draw it with a Fleet (or carShowpiece, on its own).
// livery: 0–3, which pattern the second colour is painted in (by default, from the number).
export function carModel({ color = '#ff3b3b', number = 1, sponsor = null, helmet = '#ffd23b', livery = null } = {}) {
  shape();
  const g = new THREE.Group();
  // the body leans with the ground under the wheels: roll first, then pitch, about the car's own axes
  const body = new THREE.Group();
  body.rotation.order = 'ZXY';
  g.add(body);
  // and on it, on its springs, the chassis: all of the car but its wheels and the dark under it
  const chassis = new THREE.Group();
  chassis.rotation.order = 'ZXY';
  body.add(chassis);
  const head = new THREE.Object3D();
  head.position.set(...NECK);
  head.rotation.order = 'YXZ';
  chassis.add(head);
  // DRS flap
  const flap = new THREE.Object3D();
  flap.position.set(-2.33, 0.97, 0);
  chassis.add(flap);
  // the rain light (blinks while the battery charges or boosts)
  const light = new THREE.Object3D();
  light.position.set(-2.62, 0.41, 0);
  chassis.add(light);
  // a glow at the exhaust for boost / overtake
  const glow = new THREE.Object3D();
  glow.position.x = -2.55;
  glow.visible = false;
  chassis.add(glow);
  // wheels (they lean with the car: on a slope all four stand on the ground)
  const wheels = [];
  for (const [x, z, front] of AXLES) {
    const pivot = new THREE.Group();
    pivot.position.set(x, WHEEL_R, z);
    const w = new THREE.Object3D();
    pivot.add(w);
    body.add(pivot);
    // (hub.material: the compound's colour on the stripe – setTyreColor, and the pit crew as a wheel goes on)
    wheels.push({ pivot, w, hub: { material: _stripeMat('#ffffff') }, front: !!front });
  }
  // the dark under the car, where the road sees little sky: under the floor, darkest under each tyre.
  // (The sun's own shadow is the light's doing and comes and goes with the quality; this stays.)
  const shadow = new THREE.Object3D();
  shadow.scale.set(CONTACT.long, 1, CONTACT.wide);
  shadow.position.y = 0.05;
  body.add(shadow);
  const n = Number.isInteger(number) ? number : 1;
  return {
    group: g, body, chassis, head, wheels, flap, glow, shadow, light, helm: null, spinA: 0, blink: 0, blur: 0, heat: 0, lightOn: false, glowColor: '#4fd8ff',
    spec: { color, number: n, sponsor, helmet, accent: accentOf(color), livery: livery ?? ((n * 7 + 3) % 4) },
  };
}

const CONTACT = { long: 7.0, wide: 3.3 };
let shadowM = null;
export function shadowMat() {
  if (shadowM) return shadowM;
  // (after nanoprix's client/car-shadow.js: how much of the sky each point of the road under the car is hidden from)
  const cols = 160, rows = 72, data = new Uint8Array(rows * cols * 4), { long, wide } = CONTACT;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const x = ((i + 0.5) / cols - 0.5) * long, z = ((j + 0.5) / rows - 0.5) * wide;
    const u = z / 0.82, v = (x - 0.05) / 2.8;
    let light = 1 - (0.47 * Math.exp(-1.65 * (u ** 4 + v ** 6)) + 0.2 * Math.exp(-1.15 * (u * u + v * v)));
    for (const [a, b, ww] of [[1.8, 0.8, 0.3], [1.8, -0.8, 0.3], [-1.75, 0.78, 0.4], [-1.75, -0.78, 0.4]]) {
      const d = ((z - b) / (0.51 * ww + 0.14)) ** 2 + ((x - a) / (0.42 * WHEEL_R + 0.2)) ** 2;
      light *= 1 - 0.69 * Math.exp(-1.4 * d) - 0.25 * Math.exp(-0.28 * d);
    }
    const edge = Math.min(long / 2 - Math.abs(x), wide / 2 - Math.abs(z)), k = (j * cols + i) * 4;
    data[k] = data[k + 1] = data[k + 2] = 255;
    data[k + 3] = Math.round(255 * (1 - light) * Math.min(1, edge / 0.5));
  }
  const t = new THREE.DataTexture(data, cols, rows);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  shadowM = new THREE.MeshBasicMaterial({ map: t, color: '#141522', transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 });
  return shadowM;
}

const _stripeMats = new Map();
const _stripeMat = (color) => {
  let m = _stripeMats.get(color);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0 }); _stripeMats.set(color, m); }
  return m;
};
// a wheel's shapes and materials, for the wheels the pit crews carry (pitcrew.js)
export function wheelParts(front) {
  const W = front ? shape().wheel.front : shape().wheel.rear, M = sharedMats();
  return { tyre: W.tyre, face: W.face, stripe: W.stripe, tyreMat: M.tyre, rimMat: M.rim, stripeMat: _stripeMat };
}
// the compound's colour on the tyre's sidewall stripe
export function setTyreColor(m, color) { const mm = _stripeMat(color); for (const w of m.wheels) w.hub.material = mm; }

// ---- every car of a race, drawn together ------------------------------------------------------

const _M = new THREE.Matrix4(), _I = new THREE.Matrix4(), _PV = new THREE.Matrix4(), _F = new THREE.Frustum(), _S = new THREE.Sphere(), _C = new THREE.Color();
const ZERO = new Float32Array(16);
// (drawn: it and all it hangs in are visible, and it hangs in the same tree as the fleet – one taken out is not)
let _root = null;
const shown = (o) => { for (; o; o = o.parent) { if (!o.visible) return false; if (!o.parent) return o === _root; } return false; };

export class Fleet {
  // parent: what the fleet's meshes hang in (the race's cars layer); shadows: whether the cars cast the sun's
  constructor(parent, { shadows = true } = {}) {
    shape();
    this.group = new THREE.Group();
    this.group.name = 'fleet';
    parent.add(this.group);
    this.shadows = shadows;
    this.models = [];
    this.night = 0;          // (0 day … 1: the tail lights shine then, and the brakes glow)
    this.cap = 0;
    this.meshes = null;
    // the numbers and the sponsor's logo (cell 0, top left), each in a cell of one picture
    const c = document.createElement('canvas');
    c.width = c.height = CELLS * 128;
    this.atlas = new THREE.CanvasTexture(c);
    this.atlas.colorSpace = THREE.SRGBColorSpace; this.atlas.anisotropy = 4;
    this.cells = new Map();
    this.sponsorKey = null;
    this.decal = decalMat(this.atlas);
    this.build(12);
  }
  // the meshes, room for `cap` cars
  build(cap) {
    this.drop();
    this.cap = cap;
    const geo = (base, inst) => {
      const g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
      for (const [k, n] of inst) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(cap * 4 * n), n).setUsage(THREE.DynamicDrawUsage));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
      return g;
    };
    const mesh = (g, m, n, { cast = false, colors = false, order = 0 } = {}) => {
      const o = new THREE.InstancedMesh(g, m, n);
      o.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (colors) o.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
      o.frustumCulled = false;   // (each car is left out by itself when it is out of sight: sync)
      o.castShadow = cast && this.shadows; o.receiveShadow = true;
      o.renderOrder = order;
      o.count = 0;
      o.userData.own = true;   // (the geometry is the fleet's: its shared parts are sent again when next needed)
      this.group.add(o);
      return o;
    };
    const S = SHAPE, look = [['iMain', 3], ['iAccent', 3], ['iHelmet', 3], ['iLivery', 1]];
    this.meshes = {
      body: mesh(geo(S.body, look), bodyMat(), cap, { cast: true }),
      head: mesh(geo(S.head, look), bodyMat(), cap, { cast: true }),
      flap: mesh(geo(S.flap, look), bodyMat(), cap, { cast: true }),
      front: mesh(geo(S.wheel.front.all, [['iStripe', 3], ['iBlur', 1], ['iHeat', 1]]), wheelMat(), cap * 2, { cast: true }),
      rear: mesh(geo(S.wheel.rear.all, [['iStripe', 3], ['iBlur', 1], ['iHeat', 1]]), wheelMat(), cap * 2, { cast: true }),
      decals: mesh(geo(S.decals, [['iCell', 2]]), this.decal, cap, { order: 1 }),
      light: mesh(S.lightGeo, lightMat(), cap, { colors: true }),
      glow: mesh(S.glowGeo, glowMat(), cap, { colors: true }),
      shadow: mesh(S.shadowGeo, shadowMat(), cap, { order: -1 }),
      tail: mesh(haloSheet(), tailMat(), cap, { order: 4 }),
    };
    // (the plain ones share the shape's own geometry: not the fleet's to throw away)
    for (const k of ['light', 'glow', 'shadow', 'tail']) this.meshes[k].userData.own = false;
  }
  drop() {
    if (!this.meshes) return;
    for (const o of Object.values(this.meshes)) {
      this.group.remove(o);
      if (o.userData.own) o.geometry.dispose();
      o.dispose();
    }
    this.meshes = null;
  }
  // a car's model (carModel) joins the race
  add(m) {
    if (this.models.length >= this.cap) { this.build(this.cap * 2); }
    this.models.push(m);
    const sp = m.spec;
    m.look = { main: new THREE.Color(sp.color), accent: new THREE.Color(sp.accent), helmet: new THREE.Color(sp.helmet), livery: sp.livery, cell: this.cellOf(sp.number) };
    this.paintSponsor(sp.sponsor);
    return m;
  }
  remove(m) { const i = this.models.indexOf(m); if (i >= 0) this.models.splice(i, 1); }
  // where in the picture a number is (drawn there the first time it is asked for)
  cellOf(n) {
    let k = this.cells.get(n);
    if (k == null) {
      k = 1 + this.cells.size;
      if (k >= CELLS * CELLS) k = 1 + (n % (CELLS * CELLS - 1));
      else this.cells.set(n, k);
      const cx = k % CELLS, cy = Math.floor(k / CELLS), g = this.atlas.image.getContext('2d');
      g.save();
      g.translate(cx * 128, cy * 128);
      g.clearRect(0, 0, 128, 128);
      g.font = '900 92px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round'; g.lineWidth = 11; g.strokeStyle = '#111111'; g.strokeText(String(n), 64, 70);
      g.fillStyle = '#ffffff'; g.fillText(String(n), 64, 70);
      g.restore();
      this.atlas.needsUpdate = true;
    }
    const cx = k % CELLS, cy = Math.floor(k / CELLS);
    return [cx / CELLS, 1 - (cy + 1) / CELLS];
  }
  paintSponsor(sp) {
    const key = JSON.stringify(sp || null);
    if (key === this.sponsorKey) return;
    this.sponsorKey = key;
    const g = this.atlas.image.getContext('2d');
    g.clearRect(0, 0, 128, 128);
    if (sp) drawLogo(g, sp, 64, 64, 54);
    this.atlas.needsUpdate = true;
  }
  // Every frame, once the cars are where they are to be drawn: each car's pieces into the meshes.
  // camera: the cars out of its sight are left out (null: none are, as for a headset); hide: one car
  // not to draw (the one whose mirrors are being drawn).
  sync(camera = null, hide = null) {
    const M = this.meshes;
    if (!M) return;
    this.group.updateWorldMatrix(true, false);
    _I.copy(this.group.matrixWorld).invert();
    for (_root = this.group; _root.parent;) _root = _root.parent;
    if (camera) { camera.updateMatrixWorld(); _PV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _F.setFromProjectionMatrix(_PV); }
    let nb = 0, nf = 0, nr = 0, ng = 0, ns = 0, nt = 0;
    const night = this.night;
    const put = (mesh, i, o) => { _M.multiplyMatrices(_I, o.matrixWorld); _M.toArray(mesh.instanceMatrix.array, i * 16); };
    const look = (mesh, i, L) => {
      const a = mesh.geometry.attributes;
      L.main.toArray(a.iMain.array, i * 3); L.accent.toArray(a.iAccent.array, i * 3); L.helmet.toArray(a.iHelmet.array, i * 3); a.iLivery.array[i] = L.livery;
    };
    for (const m of this.models) {
      if (m === hide || !shown(m.group)) continue;
      m.group.updateWorldMatrix(true, true);
      if (camera) {
        _S.center.setFromMatrixPosition(m.group.matrixWorld); _S.center.y += 0.5; _S.radius = 4.5;
        if (!_F.intersectsSphere(_S)) continue;
      }
      const L = m.look, i = nb++;
      put(M.body, i, m.chassis); look(M.body, i, L);
      put(M.head, i, m.head); look(M.head, i, L);
      put(M.flap, i, m.flap); look(M.flap, i, L);
      put(M.decals, i, m.chassis); M.decals.geometry.attributes.iCell.array.set(L.cell, i * 2);
      put(M.light, i, m.light); M.light.setColorAt(i, m.lightOn ? _C.set('#ff2a2a') : _C.set('#3a0d0d').lerp(_TAIL, night * 0.55));
      if (night > 0 && shown(m.light)) { put(M.tail, nt, m.light); nt++; }
      if (shown(m.glow)) { put(M.glow, ng, m.glow); M.glow.setColorAt(ng++, _C.set(m.glowColor)); }
      if (shown(m.shadow)) put(M.shadow, ns++, m.shadow);
      for (const w of m.wheels) {
        if (!shown(w.w)) continue;
        const mesh = w.front ? M.front : M.rear, j = w.front ? nf++ : nr++, a = mesh.geometry.attributes;
        put(mesh, j, w.w);
        w.hub.material.color.toArray(a.iStripe.array, j * 3); a.iBlur.array[j] = m.blur; a.iHeat.array[j] = m.heat * night * (w.front ? 1 : 0.7);
      }
    }
    const done = (mesh, n) => {
      mesh.count = n;
      mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, n * 16); mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      for (const a of Object.values(mesh.geometry.attributes)) if (a.isInstancedBufferAttribute) a.needsUpdate = true;
    };
    for (const k of ['body', 'head', 'flap', 'decals', 'light']) done(M[k], nb);
    done(M.front, nf); done(M.rear, nr); done(M.glow, ng); done(M.shadow, ns); done(M.tail, nt);
    M.tail.visible = nt > 0 || !this.warmed;
    // (nothing to draw: no draw at all)
    M.glow.visible = ng > 0;
    if (!this.warmed) { this.warmed = true; M.glow.visible = true; }   // (but made ready with the rest, the first time)
  }
  dispose() {
    this.drop();
    this.group.parent?.remove(this.group);
    this.atlas.dispose();
    this.decal.dispose();
    this.models = [];
  }
}
let _lightMat = null, _glowMat = null, _tailMat = null;
const _TAIL = new THREE.Color('#ff2a2a');
function tailMat() { return _tailMat || (_tailMat = haloMat('#ff1608', 0.85, 0.008)); }
function lightMat() { return _lightMat || (_lightMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })); }
function glowMat() { return _glowMat || (_glowMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false })); }

// One car drawn on its own (tools, the gallery): its model, with a fleet of one inside it. Call
// m.fleet.sync() again after changing it.
export function carShowpiece(opts) {
  const m = carModel(opts);
  m.fleet = new Fleet(m.group, { shadows: true });
  m.fleet.add(m);
  updateCar(m, { v: 0 }, 0);
  m.fleet.sync();
  return m;
}

// ---- moving the model ------------------------------------------------------------------------

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// a spring with a damper: st[k] moves towards `to` (its speed st[k + 'V']; stiffness w², damping 2ζw), in steps of no more than 1/120 s
function spring(st, k, to, dt, w, z) {
  const n = Math.min(12, Math.ceil(dt * 120)), h = dt / n;
  const kv = k + 'V';
  let x = st[k], v = st[kv];
  for (let i = 0; i < n; i++) { v += (w * w * (to - x) - 2 * z * w * v) * h; x += v * h; }
  st[k] = x; st[kv] = v;
}
const SPRING_W = 2 * Math.PI * 2.4, SPRING_Z = 0.5;

// move the model to a car's state: world position from the plot, yaw, roll
export function updateCar(m, car, dt, interp = null) {
  const s = interp || car;
  m.group.position.set(s.x || 0, s.h || 0, s.y || 0);
  m.group.rotation.y = -(s.yaw || 0);
  // sitting on the ground under its wheels (the sim works the angles out from the surface)
  m.body.rotation.x = car.roll || 0;
  m.body.rotation.z = car.pitch || 0;
  m.body.position.y = car.respawn > 0 ? Math.sin(car.respawn * 10) * 0.2 : 0;
  const v = car.v || 0;
  // On its springs: it rolls out of a corner, dives under the brakes, squats under power and sits down
  // at speed, and shakes over the kerbs and the grass. What pushes it is worked out from how the car is
  // seen to move, so a friend's car (whose forces the network does not carry) moves the same.
  // (stiff springs: a degree or two at the most the tyres can do)
  const st = m.st || (m.st = { roll: 0, rollV: 0, pitch: 0, pitchV: 0, lift: 0, liftV: 0, ay: 0, ax: 0, x: s.x, y: s.y, yaw: s.yaw, v });
  if (dt > 0) {
    const jump = Math.hypot((s.x || 0) - st.x, (s.y || 0) - st.y) > Math.max(8, Math.abs(v) * dt * 3);
    const turn = jump ? 0 : Math.atan2(Math.sin(s.yaw - st.yaw), Math.cos(s.yaw - st.yaw)) / dt;
    const ay = jump ? 0 : clamp(v * turn, -45, 45), ax = jump ? 0 : clamp((v - st.v) / dt, -55, 20);
    // (a frame's own differences waver: what the springs feel is smoothed a little)
    const k = Math.min(1, dt * 14);
    st.ay += (ay - st.ay) * k; st.ax += (ax - st.ax) * k;
    // (kerbs: a quick rattle; grass and sand: slower bumps – only where the car says what it is on)
    const rough = car.surface === 'kerb' ? 1 : car.surface === 'grass' || car.surface === 'sand' || car.surface === 'gravel' ? 0.6 : 0;
    if (rough && Math.abs(v) > 4 && !car.air) {
      const kick = rough * Math.min(1, Math.abs(v) / 40) * Math.sqrt(dt) * 60;
      st.liftV += (Math.random() - 0.5) * 0.06 * kick; st.rollV += (Math.random() - 0.5) * 0.12 * kick; st.pitchV += (Math.random() - 0.5) * 0.04 * kick;
    }
    spring(st, 'roll', st.ay * -0.0011, dt, SPRING_W, SPRING_Z);
    spring(st, 'pitch', st.ax * 0.0007, dt, SPRING_W, SPRING_Z);
    spring(st, 'lift', -Math.min(0.03, v * v * 3.5e-6), dt, SPRING_W * 1.3, SPRING_Z);
    st.roll = clamp(st.roll, -0.07, 0.07); st.pitch = clamp(st.pitch, -0.06, 0.06); st.lift = clamp(st.lift, -0.05, 0.05);
  }
  st.x = s.x || 0; st.y = s.y || 0; st.yaw = s.yaw || 0; st.v = v;
  m.chassis.rotation.x = st.roll;
  m.chassis.rotation.z = st.pitch;
  m.chassis.position.y = st.lift;
  // (the old names, for those who read them)
  m.lean = st.roll; m.dive = st.pitch;
  // the driver's head: pushed out in a corner, forward under the brakes, looking into the bend
  // (with the help that follows the line, the wheel only says where across the road to be: the front wheels
  // show the hand as well as what the help steers, so a press is seen the moment it is made)
  const steer = clamp((car.steer || 0) + (car.lane || 0) * 0.6, -1, 1);
  m.head.rotation.x = clamp(st.ay * -0.004, -0.2, 0.2);
  m.head.rotation.z = clamp(st.ax * 0.0025, -0.12, 0.05);
  m.head.rotation.y = -steer * 0.28;
  // the wheels turn; too fast for a frame to show the spokes, they blur
  m.spinA = (m.spinA + (v / WHEEL_R) * dt) % (Math.PI * 2);
  const arc = (Math.abs(v) / WHEEL_R) * Math.max(dt, 1 / 120);
  m.blur = clamp((arc - 0.25) / 0.6, 0, 1);
  // The single-track model gives the centre angle. At a common turn
  // centre the inner front wheel needs more lock than the outer one.
  const curvature = Math.tan(car.local && car.wheelAngle != null ? car.wheelAngle : steer * .35) / CAR.wheelbase;
  for (const w of m.wheels) {
    w.w.rotation.z = -m.spinA;
    w.pivot.rotation.y = w.front ? -Math.atan2(CAR.wheelbase * curvature, 1 - w.pivot.position.z * curvature) : 0;
  }
  // (the rear wing's flap: open with DRS, laid flat in straight mode)
  m.flap.rotation.z = Math.max(car.drs ? 0.5 : 0, (car.aero || 0) * 0.5);
  const boost = !!(car.boosting || (car.ot && car.ot.active));
  m.glow.visible = boost;
  if (boost) {
    m.glowColor = car.ot && car.ot.active ? '#ff5fd8' : '#4fd8ff';
    m.glow.scale.set(0.8 + Math.random() * 0.5, 1, 1);
  }
  // the rain light blinks while charging under braking, and while boosting
  m.blink += dt;
  // (the brakes warm up with how hard they work, and cool in a few seconds)
  m.heat = clamp(m.heat + ((car.brk || 0) * Math.min(1, Math.abs(v) / 45) * 1.5 - m.heat * 0.42 - 0.03) * dt, 0, 1);
  m.lightOn = (boost || car.brk > 0.3) && Math.floor(m.blink * 6) % 2 === 0;
  // blinking while being put back on the road
  m.group.visible = !(car.ghost > 0 && Math.floor(car.ghost * 8) % 2 === 0 && car.respawn <= 0) && !(car.respawn > 0.6);
}
