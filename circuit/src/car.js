// A modern open-wheel racing car, built from code: a lofted monocoque and
// nose, sidepods, engine cover with an airbox and fin, floor, multi-element
// front wing, rear wing with a DRS flap and beam wing, halo, mirrors,
// suspension arms, a driver's helmet, and wheels with shouldered tyres, rims
// and a compound stripe. Painted bodywork (clear-coated), carbon parts, the
// car's number and the circuit's sponsor as decals. No real team liveries.
//
// The car faces +x, 5.6 m long, wheels 0.36 m in radius. The shape is built
// once and shared by every car (merged by part, so a car is a handful of draw
// calls); only its materials differ. carModel() returns the same pieces as
// before ({ group, body, wheels, flap, glow, shadow, helm }) for updateCar().
import { THREE, mat, canvasTex, drawLogo } from './gfx.js?v=82a9994.12161149';
import { carbon, rim } from './textures.js?v=82a9994.12161149';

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
function loft(keys, seg = 22, sub = 5) {
  const st = densify(keys, sub);
  const pos = [], uv = [], ind = [];
  const ring = (s, j) => {
    const a = (j / seg) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), e = 2 / (s.n || 2.5);
    const yc = (s.yb + s.yt) / 2, hh = (s.yt - s.yb) / 2;
    return [s.x, yc + hh * Math.sign(sn) * Math.pow(Math.abs(sn), e), (s.zc || 0) + s.w * Math.sign(c) * Math.pow(Math.abs(c), e)];
  };
  st.forEach((s, i) => { for (let j = 0; j <= seg; j++) { pos.push(...ring(s, j)); uv.push(j / seg, i / (st.length - 1)); } });
  const R = seg + 1;
  for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * R + j, b = a + 1, c = a + R, d = c + 1;
    ind.push(a, c, b, b, c, d);
  }
  // end caps (own vertices, so the edge stays crisp)
  for (const [s, front] of [[st[0], false], [st[st.length - 1], true]]) {
    const base = pos.length / 3;
    pos.push(s.x, (s.yb + s.yt) / 2, s.zc || 0); uv.push(0.5, 0.5);
    for (let j = 0; j <= seg; j++) { pos.push(...ring(s, j)); uv.push(0.5, 0.5); }
    for (let j = 0; j < seg; j++) front ? ind.push(base, base + 2 + j, base + 1 + j) : ind.push(base, base + 1 + j, base + 2 + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ind);
  g.computeVertexNormals();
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
  g.computeVertexNormals();
  return g;
}

