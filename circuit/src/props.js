// The ordinary things on the plot – trees, houses, the hotel, grandstands –
// as cartoon models. propModel(p, biome) gives a group for one prop; the
// world merges the static ones so a phone draws them in a few calls.
import { THREE, box, cyl, cone, sphere, dome, torus, group, mat, outlineAll } from './gfx.js?v=aaffd55.12131754';
import { landmark } from './landmarks.js?v=aaffd55.12131754';
import { BIOMES } from './cities.js?v=aaffd55.12131754';

const LEAF = ['#3fa34d', '#56b947', '#2f8f46'];
const pickBy = (arr, k) => arr[Math.abs(Math.floor(k * 997)) % arr.length];

function tree(seed) {
  const g = group(cyl(0.5, 0.8, 4, '#8b5a3c', 6));
  g.add(sphere(3.2, pickBy(LEAF, seed), 0, 5.5, 0, 8), sphere(2.4, pickBy(LEAF, seed + 0.3), 1.4, 7.3, 0.4, 8));
  return g;
}
function pine(seed, snowy) {
  const c = pickBy(['#2f7d4a', '#2a6e44', '#3a8a55'], seed);
  const g = group(cyl(0.5, 0.7, 3, '#7a4a2c', 6), cone(3.4, 5, c, 7, 0, 2, 0), cone(2.6, 4.5, c, 7, 0, 5, 0), cone(1.8, 3.8, c, 7, 0, 8, 0));
  if (snowy) g.add(cone(1.0, 2, '#ffffff', 7, 0, 10, 0));
  return g;
}
function palmTree(seed) {
  const h = 9 + (seed * 7) % 4;
  const g = group();
  const trunk = cyl(0.45, 0.7, h, '#9a6b42', 6);
  trunk.rotation.z = 0.12;
  g.add(trunk);
  for (let i = 0; i < 6; i++) {
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.3, 5.5).translate(0, 0, 2.6), mat(pickBy(LEAF, seed + i)));
    leaf.position.set(h * 0.12, h, 0);
    leaf.rotation.set(-0.45, (i / 6) * Math.PI * 2, 0, 'YXZ');
    g.add(leaf);
  }
  g.add(sphere(0.6, '#7a4a2c', h * 0.12, h - 0.4, 0, 6));
  return g;
}
function cypress(seed) {
  const m = sphere(1.6, pickBy(['#2f6e3a', '#3a7d45'], seed), 0, 5, 0, 8);
  m.scale.set(1, 3, 1);
  return group(cyl(0.3, 0.4, 1.5, '#7a4a2c', 5), m);
}
function acacia() {
  return group(cyl(0.5, 0.7, 5, '#8b5a3c', 6), cyl(5, 4, 1.8, '#7a9a3a', 10, 0, 5, 0));
}
function bush(seed) { return group(sphere(1.6, pickBy(LEAF, seed), 0, 0.9, 0, 7), sphere(1.2, pickBy(LEAF, seed + 0.5), 1.2, 0.8, 0.3, 7)); }

function house(seed, roofs) {
  const wall = pickBy(['#fff3d6', '#ffe0e0', '#e0f0ff', '#e8ffe0', '#fff'], seed);
  const roof = pickBy(roofs, seed + 0.2);
  const r = new THREE.Mesh(new THREE.ConeGeometry(7.2, 5, 4).rotateY(Math.PI / 4).translate(0, 2.5, 0), mat(roof));
  r.position.y = 7; r.scale.set(1, 1, 0.75);
  return group(box(10, 7, 7.5, wall), r, box(2, 3.4, 0.4, '#8b5a3c', 0, 0, 3.8), box(2, 2, 0.4, '#bfe4ff', -3, 3.5, 3.8), box(2, 2, 0.4, '#bfe4ff', 3, 3.5, 3.8));
}
function flats(seed) {
  const c = pickBy(['#f2d0a9', '#cfd8e3', '#e9c7c7', '#d6e9c7', '#f6e7a1'], seed);
  const h = 18 + Math.floor(seed * 13) % 4 * 6;
  const g = group(box(16, h, 14, c));
  for (let y = 3; y < h - 2; y += 4.5) g.add(box(16.3, 1.6, 14.3, '#a9d6ff', 0, y, 0));
  g.add(box(17, 1, 15, '#8a8f99', 0, h, 0));
  return g;
}
function skyscraper(seed) {
  const c = pickBy(['#7fa6d9', '#6f8fbf', '#9cc0e8', '#5f7fa8', '#8fb8c9'], seed);
  const h = 50 + Math.floor(seed * 31) % 5 * 12;
  const g = group(box(18, h, 18, c), box(12, 10, 12, c, 0, h, 0));
  for (let y = 5; y < h; y += 5) g.add(box(18.3, 0.6, 18.3, '#e6f3ff', 0, y, 0));
  g.add(cyl(0.3, 0.3, 10, '#d0d6de', 4, 0, h + 10, 0), sphere(0.8, '#ff4040', 0, h + 20, 0, 6));
  return g;
}

