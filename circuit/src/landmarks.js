// Landmarks, built from simple shapes – caricatures, big and bright, the way
// a child would draw them. Each builder returns a group standing on y = 0,
// centred, about LANDMARK_R (28 m) across unless it is a bridge or a
// mountain. landmark(id) gives a fresh group (outlined).
import { THREE, box, cyl, cone, sphere, dome, torus, group, at, mat, facade, outlineAll, mergeByMaterial } from './gfx.js?v=86109f1.12311430';

const W = '#ffffff', CREAM = '#f3e6c4', STONE = '#d9c9a3', GREY = '#9aa3ad', DARK = '#3b3f4a', RED = '#e04848', GOLD = '#ffcc33', GREEN = '#4caf50', BLUE = '#4f8de0', BROWN = '#8b5a3c', COPPER = '#5fb8a0', ROSE = '#f2a7a0';

function lattice(h, r0, r1, color, legs = 4) {
  // a tapering tower of legs leaning in, with rings (Eiffel, Tokyo Tower)
  const g = group();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < legs; i++) {
    const a = (i / legs) * Math.PI * 2 + Math.PI / 4;
    const base = new THREE.Vector3(Math.cos(a) * r0, 0, Math.sin(a) * r0);
    const top = new THREE.Vector3(Math.cos(a) * r1, h, Math.sin(a) * r1);
    const d = top.clone().sub(base), len = d.length();
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.8, len, 6).translate(0, len / 2, 0), mat(color));
    leg.position.copy(base);
    leg.quaternion.setFromUnitVectors(up, d.normalize());
    g.add(leg);
  }
  for (const f of [0.35, 0.7]) {
    const r = r0 + (r1 - r0) * f;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r * Math.SQRT2 * 0.72, 0.6, 4, 4), mat(color));
    ring.rotation.x = Math.PI / 2; ring.position.y = h * f;
    g.add(ring);
  }
  return g;
}

function columns(n, w, d, h, color, r = 1) {
  const g = group();
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (w / (n - 1)) * i;
    g.add(cyl(r, r, h, color, 8, x, 0, d / 2), cyl(r, r, h, color, 8, x, 0, -d / 2));
  }
  return g;
}

function suspension(len, towerH, color, deck = '#c9c9c9') {
  const g = group(box(len, 1.5, 14, deck, 0, 9, 0));
  for (const s of [-1, 1]) {
    const x = s * len * 0.3;
    g.add(box(3, towerH, 3, color, x, 0, 6), box(3, towerH, 3, color, x, 0, -6), box(3, 3, 15, color, x, towerH - 3, 0));
  }
  // cables as thin arcs
  for (const z of [6, -6]) {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, x = (t - 0.5) * len;
      const tx = len * 0.3;
      let y;
      if (Math.abs(x) <= tx) y = 10.5 + (towerH - 11) * (x / tx) ** 2;
      else y = towerH - 1 - (towerH - 11) * ((Math.abs(x) - tx) / (len / 2 - tx));
      pts.push(new THREE.Vector3(x, y, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.5, 5), mat(color)));
  }
  return g;
}

function skyscraper(w, h, color, top = null) {
  const g = group(box(w, h, w, facade(color)));
  for (let y = 6, f = 0; y < h - 3; y += 6, f++) g.add(box(w + 0.4, 0.8, w + 0.4, f % 4 === 2 ? '#bfe4fe' : '#bfe4ff', 0, y, 0));
  if (top) g.add(top);
  return g;
}

function mosque(scale = 1) {
  const g = group(box(30, 12, 30, CREAM), dome(13, GREY, 0, 12, 0));
  for (const [x, z] of [[-11, -11], [11, -11], [-11, 11], [11, 11]]) g.add(dome(4.5, GREY, x, 12, z));
  for (const [x, z] of [[-19, -19], [19, -19], [-19, 19], [19, 19]]) g.add(cyl(1.5, 1.8, 34, CREAM, 8, x, 0, z), cone(1.9, 7, GREY, 8, x, 34, z), torus(2, 0.5, CREAM, x, 24, z));
  g.scale.setScalar(scale);
  return g;
}