// merge geometries (position, normal, uv – uv made up where missing)
function merge(list) {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of parts) {
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

// ---- the shared shape, by part --------------------------------------------------------------

let SHAPE = null;
function shape() {
  if (SHAPE) return SHAPE;
  const P = { paint: [], accent: [], carbon: [], black: [], inlet: [], helmet: [], visor: [], number: [], sponsor: [] };

  // monocoque, nose and the tail
  P.paint.push(loft([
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
  ], 26));
  // engine cover and airbox (narrow, on top)
  P.paint.push(loft([
    { x: -0.1, w: 0.14, yb: 0.58, yt: 0.99, n: 2.6 },
    { x: -0.25, w: 0.17, yb: 0.5, yt: 1.0, n: 2.6 },
    { x: -0.55, w: 0.165, yb: 0.5, yt: 1.0, n: 2.6 },
    { x: -1.05, w: 0.13, yb: 0.48, yt: 0.86, n: 2.4 },
    { x: -1.6, w: 0.09, yb: 0.44, yt: 0.68, n: 2.2 },
    { x: -2.15, w: 0.05, yb: 0.38, yt: 0.5, n: 2 },
  ], 20));
  P.inlet.push(new THREE.CircleGeometry(1, 20).scale(0.1, 0.08, 1).rotateY(Math.PI / 2).translate(-0.097, 0.87, 0));
  // sidepods with their inlets
  const pod = loft([
    { x: 1.05, zc: 0.6, w: 0.19, yb: 0.15, yt: 0.5, n: 3.2 },
    { x: 0.75, zc: 0.63, w: 0.27, yb: 0.12, yt: 0.56, n: 3.6 },
    { x: 0.05, zc: 0.62, w: 0.27, yb: 0.12, yt: 0.55, n: 3.4 },
    { x: -0.7, zc: 0.54, w: 0.22, yb: 0.12, yt: 0.44, n: 3 },
    { x: -1.35, zc: 0.4, w: 0.14, yb: 0.14, yt: 0.33, n: 2.6 },
    { x: -1.85, zc: 0.28, w: 0.07, yb: 0.16, yt: 0.25, n: 2.2 },
  ], 20);
  P.paint.push(pod, mirrorZ(pod));
  for (const s of [-1, 1]) P.inlet.push(new THREE.CircleGeometry(1, 16).scale(0.13, 0.15, 1).rotateY(Math.PI / 2).translate(1.06, 0.33, s * 0.61));
  // cockpit opening, headrest
  P.black.push(loft([
    { x: 0.78, w: 0.18, yb: 0.6, yt: 0.645, n: 2.2 },
    { x: 0.45, w: 0.27, yb: 0.6, yt: 0.645, n: 3 },
    { x: 0.0, w: 0.26, yb: 0.6, yt: 0.645, n: 3 },
    { x: -0.12, w: 0.2, yb: 0.6, yt: 0.645, n: 2.5 },
  ], 18, 4));
  // floor with its edges, and the diffuser
  P.carbon.push(plate([[1.3, 0.42], [1.0, 0.86], [-1.5, 0.9], [-1.95, 0.68], [-2.15, 0.42], [-2.15, -0.42], [-1.95, -0.68], [-1.5, -0.9], [1.0, -0.86], [1.3, -0.42]], 0.03, 0.05));
  for (const s of [-1, 1]) P.carbon.push(fin([[1.0, 0.05], [-1.5, 0.05], [-1.5, 0.13], [1.0, 0.1]], 0.02, s * 0.88));
  P.carbon.push(wing(0.45, 1.0, 0.03, -2.3, 0.15, -0.3));
  // front wing: main plane (painted), two flaps, endplates
  P.paint.push(wing(0.4, 1.95, 0.028, 2.78, 0.09, -0.06));
  for (const s of [-1, 1]) {
    P.carbon.push(wing(0.24, 0.72, 0.022, 2.56, 0.15, -0.3, s * 0.6));
    P.carbon.push(wing(0.17, 0.72, 0.02, 2.42, 0.22, -0.52, s * 0.6));
    P.accent.push(fin([[2.95, 0.04], [2.35, 0.04], [2.3, 0.3], [2.55, 0.33], [2.95, 0.15]], 0.02, s * 0.99));
  }
  // rear wing: endplates, main plane, beam wing, the pylon
  for (const s of [-1, 1]) P.accent.push(fin([[-2.08, 0.42], [-2.78, 0.42], [-2.8, 1.02], [-2.18, 1.02], [-2.08, 0.75]], 0.022, s * 0.51));
  P.carbon.push(wing(0.34, 1.0, 0.04, -2.5, 0.86, -0.12));
  P.carbon.push(wing(0.26, 0.9, 0.03, -2.42, 0.46, -0.18));
  P.carbon.push(fin([[-2.25, 0.36], [-2.6, 0.36], [-2.6, 0.84], [-2.4, 0.84]], 0.03));
  // shark fin
  P.paint.push(fin([[-0.55, 0.99], [-2.2, 0.97], [-2.2, 0.62], [-1.6, 0.68], [-1.0, 0.84]], 0.014));
  // halo with its pylon
  const halo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    [-0.3, 0.62, 0.36], [-0.08, 0.88, 0.34], [0.32, 0.93, 0.22], [0.5, 0.93, 0], [0.32, 0.93, -0.22], [-0.08, 0.88, -0.34], [-0.3, 0.62, -0.36],
  ].map((p) => new THREE.Vector3(...p))), 30, 0.028, 8);
  P.black.push(halo, rod([0.5, 0.93, 0], [0.76, 0.6, 0], 0.03));
  // mirrors on stalks
  for (const s of [-1, 1]) {
    // (their glass is put on for the car one drives: mirror.js)
    // (out beyond the halo, where the driver sees them past it)
    P.paint.push(new THREE.BoxGeometry(0.07, 0.095, 0.19).translate(0.66, 0.8, s * 0.72));
    P.black.push(rod([0.66, 0.765, s * 0.66], [0.72, 0.58, s * 0.36], 0.012));
  }
  // suspension arms (front and rear, both sides)
  for (const s of [-1, 1]) {
    for (const [ax, w] of [[1.8, 0.8], [-1.75, 0.78]]) {
      const hub = w - 0.12;
      P.carbon.push(rod([ax + 0.25, 0.42, s * 0.25], [ax, 0.44, s * hub]), rod([ax - 0.25, 0.42, s * 0.28], [ax, 0.44, s * hub]));
      P.carbon.push(rod([ax + 0.25, 0.2, s * 0.22], [ax, 0.24, s * hub]), rod([ax - 0.3, 0.2, s * 0.26], [ax, 0.24, s * hub]));
      P.carbon.push(rod([ax - 0.05, 0.25, s * (hub - 0.05)], [ax - 0.25, 0.55, s * 0.22], 0.014));
    }
  }
  // T-camera
  P.black.push(new THREE.BoxGeometry(0.12, 0.05, 0.1).translate(-0.3, 1.03, 0));
  // the driver: helmet and visor
  P.helmet.push(new THREE.SphereGeometry(0.135, 18, 12).translate(0.14, 0.76, 0));
  P.visor.push(new THREE.SphereGeometry(0.137, 18, 6, Math.PI - 0.8, 1.6, 1.25, 0.42).translate(0.14, 0.76, 0));
  // decals: number on the nose and the fin, sponsor on the pods and endplates
  const nose = new THREE.PlaneGeometry(0.34, 0.34).rotateX(-Math.PI / 2).rotateZ(-0.17).translate(2.0, 0.478, 0);
  P.number.push(nose);
  for (const s of [-1, 1]) {
    const f = new THREE.PlaneGeometry(0.42, 0.26); if (s < 0) f.rotateY(Math.PI); f.translate(-1.35, 0.8, s * 0.009);
    P.number.push(f);
    const p = new THREE.PlaneGeometry(0.42, 0.24); if (s < 0) p.rotateY(Math.PI); p.translate(0.25, 0.37, s * 0.893);
    P.sponsor.push(p);
    const e = new THREE.PlaneGeometry(0.42, 0.36); if (s < 0) e.rotateY(Math.PI); e.translate(-2.45, 0.73, s * 0.523);
    P.sponsor.push(e);
  }
  SHAPE = {};
  for (const [k, list] of Object.entries(P)) if (list.length) SHAPE[k] = merge(list);

  // wheels: a shouldered tyre, rim faces, the compound stripe
  const tyre = (W) => {
    const pr = [[0.235, -W / 2], [0.33, -W / 2], [0.352, -W / 2 + 0.025], [WHEEL_R, -W / 2 + 0.06], [WHEEL_R, W / 2 - 0.06], [0.352, W / 2 - 0.025], [0.33, W / 2], [0.235, W / 2]];
    return new THREE.LatheGeometry(pr.map(([r, y]) => new THREE.Vector2(r, y)), 24).rotateX(Math.PI / 2);
  };
  const faces = (W) => merge([new THREE.CircleGeometry(0.235, 20).translate(0, 0, W / 2 - 0.03), new THREE.CircleGeometry(0.235, 20).rotateY(Math.PI).translate(0, 0, -W / 2 + 0.03)]);
  const stripe = (W) => merge([new THREE.RingGeometry(0.27, 0.292, 24).translate(0, 0, W / 2 + 0.002), new THREE.RingGeometry(0.27, 0.292, 24).rotateY(Math.PI).translate(0, 0, -W / 2 - 0.002)]);
  SHAPE.wheel = { front: { tyre: tyre(0.3), face: faces(0.3), stripe: stripe(0.3) }, rear: { tyre: tyre(0.4), face: faces(0.4), stripe: stripe(0.4) } };
  SHAPE.flap = new THREE.BoxGeometry(0.24, 0.03, 1.0).translate(-0.12, 0, 0);
  SHAPE.flap.rotateZ(-0.55);
  SHAPE.lightGeo = new THREE.BoxGeometry(0.03, 0.06, 0.14);
  SHAPE.shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  SHAPE.glowGeo = new THREE.ConeGeometry(0.09, 0.9, 8).rotateZ(Math.PI / 2).translate(-3.0, 0.42, 0);
  return SHAPE;
}