// the hotel the track goes round – or, put on the road, the road goes through it
function hotel() {
  const g = group();
  for (const x of [-20, 20]) {
    g.add(box(18, 34, 40, '#f4f7fb', x, 0, 0));
    for (let y = 4; y < 33; y += 4) g.add(box(18.3, 1.2, 40.3, '#7fc8ff', x, y, 0));
  }
  // the bridge between the towers and the wavy, glowing roof
  g.add(box(22, 8, 14, '#f4f7fb', 0, 22, 0));
  const roof = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 8, 0, Math.PI * 2, 0, 0.5).scale(1.2, 0.5, 0.8), mat('#9ad8ff', { transparent: true, opacity: 0.85 }));
  roof.position.y = 18; roof.userData.noOutline = true;
  g.add(roof, torus(30, 0.8, '#ff5fa8', 0, 36, 0));
  g.children[g.children.length - 1].rotation.x = Math.PI / 2;
  return g;
}
function waterfront() {
  const g = group(box(34, 2, 18, '#c9b48a'));
  ['#ff8a5b', '#5bc0ff', '#ffd23b'].forEach((c, i) => g.add(box(9, 10, 9, c, -11 + i * 11, 2, -3), cone(6.6, 4, '#ffffff', 4, -11 + i * 11, 12, -3)));
  for (let i = 0; i < 3; i++) g.add(box(7, 2, 2.4, '#ffffff', -10 + i * 10, 0.5, 11), box(0.3, 6, 0.3, '#8b5a3c', -10 + i * 10, 2.5, 11));
  g.add(cyl(0.4, 0.4, 7, '#3b3f4a', 6, 15, 2, 7), sphere(0.9, '#fff4a0', 15, 9.4, 7, 8));
  return g;
}
function grandstand(seed) {
  const g = group();
  const c = pickBy(['#e04848', '#2f7bff', '#ffcc33', '#22c55e'], seed);
  for (let i = 0; i < 6; i++) g.add(box(30, 1.2, 2.4, i % 2 ? '#d9dde3' : '#c4c9d1', 0, i * 1.6, -i * 2.2));
  g.add(box(30, 10, 1, c, 0, 0, -13.5));
  g.add(box(32, 0.8, 16, c, 0, 14, -6.5));
  for (const x of [-15, 15]) g.add(box(0.8, 14, 0.8, '#9aa3ad', x, 0, -13), box(0.8, 14, 0.8, '#9aa3ad', x, 0, 0));
  // the crowd: little bobbing heads
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.55, 6, 4), mat('#ffffff'), 120);
  const col = new THREE.Color(), m4 = new THREE.Matrix4();
  for (let k = 0; k < 120; k++) {
    const row = k % 6, x = -14 + ((k * 7.3) % 28);
    m4.makeTranslation(x, row * 1.6 + 1.9, -row * 2.2);
    heads.setMatrixAt(k, m4);
    heads.setColorAt(k, col.set(['#ff5a5a', '#5aa8ff', '#ffd75a', '#6be07a', '#ff9de0', '#ffffff', '#ffb35a'][(k * 5) % 7]));
  }
  heads.userData.crowd = true;
  g.add(heads);
  return g;
}
function tyreWall() {
  const g = group();
  for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) g.add(torus(0.7, 0.35, j % 2 ? '#e04848' : '#1f2329', -3 + i * 1.3, 0.4 + j * 0.7, 0));
  g.children.forEach((c) => { c.rotation.x = Math.PI / 2; });
  return g;
}
function marshal() {
  const g = group(box(3, 3, 3, '#ff8a00'), box(3.6, 0.4, 3.6, '#ffffff', 0, 3, 0));
  const person = group(cyl(0.45, 0.5, 1.4, '#ff8a00', 6, 1.8, 0, 1.8), sphere(0.4, '#f1c27d', 1.8, 1.8, 1.8, 6));
  const pole = box(0.12, 2.2, 0.12, '#444', 2.3, 1.2, 1.8);
  const flag = box(1.4, 0.9, 0.05, '#ffd23b', 2.3, 2.5, 1.8);
  flag.geometry = flag.geometry.clone().translate(0.7, 0, 0);
  flag.userData.flag = true;
  g.add(person, pole, flag);
  return g;
}
function balloon(seed) {
  const c = pickBy(['#ff5a5a', '#5aa8ff', '#ffd75a', '#a855f7'], seed);
  const b = sphere(5, c, 0, 30, 0, 12);
  b.scale.y = 1.2;
  return group(b, box(2.4, 1.6, 2.4, '#8b5a3c', 0, 22, 0), cyl(0.05, 0.05, 22, '#888', 3, 0, 0, 0));
}
function fountain() { return group(cyl(6, 6, 1.2, '#c9d2dc', 16), cyl(5.2, 5.2, 0.4, '#6cc7ff', 16, 0, 1, 0), cyl(0.8, 1, 4, '#c9d2dc', 8), sphere(1.2, '#9fe0ff', 0, 4.6, 0, 8)); }
function statue() { return group(box(4, 4, 4, '#d9c9a3'), cyl(0.9, 1.1, 4, '#5fb8a0', 8, 0, 4, 0), sphere(1, '#5fb8a0', 0, 8.8, 0, 8), box(4, 0.5, 0.5, '#5fb8a0', 0, 7, 0)); }
function ferris() {
  const g = group();
  g.add(torus(13, 0.6, '#ffffff', 0, 15, 0));
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; g.add(sphere(1.4, ['#ff5a5a', '#5aa8ff', '#ffd75a', '#6be07a'][i % 4], Math.cos(a) * 13, 15 + Math.sin(a) * 13, 0, 6)); }
  const l1 = box(0.8, 16, 0.8, '#bbbbbb', -4, 0, 0); l1.rotation.z = -0.25;
  const l2 = box(0.8, 16, 0.8, '#bbbbbb', 4, 0, 0); l2.rotation.z = 0.25;
  g.add(l1, l2);
  return g;
}