function onionTower(x, z, h, color, bulb) {
  return group(cyl(3, 3.4, h, color, 10, x, 0, z), sphere(4.6, bulb, x, h + 2.5, z), cone(1.2, 5, GOLD, 8, x, h + 6, z));
}

function palm(x, z, h = 12) {
  const g = group();
  const trunk = cyl(0.6, 0.9, h, BROWN, 6, x, 0, z);
  trunk.rotation.z = 0.08;
  g.add(trunk);
  for (let i = 0; i < 6; i++) {
    const leaf = box(1.2, 0.4, 7, GREEN);
    leaf.position.set(x, h, z);
    leaf.rotation.y = (i / 6) * Math.PI * 2;
    leaf.rotation.x = -0.5;
    leaf.geometry = leaf.geometry.clone().translate(0, 0, 3.5);
    g.add(leaf);
  }
  return g;
}

function boat(color, len = 14) {
  const hull = box(len, 3, len * 0.35, W);
  const g = group(hull, box(len * 0.45, 2.5, len * 0.25, color, -len * 0.05, 3, 0), box(len * 0.25, 2, len * 0.2, '#bfe4ff', -len * 0.05, 5.5, 0));
  return g;
}

const B = {
  // ---- Türkiye
  galata: () => group(cyl(8, 9, 34, STONE, 16), cyl(9.4, 9.4, 4, '#b8a47e', 16, 0, 34, 0), cone(9.5, 16, '#6b7f99', 16, 0, 38, 0), cone(1, 4, GOLD, 6, 0, 54, 0)),
  domes: () => mosque(1),
  clocktower: () => group(box(9, 30, 9, '#e8dcc0'), box(10, 4, 10, '#c9b48a', 0, 30, 0), cone(7.5, 9, RED, 4, 0, 34, 0), cyl(3.2, 3.2, 0.6, W, 16, 0, 22, 4.8)),
  tvtower: () => group(cyl(2.5, 4, 70, '#d0d6de', 12), sphere(8, '#e0e6ee', 0, 62, 0), cyl(0.6, 0.6, 22, RED, 6, 0, 70, 0)),
  tallTower: () => skyscraper(16, 70, '#7fb3d5', cone(6, 14, '#cfe8ff', 4, 0, 70, 0)),
  ringTower: () => {
    const g = group(box(12, 80, 12, '#9fb7c9'), box(12, 80, 12, '#9fb7c9'));
    g.children[0].position.x = -14; g.children[1].position.x = 14;
    const ring = torus(14, 3, '#9fb7c9', 0, 80, 0, Math.PI); g.add(ring);
    return g;
  },
  yachts: () => group(at(boat(BLUE), -10, 0, -8), at(boat(RED, 18), 8, 0, 6, 0.4), at(boat(GOLD, 11), -4, 0, 14, -0.3)),
  // ---- UK
  bigben: () => group(box(12, 50, 12, '#d6b56f'), box(13, 10, 13, '#c9a35a', 0, 50, 0), cyl(5, 5, 0.8, W, 20, 0, 55, 6.6), cone(9, 22, '#3c4f6b', 4, 0, 60, 0), box(40, 18, 14, '#d6b56f', -26, 0, 0)),
  wheel: () => {
    const g = group();
    const rim = torus(26, 1.2, W, 0, 30, 0); g.add(rim);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const spoke = box(0.5, 26, 0.5, '#dddddd', 0, 30, 0);
      spoke.rotation.z = a;
      g.add(spoke);
      g.add(sphere(2.2, [RED, BLUE, GOLD, GREEN][i % 4], Math.cos(a) * 26, 30 + Math.sin(a) * 26, 0, 8));
    }
    const l1 = box(1.5, 32, 1.5, '#bbbbbb', -8, 0, 0); l1.rotation.z = -0.25;
    const l2 = box(1.5, 32, 1.5, '#bbbbbb', 8, 0, 0); l2.rotation.z = 0.25;
    g.add(l1, l2);
    return g;
  },
  towerBridge: () => {
    const g = group(box(70, 2, 12, BLUE, 0, 10, 0), box(30, 2, 6, BLUE, 0, 34, 0));
    for (const x of [-15, 15]) g.add(box(10, 36, 12, STONE, x, 0, 0), cone(5, 8, '#3c4f6b', 4, x - 3, 36, 4), cone(5, 8, '#3c4f6b', 4, x + 3, 36, -4), cone(6, 10, '#3c4f6b', 4, x, 36, 0));
    return g;
  },
  // ---- France / Italy / Spain / Portugal
  eiffel: () => {
    const c = '#8a6f52';
    const g = group(lattice(40, 22, 9, c), box(26, 3, 26, c, 0, 26, 0), box(16, 2.5, 16, c, 0, 48, 0));
    const mid = lattice(36, 8, 3.5, c); mid.position.y = 40; g.add(mid);
    g.add(cyl(1.6, 2.4, 30, c, 6, 0, 74, 0), cyl(0.5, 0.5, 10, c, 4, 0, 104, 0));
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { const a = torus(9, 1, c, x * 13, 4, z * 13, Math.PI); a.rotation.y = x * z > 0 ? Math.PI / 4 : -Math.PI / 4; g.add(a); }
    return g;
  },
  arch: () => group(box(10, 36, 14, CREAM, -12, 0, 0), box(10, 36, 14, CREAM, 12, 0, 0), box(34, 10, 14, CREAM, 0, 26, 0), torus(7, 2, '#e8d9b5', 0, 22, 0, Math.PI)),
  colosseum: () => {
    const g = group();
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 22, 40, 1, true, 0, Math.PI * 1.55).translate(0, 11, 0), mat('#d9b98c', { side: THREE.DoubleSide }));
    const low = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 14, 40, 1, true, Math.PI * 1.55, Math.PI * 0.45).translate(0, 7, 0), mat('#d9b98c', { side: THREE.DoubleSide }));
    g.add(wall, low);
    for (let y = 3; y < 20; y += 7) for (let i = 0; i < 26; i++) {
      const a = (i / 40) * Math.PI * 2;
      g.add(box(2.2, 4, 0.6, '#7a5d3a', Math.sin(a) * 28.3, y, Math.cos(a) * 28.3));
      g.children[g.children.length - 1].rotation.y = a;
    }
    g.add(cyl(26, 26, 1, '#c9a46c', 30, 0, 0, 0));
    return g;
  },
  domeChurch: () => group(box(36, 18, 26, CREAM), cyl(10, 10, 10, CREAM, 16, 0, 18, 0), dome(10, COPPER, 0, 28, 0), cyl(1.5, 1.5, 6, CREAM, 8, 0, 37, 0), cone(1.5, 4, GOLD, 6, 0, 43, 0), columns(6, 22, 26, 16, W, 1)),
  spires: () => {
    const g = group(box(40, 22, 24, '#d9c49a'));
    [[-14, 62], [-5, 76], [5, 76], [14, 62]].forEach(([x, h]) => {
      g.add(cyl(3, 4, h, '#cdb27f', 10, x, 0, 0), cone(3.4, 10, '#e8d4a8', 10, x, h, 0), sphere(1.8, [RED, GOLD, GREEN, BLUE][Math.abs(x) % 4], x, h + 10, 0, 8));
    });
    return g;
  },
  palace: () => group(box(60, 18, 20, CREAM), box(14, 26, 22, CREAM, 0, 0, 0), dome(6, '#5d7a94', 0, 26, 0), columns(8, 50, 21, 15, W, 0.9), box(60, 2, 21, '#c9b48a', 0, 18, 0)),
  belem: () => group(box(18, 24, 18, '#efe6d0'), box(12, 14, 12, '#efe6d0', 0, 24, 0), box(13, 2, 13, '#d9cfb5', 0, 38, 0), ...[[-8, -8], [8, -8], [-8, 8], [8, 8]].map(([x, z]) => group(cyl(1.6, 1.6, 4, '#efe6d0', 8, x, 24, z), dome(1.8, '#efe6d0', x, 28, z)))),
  // ---- Netherlands / Belgium / Nordics
  windmill: () => {
    const g = group(cyl(6, 9, 22, '#c94b3c', 8), cone(7, 8, DARK, 8, 0, 22, 0));
    const hub = group(); hub.position.set(0, 24, 8);
    for (let i = 0; i < 4; i++) { const b = box(4, 18, 0.6, W, 0, 0, 0); b.geometry = b.geometry.clone().translate(0, 1, 0); b.rotation.z = (i / 4) * Math.PI * 2; hub.add(b); }
    hub.userData.spin = 0.8;
    g.add(hub);
    return g;
  },
  canalHouses: () => {
    const g = group();
    const cols = ['#c94b3c', '#3c6fc9', '#f0b030', '#5aa05a', '#8b5a3c', '#e07b9c'];
    for (let i = 0; i < 6; i++) {
      const x = -25 + i * 10, h = 16 + (i % 3) * 4;
      g.add(box(9, h, 10, cols[i], x, 0, 0), cone(6.4, 6, cols[(i + 2) % 6], 4, x, h, 0));
      g.children[g.children.length - 1].rotation.y = Math.PI / 4;
    }
    return g;
  },
  atomium: () => {
    const g = group();
    const s = 18, pts = [];
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) pts.push([x * s * 0.6, 30 + y * s * 0.6, z * s * 0.6]);
    pts.push([0, 30, 0]);
    pts.forEach(([x, y, z]) => g.add(sphere(5, '#dfe6ee', x, y, z, 16)));
    for (const p of pts.slice(0, 8)) {
      const a = new THREE.Vector3(...p), b = new THREE.Vector3(0, 30, 0);
      const len = a.distanceTo(b);
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, len, 6), mat('#c9d2dc'));
      tube.position.copy(a).add(b).multiplyScalar(0.5);
      tube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      g.add(tube);
    }
    g.add(cyl(1.5, 1.5, 20, '#c9d2dc', 6, 0, 0, 0));
    return g;
  },
  castle: () => group(box(36, 16, 24, STONE), ...[[-18, -12], [18, -12], [-18, 12], [18, 12]].map(([x, z]) => group(cyl(5, 5, 26, STONE, 10, x, 0, z), cone(6, 10, RED, 10, x, 26, z))), box(10, 30, 10, STONE, 0, 0, 0), cone(7, 14, RED, 4, 0, 30, 0)),
  parliament: () => group(box(70, 16, 18, '#efe2c4'), cyl(9, 9, 10, '#efe2c4', 16, 0, 16, 0), dome(9, RED, 0, 26, 0), cone(2, 8, '#efe2c4', 6, 0, 34, 0), ...[-30, -18, 18, 30].map((x) => cone(2, 14, '#efe2c4', 6, x, 16, 0))),
  parthenon: () => group(box(40, 3, 22, '#efe6d6'), columns(8, 36, 18, 14, '#f6f0e4', 1.3).translateY(3), box(40, 3, 22, '#efe6d6', 0, 17, 0), (() => { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 13, 6, 3, 1).rotateZ(Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 1).translate(0, 22, 0), mat('#efe6d6')); r.scale.set(1, 1, 1.6); r.rotation.y = Math.PI / 2; return r; })(), group(...Array.from({ length: 5 }, (_, i) => box(48 - i * 3, 2, 6, '#c9b48a', 0, i * 2 - 10, 18)))),
  onion: () => group(box(24, 14, 24, '#c94b3c'), onionTower(0, 0, 26, '#c94b3c', GOLD), onionTower(-12, -12, 18, '#e8d9b5', '#3fae6a'), onionTower(12, -12, 18, '#e8d9b5', BLUE), onionTower(-12, 12, 18, '#e8d9b5', RED), onionTower(12, 12, 18, '#e8d9b5', '#ffd23b')),
  kremlin: () => group(box(60, 10, 4, '#b8423a', 0, 0, 10), ...[-28, 0, 28].map((x) => group(box(8, 26, 8, '#b8423a', x, 0, 10), cone(6, 12, '#2f7d4a', 4, x, 26, 10), sphere(1.4, RED, x, 39, 10)))),
  casino: () => group(box(40, 18, 22, '#f1e3c8'), dome(6, '#5d7a94', -14, 18, 0), dome(6, '#5d7a94', 14, 18, 0), box(14, 22, 10, '#f1e3c8', 0, 0, 8), box(30, 1, 24, GOLD, 0, 18, 0)),
  spire: () => group(cone(4, 110, '#c9d2dc', 8), cyl(5, 5, 2, '#9aa3ad', 8)),
  palaceTower: () => group(box(36, 20, 30, '#e8dcc0'), box(18, 70, 18, '#e8dcc0'), box(12, 20, 12, '#e8dcc0', 0, 70, 0), cone(6, 26, '#d4c4a0', 4, 0, 90, 0)),
  gate: () => group(box(46, 4, 12, '#e8dcc0', 0, 0, 0), ...[-20, -12, -4, 4, 12, 20].map((x) => box(2.6, 20, 8, '#efe6d0', x, 4, 0)), box(48, 6, 13, '#e8dcc0', 0, 24, 0), box(18, 4, 10, '#e8dcc0', 0, 30, 0), box(8, 5, 3, COPPER, 0, 34, 0), sphere(1.6, COPPER, 0, 40, 0, 8)),
  twinDomes: () => group(box(26, 22, 34, '#b8423a'), group(box(10, 50, 10, '#b8423a', -8, 0, -14), sphere(6, '#3f7d5a', -8, 54, -14)), group(box(10, 50, 10, '#b8423a', 8, 0, -14), sphere(6, '#3f7d5a', 8, 54, -14))),
  // ---- Middle East / Africa
  burj: () => {
    const g = group();
    [[18, 30], [14, 30], [11, 30], [8, 25], [6, 20], [4, 18], [2.5, 16]].reduce((y, [w, h]) => { g.add(cyl(w, w * 1.05, h, '#cfe3f2', 6, 0, y, 0)); return y + h; }, 0);
    g.add(cyl(0.4, 1.4, 30, '#cfe3f2', 6, 0, 169, 0));
    g.scale.setScalar(0.85);
    return g;
  },
  sailHotel: () => {
    const g = group();
    const sail = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 16, 80, 3, 1, false, 0, Math.PI).translate(0, 40, 0), mat('#f4f7fb', { side: THREE.DoubleSide }));
    sail.scale.z = 0.6;
    g.add(sail, box(3, 90, 3, '#d0d6de', 0, 0, -8), cyl(8, 8, 1.5, '#e04848', 16, 0, 60, -12));
    return g;
  },
  palms: () => group(palm(-10, -6, 14), palm(6, -10, 12), palm(10, 8, 15), palm(-6, 10, 11), palm(0, 0, 13)),
  acacias: () => group(...[[-12, -6], [8, -10], [10, 10], [-8, 12]].map(([x, z]) => group(cyl(0.8, 1.1, 8, BROWN, 6, x, 0, z), cyl(8, 6, 3, '#7a9a3a', 10, x, 8, z)))),
  pyramids: () => group(cone(30, 40, '#e8c47a', 4), at(cone(20, 26, '#e0b866', 4), -38, 0, 22), at(cone(14, 18, '#d8ae5c', 4), 34, 0, 28)),
  sphinx: () => group(box(10, 8, 30, '#d8ae5c', 0, 0, 0), box(8, 10, 8, '#d8ae5c', 0, 6, -14), box(10, 4, 3, '#2f6fb5', 0, 12, -15), box(12, 5, 6, '#d8ae5c', 0, 0, -20)),
  minaret: () => group(box(9, 46, 9, '#d9a066'), box(11, 3, 11, '#c08050', 0, 46, 0), box(5, 8, 5, '#d9a066', 0, 49, 0), sphere(1.6, GOLD, 0, 59, 0), box(30, 10, 30, '#e0b080', 16, 0, 0)),
  tableMountain: () => { const m = new THREE.Mesh(new THREE.CylinderGeometry(40, 70, 60, 9).translate(0, 30, 0), mat('#8c8f7a')); m.scale.z = 0.4; return group(m, box(80, 2, 20, W, 0, 60, 0)); },
  lighthouse: () => group(cyl(4, 6, 30, W, 12), cyl(4.2, 4.2, 5, RED, 12, 0, 10, 0), cyl(4.2, 4.2, 5, RED, 12, 0, 20, 0), cyl(3.5, 3.5, 5, '#ffef9a', 10, 0, 30, 0), cone(4.5, 5, RED, 10, 0, 35, 0)),
  // ---- Asia / Oceania
  tokyoTower: () => {
    const c = '#ff5a36';
    const g = group(lattice(50, 20, 6, c), box(16, 6, 16, W, 0, 40, 0));
    const top = lattice(40, 6, 1.5, c); top.position.y = 46; g.add(top);
    g.add(box(8, 3, 8, W, 0, 70, 0), cyl(0.5, 0.8, 16, c, 6, 0, 86, 0));
    return g;
  },
  fuji: () => group(cone(90, 70, '#7c8aa6', 24), cone(36, 28, W, 24, 0, 42, 0)),
  pagoda: () => {
    const g = group();
    for (let i = 0; i < 5; i++) { const s = 14 - i * 2; g.add(box(s, 6, s, '#c94b3c', 0, i * 8, 0)); const roof = cone(s * 0.95, 3, DARK, 4, 0, i * 8 + 6, 0); roof.rotation.y = Math.PI / 4; g.add(roof); }
    g.add(cyl(0.4, 0.4, 10, GOLD, 6, 0, 40, 0));
    return g;
  },
  castleJp: () => group(box(34, 8, 30, '#bfb7a8'), ...[0, 1, 2, 3].map((i) => group(box(24 - i * 5, 7, 20 - i * 4, W, 0, 8 + i * 9, 0), (() => { const r = cone((24 - i * 5) * 0.85, 4, '#3c6e6a', 4, 0, 15 + i * 9, 0); r.rotation.y = Math.PI / 4; return r; })()))),
  temple: () => group(box(40, 4, 26, '#c9b48a'), columns(6, 34, 20, 12, '#c94b3c', 1).translateY(4), box(44, 3, 30, '#3c6e6a', 0, 16, 0), (() => { const r = cone(26, 8, '#e8b030', 4, 0, 19, 0); r.rotation.y = Math.PI / 4; r.scale.z = 0.7; return r; })()),
  greatWall: () => {
    const g = group();
    for (let i = 0; i < 9; i++) { const x = -48 + i * 12, y = Math.sin(i * 0.8) * 4; g.add(box(12.5, 8, 6, '#a89c84', x, y, 0)); if (i % 3 === 0) g.add(box(8, 14, 8, '#a89c84', x, y, 0)); }
    return g;
  },
  pearlTower: () => group(cyl(2, 3, 90, '#d26fa4', 8), ...[[-6, -5], [6, -5], [0, 7]].map(([x, z]) => cyl(1.6, 2, 30, '#d26fa4', 6, x, 0, z)), sphere(11, '#ff5fa8', 0, 30, 0, 18), sphere(7, '#ff5fa8', 0, 70, 0, 16), sphere(3, '#ff5fa8', 0, 90, 0, 12), cyl(0.5, 0.8, 18, '#d0d6de', 6, 0, 92, 0)),
  skyline: () => group(skyscraper(14, 80, '#6a8cc2', cone(4, 18, '#cfe8ff', 4, 0, 80, 0)).translateX(-16), skyscraper(12, 60, '#8fb0d9').translateX(4).translateZ(10), skyscraper(16, 95, '#4f6f9f').translateX(14).translateZ(-8), skyscraper(10, 45, '#a3c2e6').translateX(-4).translateZ(-14)),
  junk: () => { const g = group(box(18, 3, 7, BROWN)); for (const x of [-4, 3]) { g.add(box(0.6, 16, 0.6, BROWN, x, 3, 0)); const s = box(0.3, 12, 9, '#d8573f', x + 1, 6, 0); g.add(s); } return g; },
  seoulTower: () => group(cone(16, 30, '#3f8f4a', 12), cyl(2.5, 3, 40, '#e0e6ee', 10, 0, 28, 0), cyl(8, 6, 8, '#e0e6ee', 12, 0, 62, 0), cyl(0.6, 0.6, 20, RED, 6, 0, 70, 0)),
  marinaTowers: () => group(...[-18, 0, 18].map((x) => box(12, 60, 16, '#c8d6e2', x, 0, 0)), (() => { const s = box(54, 4, 18, '#7fbf7f', 0, 60, 0); s.geometry = s.geometry.clone().translate(6, 0, 0); return s; })()),
  twinTowers: () => group(...[-12, 12].map((x) => group(cyl(7, 8, 70, '#c9d2dc', 8, x, 0, 0), cyl(5, 6, 14, '#c9d2dc', 8, x, 70, 0), cone(3, 16, '#e0e6ee', 8, x, 84, 0))), box(26, 3, 3, '#9aa3ad', 0, 40, 0)),
  stupa: () => group(box(30, 4, 30, W), cyl(12, 14, 8, W, 16, 0, 4, 0), sphere(11, GOLD, 0, 14, 0, 16), cone(4, 24, GOLD, 12, 0, 22, 0)),
  gateway: () => group(box(30, 26, 12, '#d9b98c'), box(12, 18, 13, '#7a5d3a', 0, 0, 0), ...[-12, 12].map((x) => group(cyl(2.5, 2.5, 8, '#d9b98c', 8, x, 26, 0), dome(3, '#d9b98c', x, 34, 0))), dome(6, '#d9b98c', 0, 26, 0)),
  tajDome: () => group(box(40, 4, 40, '#f4f1ea'), box(28, 22, 28, '#f7f4ee', 0, 4, 0), sphere(12, '#f7f4ee', 0, 34, 0, 18), cone(1.2, 8, GOLD, 6, 0, 45, 0), ...[[-18, -18], [18, -18], [-18, 18], [18, 18]].map(([x, z]) => group(cyl(1.6, 2, 34, '#f7f4ee', 8, x, 4, z), dome(2.2, '#f7f4ee', x, 38, z)))),
  indiaGate: () => group(box(10, 36, 10, '#d4a373', -12, 0, 0), box(10, 36, 10, '#d4a373', 12, 0, 0), box(34, 10, 10, '#d4a373', 0, 32, 0), dome(4, '#d4a373', 0, 42, 0)),
  flameTowers: () => {
    const g = group();
    [[-14, 50], [0, 64], [14, 50]].forEach(([x, h]) => {
      const f = new THREE.Mesh(new THREE.SphereGeometry(10, 12, 12).scale(1, h / 20, 0.6).translate(0, h / 2, 0), mat('#4f7fd0'));
      f.position.x = x; g.add(f);
    });
    return g;
  },
  operaHouse: () => {
    const g = group(box(50, 4, 30, '#e8d9c0'));
    [[-16, 22], [-2, 28], [12, 22], [22, 14]].forEach(([x, h]) => {
      const shell = new THREE.Mesh(new THREE.SphereGeometry(h, 12, 8, 0, Math.PI, 0, Math.PI / 2).rotateX(-Math.PI / 2).rotateY(Math.PI / 2), mat('#fbfbf8', { side: THREE.DoubleSide }));
      shell.position.set(x, 4, 0); shell.scale.set(0.5, 1, 0.55); shell.rotation.z = -0.3;
      g.add(shell);
    });
    return g;
  },
  archBridge: () => { const g = group(box(110, 2, 14, '#9aa3ad', 0, 12, 0)); const a = torus(48, 2, '#8a939d', 0, 0, 5, Math.PI); const b = torus(48, 2, '#8a939d', 0, 0, -5, Math.PI); g.add(a, b, box(6, 18, 16, STONE, -52, 0, 0), box(6, 18, 16, STONE, 52, 0, 0)); return g; },
  needleTower: () => group(cyl(2, 4, 60, '#e8e8e8', 8), ...[0, 1, 2].map((i) => { const l = cyl(0.8, 1.2, 50, '#e8e8e8', 6, Math.cos(i * 2.1) * 6, 0, Math.sin(i * 2.1) * 6); return l; }), cyl(12, 7, 6, '#f0f0f0', 16, 0, 54, 0), cyl(13, 13, 1.5, '#ffb347', 16, 0, 57, 0), cone(1.5, 20, '#d0d0d0', 6, 0, 60, 0)),
  // ---- Americas
  liberty: () => group(box(18, 18, 18, '#a8a08a'), box(10, 10, 10, '#a8a08a', 0, 18, 0), cyl(3, 4.5, 26, COPPER, 10, 0, 28, 0), sphere(3, COPPER, 0, 56, 0), cyl(0.8, 0.8, 10, COPPER, 6, 3.5, 50, 0), cone(1.5, 3, GOLD, 6, 3.5, 60, 0), ...[0, 1, 2, 3, 4].map((i) => { const s = cone(0.6, 3, COPPER, 4, Math.cos(i * 0.6 - 1.2) * 2.5, 57, Math.sin(i * 0.6 - 1.2) * 2.5); return s; })),
  observatory: () => group(box(36, 12, 16, W), dome(7, '#3a3f4a', -12, 12, 0), dome(7, '#3a3f4a', 12, 12, 0), dome(8, '#3a3f4a', 0, 12, 0)),
  goldenGate: () => suspension(130, 60, '#d6452f', '#b23a28'),
  bridgeSusp: () => suspension(110, 44, '#d0d6de', '#9aa3ad'),
  sphere: () => group(sphere(26, '#ffcc33', 0, 26, 0, 24), sphere(26.4, '#ff5fa8', 0, 26, 0, 8)),
  bean: () => { const b = sphere(10, '#dfe6ee', 0, 10, 0, 20); b.scale.set(2, 1, 1.2); return group(b); },
  capitol: () => group(box(50, 14, 20, '#f2e3c4'), cyl(9, 9, 10, '#f2e3c4', 16, 0, 14, 0), dome(9, '#f2e3c4', 0, 24, 0), cyl(2, 2, 6, '#f2e3c4', 8, 0, 32, 0)),
  cnTower: () => group(cyl(3, 7, 90, '#d6dde4', 3), cyl(10, 7, 10, '#c0c8d0', 16, 0, 80, 0), cyl(0.8, 1.6, 50, '#d6dde4', 6, 0, 90, 0)),
  biosphere: () => { const s = new THREE.Mesh(new THREE.IcosahedronGeometry(22, 2), mat('#cfe8ff', { wireframe: false })); s.position.y = 18; return group(s); },
  sunPyramid: () => group(...[0, 1, 2, 3, 4].map((i) => { const b = box(50 - i * 9, 6, 50 - i * 9, '#b89a6a', 0, i * 6, 0); return b; }), box(8, 6, 8, '#a0845a', 0, 30, 0)),
  angel: () => group(cyl(3, 4, 40, '#e8e0d0', 12), box(14, 6, 14, '#d0c4a8'), sphere(2.4, GOLD, 0, 43, 0), box(10, 4, 0.6, GOLD, 0, 41, 0)),
  sugarloaf: () => { const m = new THREE.Mesh(new THREE.SphereGeometry(30, 16, 12).scale(0.8, 1.6, 0.8), mat('#6f8f5a')); m.position.y = 0; return group(m); },
  redeemer: () => { const hill = new THREE.Mesh(new THREE.SphereGeometry(30, 16, 12).scale(1, 0.9, 1), mat('#4f8f4a')); return group(hill, box(4, 22, 3, '#eae6dc', 0, 24, 0), box(26, 3, 3, '#eae6dc', 0, 40, 0), sphere(2, '#eae6dc', 0, 47, 0)); },
  obelisk: () => group(box(8, 60, 8, '#f0eadc'), cone(5.6, 6, '#f0eadc', 4, 0, 60, 0)),
  mountains: () => group(cone(60, 70, '#7c8aa6', 7), cone(24, 22, W, 7, 0, 48, 0), at(cone(45, 50, '#8d9ab3', 7), 60, 0, 20), at(cone(17, 15, W, 7), 60, 35, 20)),
};

// landmarks that look best standing in water (bridges) or far out (mountains)
export const IN_WATER = new Set(['bridgeSusp', 'goldenGate', 'towerBridge', 'archBridge', 'yachts', 'junk']);
export const BACKDROP = new Set(['mountains', 'fuji', 'tableMountain']);
export const LANDMARK_IDS = Object.keys(B);

const cache = new Map();
export function landmark(id) {
  const make = Object.hasOwn(B, id) ? B[id] : null;
  if (!make) return box(20, 20, 20, '#cccccc');
  if (!cache.has(id)) {
    let g = make();
    if (!BACKDROP.has(id)) outlineAll(g, 0.03);
    // Merge static sub-meshes (and their locally-centered outlines) by material to collapse 25–81 draw calls into ~3–5 per landmark
    if (id !== 'windmill') {
      const merged = mergeByMaterial(g, { includeOutlines: true });
      merged.traverse((o) => { if (o.isMesh) o.userData.own = false; });
      g = merged;
    }
    cache.set(id, g);
  }
  return cache.get(id).clone();
}