// ---- materials -------------------------------------------------------------------------------

const shared = {};
function sharedMats() {
  if (shared.carbon) return shared;
  shared.carbon = new THREE.MeshStandardMaterial({ map: carbon(), roughness: 0.42, metalness: 0.25 });
  shared.black = new THREE.MeshStandardMaterial({ color: '#141518', roughness: 0.5, metalness: 0.2 });
  shared.inlet = new THREE.MeshBasicMaterial({ color: '#050505' });
  shared.visor = new THREE.MeshPhysicalMaterial({ color: '#101820', roughness: 0.05, metalness: 0.6, clearcoat: 1 });
  shared.tyre = new THREE.MeshStandardMaterial({ color: '#1b1c1f', roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
  shared.rim = new THREE.MeshStandardMaterial({ map: rim(), roughness: 0.35, metalness: 0.7 });
  shared.light = new THREE.MeshBasicMaterial({ color: '#ff2a2a', toneMapped: false });
  shared.lightOff = new THREE.MeshStandardMaterial({ color: '#3a0d0d', roughness: 0.3 });
  return shared;
}
const paint = (color) => { const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06 }); m.userData.ownMat = true; return m; };
function accentOf(color) {
  const c = new THREE.Color(color), hsl = {};
  c.getHSL(hsl);
  return hsl.l > 0.55 ? '#16181c' : '#f4f4f4';
}

