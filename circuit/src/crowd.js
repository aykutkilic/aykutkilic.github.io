// The spectators: people behind the fences on the outside of the corners and along the start
// straight, some with a flag, umbrellas up in the rain. They hop, and throw their arms up, as the
// player's car comes by. Race only. (After nanoprix's client/crowd.js: one small figure drawn many
// times over, moved in the shader. The flags are plain colours.)
import { THREE } from './gfx.js?v=f37d0e4.12142343';
import { groundH, waterAt } from './terrain.js?v=f37d0e4.12142343';
import { nearest, isSpan, HALF, STEP } from './track.js?v=f37d0e4.12142343';
import { STAND } from './sim.js?v=f37d0e4.12142343';

const SHIRT = ['#e0343a', '#f2b705', '#2a55c4', '#f2f2ee', '#22252b', '#2f9f5b', '#e0559b', '#6fb1d8', '#e87722', '#8a57b8', '#f5d76e', '#1aa7a1'].map((c) => new THREE.Color(c));
const BROLLY = ['#22252b', '#e0343a', '#2a55c4', '#f2b705', '#2f9f5b', '#e0559b'].map((c) => new THREE.Color(c));

function rand(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// one person, 1.75 m, in few triangles. part: 0 body (the shirt's colour), 1 head, 2 legs, 3 and 4 the arms (made raised)
let person = null;
function personGeometry() {
  if (person) return person;
  const pos = [], nor = [], part = [];
  const add = (g, p) => { const q = g.index ? g.toNonIndexed() : g; pos.push(...q.attributes.position.array); nor.push(...q.attributes.normal.array); for (let k = 0; k < q.attributes.position.count; k++) part.push(p); };
  add(new THREE.CylinderGeometry(0.2, 0.17, 0.7, 6, 1, true).translate(0, 0.35, 0), 2);
  add(new THREE.CylinderGeometry(0.2, 0.25, 0.68, 7, 1, false).translate(0, 1.02, 0), 0);
  add(new THREE.SphereGeometry(0.21, 7, 5).translate(0, 1.55, 0), 1);
  for (const s of [1, -1]) add(new THREE.CylinderGeometry(0.06, 0.075, 0.62, 4, 1, true).translate(0, 0.3, 0).rotateZ(-s * 0.5).translate(s * 0.27, 1.22, 0), s > 0 ? 3 : 4);
  person = new THREE.BufferGeometry();
  person.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  person.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  person.setAttribute('aP', new THREE.Float32BufferAttribute(part, 1));
  return person;
}

// Where they stand: [x, ground, z, turned, size, 0..1] each. Behind the fence of every barrier run
// (sim.js barrierRuns: the outside of the corners), three deep, and along both sides of the start
// straight; never in water, on a bridge, off the plot, on a building or beside another piece of road.
// On a tribune (sim.js: standsOf) they stand on its steps, row above row; the tribunes fill first (four in
// five of `max` at most) and those on the ground share what is left.
export function crowdSpots(circuit, T, terrain, runs, max = 600, stands = []) {
  if (!T) return [];
  const R = rand(7 + T.n), list = [], half = T.width / 2;
  // The steps: one place every 0.9 m along each row. The tribunes fill one after another (the one past the
  // start line first, then the one before it, then those at the corners), and where there are not people
  // enough to fill one, its lower rows first: a full stand and an empty one, not all of them a third full.
  const taken = new Set(), per = Math.max(1, Math.round(STEP / 0.9));
  const first = (s) => (s.roof ? (((s.idx[0] - T.start) % T.n + T.n) % T.n < T.n / 2 ? 0 : 1) : 2);
  let left = Math.round(max * (stands.length ? 0.8 : 0));
  for (const s of [...stands].sort((a, b) => first(a) - first(b))) {
    const places = (s.idx.length - 1) * s.rows * per, want = Math.min(left, Math.round(places * 0.9)), share = want / Math.max(1, places);
    left -= want;
    s.idx.forEach((i, k) => {
      taken.add(s.side + ':' + i);
      if (k === s.idx.length - 1) return;
      const j = s.idx[k + 1];
      for (let row = 0; row < s.rows; row++) for (let q = 0; q < per; q++) {
        const u = (q + 0.5 + (R() - 0.5) * 0.5) / per, lat = s.lat + (row + 0.55) * STAND.depth, turn = (R() - 0.5) * 0.5, size = 0.84 + R() * 0.2, seed = R();
        if (R() >= (share >= 0.9 ? 0.9 : share * (1.7 - 1.4 * row / Math.max(1, s.rows - 1)))) continue;
        const x = T.x[i] + (T.x[j] - T.x[i]) * u + (T.nx[i] + (T.nx[j] - T.nx[i]) * u) * s.side * lat, y = T.y[i] + (T.y[j] - T.y[i]) * u + (T.ny[i] + (T.ny[j] - T.ny[i]) * u) * s.side * lat;
        list.push([x, s.base[k] + (s.base[k + 1] - s.base[k]) * u + STAND.wall + row * STAND.rise, y, Math.atan2(-T.nx[i] * s.side, -T.ny[i] * s.side) + turn, size, seed]);
      }
    });
  }
  max = Math.max(0, max - list.length);
  const solid = circuit.props.filter((p) => !['bush', 'flowers', 'tree', 'pine', 'palm', 'cypress', 'acacia'].includes(p.t));
  const free = (x, y, i) => {
    if (Math.abs(x) > HALF - 4 || Math.abs(y) > HALF - 4 || waterAt(terrain, x, y) !== null) return false;
    for (const p of solid) { const px = (p.x + (p.x2 ?? p.x)) / 2, py = (p.y + (p.y2 ?? p.y)) / 2; if ((px - x) ** 2 + (py - y) ** 2 < (p.t === 'wall' ? 9 : 15 * 15 * (p.s || 1))) return false; }
    // (the road here is behind the fence; any other piece of road must be well away)
    const q = nearest(T, x, y);
    return q.d > half + 3 && (q.d > half + 16 || Math.abs(((q.i - i + T.n * 1.5) % T.n) - T.n / 2) < 30);
  };
  const put = (i, side, lat) => {
    const along = (R() - 0.5) * 3.6, x = T.x[i] + T.nx[i] * side * lat + T.tx[i] * along, y = T.y[i] + T.ny[i] * side * lat + T.ty[i] * along;
    if (!free(x, y, i)) return;
    const g = groundH(terrain, x, y);
    if (Math.abs(g - T.h[i]) > 3) return;      // (not down in a cutting or up a bank far from the road's own height)
    list.push([x, g, y, Math.atan2(-T.nx[i] * side, -T.ny[i] * side) + (R() - 0.5) * 0.7, 0.86 + R() * 0.26, R()]);
  };
  const want = [];
  for (const r of runs) for (const i of r.idx) { if (isSpan(T, i) || T.h[i] > 0.5 || taken.has(r.side + ':' + i)) continue; const bend = Math.min(1, Math.abs(T.k[i]) * 90); for (let row = 0; row < 3; row++) want.push([i, r.side, r.off + 2.4 + row * 1.25, 0.35 + bend * 0.5]); }
  // the start straight, both sides (but not in the pit lane)
  for (let o = -16; o <= 22; o++) { const i = (T.start + o + T.n) % T.n; if (T.h[i] > 0.5) continue; for (const side of [1, -1]) { if ((T.pit && side === T.pit.side) || taken.has(side + ':' + i)) continue; for (let row = 0; row < 3; row++) want.push([i, side, half + 7.5 + row * 1.25, 0.8]); } }
  const total = want.reduce((s, w) => s + w[3], 0), thin = Math.min(1, max / Math.max(1, total));
  for (const [i, side, lat, chance] of want) if (R() < chance * thin) put(i, side, lat);
  return list;
}

// the meshes for them, in a group; update(t, focus, rain, night) each frame
export function crowdMeshes(list) {
  const g = new THREE.Group(), u = { uT: { value: 0 }, uCar: { value: new THREE.Vector3(1e5, 0, 0) }, uNight: { value: 0 } };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aP; uniform float uT; uniform vec3 uCar; varying float vP; varying float vSeed; varying vec3 vAt;')
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position); vP = aP; vAt = position; {
        vec3 o = instanceMatrix[3].xyz; vSeed = fract(sin(dot(o.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float near = smoothstep(110.0, 16.0, distance(o.xz, uCar.xz)), ph = uT * (4.6 + vSeed * 3.2) + vSeed * 40.0, hop = abs(sin(ph)) * (0.03 + near * 0.3) * step(0.2, vSeed);
        if (aP > 2.5) { float sgn = aP < 3.5 ? 1.0 : -1.0, up = near * step(0.35, fract(vSeed * 7.0));
          transformed.y = mix(1.22 - (transformed.y - 1.22) * 0.85, transformed.y, 0.25 + 0.75 * up); transformed.x += sgn * sin(ph * 1.3) * 0.15 * up * smoothstep(1.1, 1.8, transformed.y); }
        transformed.y += hop; transformed.x += sin(ph * 0.5) * 0.03; }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying float vP; varying float vSeed; varying vec3 vAt;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 skin = mix(vec3(0.56, 0.36, 0.25), vec3(0.86, 0.66, 0.52), fract(vSeed * 5.0));
        if (vP > 0.5 && vP < 1.5) diffuseColor.rgb = (vAt.y > 1.64 || (vAt.z < -0.03 && vAt.y > 1.5)) ? mix(vec3(0.05, 0.035, 0.03), vec3(0.42, 0.26, 0.12), fract(vSeed * 13.0)) : skin;
        else if (vP > 1.5 && vP < 2.5) diffuseColor.rgb = mix(vec3(0.07, 0.08, 0.12), vec3(0.2, 0.26, 0.42), fract(vSeed * 11.0));
        else if (vP > 2.5) diffuseColor.rgb = mix(diffuseColor.rgb, skin, 0.35);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.7, 0.42) * uNight * 0.22;');
  };
  // in pieces, so that only those in sight are drawn
  const pieces = new Map();
  for (const p of list) { const k = `${Math.floor(p[0] / 120)},${Math.floor(p[2] / 120)}`; if (!pieces.has(k)) pieces.set(k, []); pieces.get(k).push(p); }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), V = (x, y, z) => new THREE.Vector3(x, y, z), flags = [], brollies = [];
  for (const L of pieces.values()) {
    const m = new THREE.InstancedMesh(personGeometry(), mat, L.length);
    L.forEach(([x, y, z, a, s, seed], k) => {
      M.compose(V(x, y, z), Q.setFromAxisAngle(UP, a), V(s, s, s)); m.setMatrixAt(k, M); m.setColorAt(k, SHIRT[Math.floor(seed * SHIRT.length)]);
      if (seed > 0.93) flags.push([x, y + 1.55 * s, z, a, seed]); else if (seed < 0.4) brollies.push([x, y + 1.95 * s, z, seed]);
    });
    m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere(); m.boundingSphere.radius += 3;
    g.add(m);
  }
  const inst = (geo, mt, L, f) => { const m = new THREE.InstancedMesh(geo, mt, Math.max(1, L.length)); m.count = L.length; L.forEach((o, k) => f(m, o, k)); m.frustumCulled = false; g.add(m); return m; };
  const fm = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 });
  fm.onBeforeCompile = (s) => {
    s.uniforms.uT = u.uT;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;')
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position); { float k = instanceMatrix[3].x * 3.0 + instanceMatrix[3].z;
        transformed.z += sin(position.x * 3.0 - uT * 7.0 + k) * 0.2 * position.x * 0.55; float w = sin(uT * 3.2 + k) * 0.35; transformed.xy = mat2(cos(w), sin(w), -sin(w), cos(w)) * transformed.xy; }`);
  };
  const poleMat = new THREE.MeshStandardMaterial({ color: '#8a6a44' });
  const brollyMat = new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide, flatShading: true });
  inst(new THREE.PlaneGeometry(1.8, 1.2, 8, 1).translate(0.95, 1.2, 0), fm, flags, (m, [x, y, z, a, seed], k) => { M.compose(V(x, y, z), Q.setFromAxisAngle(UP, a), V(1, 1, 1)); m.setMatrixAt(k, M); m.setColorAt(k, SHIRT[Math.floor(seed * 173) % SHIRT.length]); });
  inst(new THREE.CylinderGeometry(0.03, 0.03, 2, 4).translate(0, 0.85, 0), poleMat, flags, (m, [x, y, z], k) => m.setMatrixAt(k, M.makeTranslation(x, y, z)));
  const brolly = inst(new THREE.SphereGeometry(0.75, 8, 3, 0, 6.2832, 0, 1.25), brollyMat, brollies,
    (m, [x, y, z, s], k) => { M.makeTranslation(x, y - 0.5, z); m.setMatrixAt(k, M); m.setColorAt(k, BROLLY[Math.floor(s * 97) % BROLLY.length]); });
  brolly.visible = false;
  g.userData.count = list.length;
  g.userData.update = (t, focus, rain, night) => {
    u.uT.value = t % 1000; u.uNight.value = night; brolly.visible = rain;
    if (focus) u.uCar.value.set(focus.x, 0, focus.y);
  };
  g.userData.dispose = () => { g.traverse((o) => { if (o.isInstancedMesh) { if (o.geometry !== person) o.geometry.dispose(); o.dispose(); } }); mat.dispose(); fm.dispose(); poleMat.dispose(); brollyMat.dispose(); };
  return g;
}