// p: { t, x, y, r, s } – a fresh model, placed and turned
export function propModel(p, biome = 'temperate') {
  const b = BIOMES[biome] || BIOMES.temperate;
  const seed = Math.abs(Math.sin(p.x * 12.9898 + p.y * 78.233)) % 1;
  let g;
  switch (p.t) {
    case 'tree': g = tree(seed); break;
    case 'pine': g = pine(seed, biome === 'cold'); break;
    case 'palm': g = palmTree(seed); break;
    case 'cypress': g = cypress(seed); break;
    case 'acacia': g = acacia(); break;
    case 'bush': g = bush(seed); break;
    case 'house': g = house(seed, b.roof); break;
    case 'block': g = flats(seed); break;
    case 'skyscraper': g = skyscraper(seed); break;
    case 'hotel': g = hotel(); break;
    case 'waterfront': g = waterfront(); break;
    case 'grandstand': g = grandstand(seed); break;
    case 'tyres': g = tyreWall(); break;
    case 'marshal': g = marshal(); break;
    case 'balloon': g = balloon(seed); break;
    case 'fountain': g = fountain(); break;
    case 'statue': g = statue(); break;
    case 'ferris': g = ferris(); break;
    case 'wall': {
      const dx = (p.x2 ?? p.x) - p.x, dy = (p.y2 ?? p.y) - p.y, len = Math.max(1, Math.hypot(dx, dy));
      g = group();
      const n = Math.max(1, Math.round(len / 4));
      for (let i = 0; i < n; i++) g.add(box(len / n - 0.15, 1.4, 1, i % 2 ? '#e04848' : '#ffffff', -len / 2 + (i + 0.5) * (len / n), 0, 0));
      g.position.set((p.x + (p.x2 ?? p.x)) / 2, 0, (p.y + (p.y2 ?? p.y)) / 2);
      g.rotation.y = -Math.atan2(dy, dx);
      return g;
    }
    default:
      if (p.t.startsWith('lm:')) g = landmark(p.t.slice(3));
      else g = box(4, 4, 4, '#cccccc');
  }
  const outer = group(g);
  outer.position.set(p.x, 0, p.y);
  outer.rotation.y = p.r || 0;
  // a hair taller or shorter each, so two overlapping copies never share a roof plane
  const s = p.s || 1;
  outer.scale.set(s, s * (0.985 + seed * 0.03), s);
  return outer;
}

// what a prop looks like in the editor's buttons
export const PROP_ICONS = {
  hotel: '🏨', waterfront: '⛵', house: '🏠', block: '🏢', skyscraper: '🏙️', grandstand: '🏟️', ferris: '🎡', fountain: '⛲',
  statue: '🗽', balloon: '🎈', tree: '🌳', palm: '🌴', pine: '🌲', bush: '🌿', tyres: '🛞', marshal: '🦺',
  water: '💧', grass: '🟩', sand: '🏖️', gravel: '🪨', flowers: '🌷', plaza: '⬜',
};

export { outlineAll, dome };