function numberTex(n, color) {
  return canvasTex(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; g.font = '900 96px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 10; g.strokeStyle = '#111111'; g.strokeText(String(n), w / 2, h / 2 + 6);
    g.fillText(String(n), w / 2, h / 2 + 6);
  });
}
const decalMat = (map, own = true) => {
  const m = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
  if (own) m.userData.ownMat = true;
  return m;
};
let _spKey = '', _spMat = null;
function sponsorMatOf(sponsor) {
  if (!sponsor) return null;
  const k = JSON.stringify(sponsor);
  if (k === _spKey && _spMat) return _spMat;
  if (_spMat) { _spMat.map?.dispose(); _spMat.dispose(); }
  _spKey = k;
  _spMat = decalMat(canvasTex(128, 128, (c) => drawLogo(c, sponsor, 64, 64, 54)), false);
  return _spMat;
}

// ---- the model -------------------------------------------------------------------------------

export function carModel({ color = '#ff3b3b', number = 1, sponsor = null, helmet = '#ffd23b' } = {}) {
  const S = shape(), M = sharedMats();
  const g = new THREE.Group();
  // the body leans with the ground under the wheels: roll first, then pitch, about the car's own axes
  const body = new THREE.Group();
  body.rotation.order = 'ZXY';
  g.add(body);
  const helmMat = new THREE.MeshPhysicalMaterial({ color: helmet, roughness: 0.25, clearcoat: 1 });
  helmMat.userData.ownMat = true;
  const mats = {
    paint: paint(color), accent: paint(accentOf(color)), carbon: M.carbon, black: M.black, inlet: M.inlet,
    helmet: helmMat, visor: M.visor,
    number: decalMat(numberTex(number, color), true),
    sponsor: sponsorMatOf(sponsor),
  };
  for (const [k, geo] of Object.entries(S)) {
    if (!geo.isBufferGeometry || !mats[k]) continue;
    const m = new THREE.Mesh(geo, mats[k]);
    m.castShadow = k !== 'number' && k !== 'sponsor' && k !== 'inlet';
    m.receiveShadow = true;
    if (k === 'number' || k === 'sponsor') m.renderOrder = 1;
    body.add(m);
  }
  // DRS flap
  const flap = new THREE.Mesh(S.flap, M.carbon);
  flap.position.set(-2.33, 0.97, 0);
  flap.castShadow = true;
  body.add(flap);
  // the rain light (blinks while the battery charges or boosts)
  const light = new THREE.Mesh(S.lightGeo, M.lightOff);
  light.position.set(-2.62, 0.41, 0);
  body.add(light);
  // wheels
  const wheels = [];
  for (const [x, z, front] of [[1.8, 0.8, 1], [1.8, -0.8, 1], [-1.75, 0.78, 0], [-1.75, -0.78, 0]]) {
    const W = front ? S.wheel.front : S.wheel.rear;
    const pivot = new THREE.Group();
    pivot.position.set(x, WHEEL_R, z);
    const w = new THREE.Mesh(W.tyre, M.tyre);
    w.castShadow = true; w.receiveShadow = true;
    w.add(new THREE.Mesh(W.face, M.rim));
    const hub = new THREE.Mesh(W.stripe, mat('#ffffff'));
    w.add(hub);
    pivot.add(w);
    body.add(pivot); // (the wheels lean with the car: on a slope all four stand on the ground)
    wheels.push({ pivot, w, hub, front: !!front });
  }
  // the dark under the car, where the road sees little sky: under the floor, darkest under each tyre.
  // (The sun's own shadow is the light's doing and comes and goes with the quality; this stays.)
  const shadow = new THREE.Mesh(S.shadowGeo, shadowMat());
  shadow.scale.set(CONTACT.long, 1, CONTACT.wide);
  shadow.position.y = 0.05;
  shadow.renderOrder = -1;
  body.add(shadow);
  // a glow at the exhaust for boost / overtake
  const glowMat = new THREE.MeshBasicMaterial({ color: '#4fd8ff', transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false });
  glowMat.userData.ownMat = true;
  const glow = new THREE.Mesh(S.glowGeo, glowMat);
  glow.visible = false;
  body.add(glow);
  return { group: g, body, wheels, flap, glow, shadow, light, helm: null, spinA: 0, blink: 0 };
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
  if (!m) { m = mat(color, { roughness: 0.6 }); _stripeMats.set(color, m); }
  return m;
};
// a wheel's shapes and materials, for the wheels the pit crews carry (pitcrew.js)
export function wheelParts(front) {
  const W = front ? shape().wheel.front : shape().wheel.rear, M = sharedMats();
  return { tyre: W.tyre, face: W.face, stripe: W.stripe, tyreMat: M.tyre, rimMat: M.rim, stripeMat: _stripeMat };
}
// the compound's colour on the tyre's sidewall stripe
export function setTyreColor(m, color) { const mm = mat(color, { roughness: 0.6 }); for (const w of m.wheels) w.hub.material = mm; }

// move the model to a car's state: world position from the plot, yaw, roll
export function updateCar(m, car, dt, interp = null) {
  const s = interp || car;
  m.group.position.set(s.x, s.h || 0, s.y);
  m.group.rotation.y = -s.yaw;
  // sitting on the ground under its wheels (the sim works the angles out from the surface)
  // and moving on its springs: it rolls out of a corner, dives under the brakes, squats under power
  // (stiff springs: a degree or two at the most the tyres can do)
  const k = Math.min(1, dt * 10);
  m.lean = (m.lean || 0) + (Math.max(-45, Math.min(45, car.ay || 0)) * -0.0011 - (m.lean || 0)) * k;
  m.dive = (m.dive || 0) + (Math.max(-55, Math.min(20, car.ax || 0)) * 0.0007 - (m.dive || 0)) * k;
  m.body.rotation.x = (car.roll || 0) + m.lean;
  m.body.rotation.z = (car.pitch || 0) + m.dive;
  m.body.position.y = car.respawn > 0 ? Math.sin(car.respawn * 10) * 0.2 : 0;
  const v = car.v || 0;
  m.spinA += (v / WHEEL_R) * dt;
  // (with the help that follows the line, the wheel only says where across the road to be: the front wheels
  // show the hand as well as what the help steers, so a press is seen the moment it is made)
  const shown = Math.max(-1, Math.min(1, (car.steer || 0) + (car.lane || 0) * 0.6));
  for (const w of m.wheels) {
    w.w.rotation.z = -m.spinA;
    w.pivot.rotation.y = w.front ? -shown * 0.35 : 0;
  }
  // (the rear wing's flap: open with DRS, laid flat in straight mode)
  m.flap.rotation.z = Math.max(car.drs ? 0.5 : 0, (car.aero || 0) * 0.5);
  const boost = !!(car.boosting || (car.ot && car.ot.active));
  m.glow.visible = boost;
  if (boost) {
    m.glow.material.color.set(car.ot && car.ot.active ? '#ff5fd8' : '#4fd8ff');
    m.glow.scale.set(0.8 + Math.random() * 0.5, 1, 1);
  }
  // the rain light blinks while charging under braking, and while boosting
  m.blink += dt;
  const on = (boost || car.brk > 0.3) && Math.floor(m.blink * 6) % 2 === 0;
  m.light.material = on ? sharedMats().light : sharedMats().lightOff;
  // blinking while being put back on the road
  m.group.visible = !(car.ghost > 0 && Math.floor(car.ghost * 8) % 2 === 0 && car.respawn <= 0) && !(car.respawn > 0.6);
}
