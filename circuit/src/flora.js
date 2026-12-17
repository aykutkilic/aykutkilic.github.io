// What grows: trees and bushes made out of branches and cards of leaves, each kind a few times over
// (a kind's shapes are made once and shared by every tree of it). The makers and the cards' picture
// are nanoprix's (client/flora.js), in its units: a tree there is about two units tall, and is
// scaled to metres here. Its far-off pictures of trees are left out: a circuit has a few hundred
// trees at most, all drawn as they are, joined into one mesh by the world.
import { THREE } from './gfx.js?v=699c2d9.12172035';

const V3 = THREE.Vector3, UP = new V3(0, 1, 0);
const CS = 256, CELLS = 4; // the cards' texture: 4 × 4 cells of 256
const CELL = { bark: 0, broad: 1, heart: 2, oak: 3, palmate: 4, needle: 5, scale: 6, strand: 7, frond: 8, blossom: 9, small: 10, narrow: 11, bloom: 12, rose: 13, ball: 14, pale: 15 };

function rand(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- the cards' texture: bark, clusters of leaves, flowers (grey, so a colour of their own goes on them)
function cardTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = CS * CELLS; const c = cv.getContext('2d'), R = rand(77);
  const g = (v, a = 1) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;
  const cell = (k, fn) => { c.save(); c.translate((k % CELLS) * CS, Math.floor(k / CELLS) * CS); c.beginPath(); c.rect(0, 0, CS, CS); c.clip(); fn(); c.restore(); };
  // a leaf from (0,0) along +y, length L, half its width w
  const leaf = (x, y, a, L, w, v, shape = 'oval') => {
    c.save(); c.translate(x, y); c.rotate(a); c.beginPath();
    if (shape === 'heart') { c.moveTo(0, L * 0.12); c.bezierCurveTo(w * 0.7, -L * 0.1, w * 1.35, L * 0.28, w * 0.85, L * 0.6); c.quadraticCurveTo(w * 0.45, L * 0.88, 0, L); c.quadraticCurveTo(-w * 0.45, L * 0.88, -w * 0.85, L * 0.6); c.bezierCurveTo(-w * 1.35, L * 0.28, -w * 0.7, -L * 0.1, 0, L * 0.12); }
    else if (shape === 'lobed') { const tips = [0, 0.95, -0.95, 1.85, -1.85], sin = [0.48, -0.48, 1.4, -1.4]; const pt = (ang, r) => [Math.sin(ang) * r, L * 0.45 + Math.cos(ang) * r]; const order = [-1.85, -1.4, -0.95, -0.48, 0, 0.48, 0.95, 1.4, 1.85]; c.moveTo(0, 0); for (const ang of order) { const tip = tips.includes(ang), [px, py] = pt(ang, tip ? L * (ang === 0 ? 0.55 : Math.abs(ang) > 1.5 ? 0.38 : 0.5) : L * 0.24); c.lineTo(px, py); } c.closePath(); void sin; }
    else if (shape === 'oak') { const n = 9; c.moveTo(0, 0); for (let k = 1; k <= n; k++) { const t = k / n, wv = w * Math.sin(Math.PI * Math.min(1, t * 1.1)) * (k % 2 ? 1.15 : 0.62); c.quadraticCurveTo(wv * 1.2, L * (t - 0.06), wv, L * t); } c.lineTo(0, L); for (let k = n; k >= 1; k--) { const t = k / n, wv = w * Math.sin(Math.PI * Math.min(1, t * 1.1)) * (k % 2 ? 1.15 : 0.62); c.quadraticCurveTo(-wv * 1.2, L * (t + 0.02), -wv, L * t); } c.closePath(); }
    else { c.moveTo(0, 0); c.bezierCurveTo(w * 1.25, L * 0.25, w * 1.05, L * 0.75, 0, L); c.bezierCurveTo(-w * 1.05, L * 0.75, -w * 1.25, L * 0.25, 0, 0); }
    c.fillStyle = g(v); c.fill(); c.strokeStyle = g(v * 0.72, 0.7); c.lineWidth = Math.max(1, w * 0.12); c.beginPath(); c.moveTo(0, 0); c.lineTo(0, L * 0.9); c.stroke(); c.restore();
  };
  const twig = (pts, wd, v = 70) => { c.strokeStyle = g(v); c.lineWidth = wd; c.lineCap = 'round'; c.beginPath(); c.moveTo(...pts[0]); for (const p of pts.slice(1)) c.lineTo(...p); c.stroke(); };
  // a round cluster: leaves about a middle, their stalks to it, those behind darker
  const cluster = (n, L, w, shape, spread = 112, stalk = true) => { const list = []; for (let k = 0; k < n; k++) { const a = R() * Math.PI * 2, r = Math.sqrt(R()) * spread * 0.62; list.push([128 + Math.cos(a) * r, 128 + Math.sin(a) * r, a, k / n]); } if (stalk) for (const [x, y] of list.slice(0, n >> 1)) twig([[128, 150], [x, y]], 2.5, 80);
    for (const [x, y, a, t] of list) leaf(x, y, a - Math.PI / 2 + (R() - 0.5) * 0.9, L * (0.8 + R() * 0.4), w * (0.85 + R() * 0.3), 150 + t * 100 + R() * 10, shape); };
  cell(CELL.bark, () => { c.fillStyle = g(150); c.fillRect(0, 0, CS, CS); for (let k = 0; k < 420; k++) { const x = R() * CS, y = R() * CS; c.fillStyle = g(80 + R() * 150, 0.45); c.fillRect(x, y, 1 + R() * 3.5, 12 + R() * 60); } });
  cell(CELL.pale, () => { c.fillStyle = g(205); c.fillRect(0, 0, CS, CS); for (let k = 0; k < 90; k++) { c.fillStyle = g(R() < 0.5 ? 120 + R() * 50 : 225 + R() * 30, 0.8); c.beginPath(); c.ellipse(R() * CS, R() * CS, 8 + R() * 26, 12 + R() * 34, R() * 3, 0, 7); c.fill(); } for (let k = 0; k < 120; k++) { c.fillStyle = g(110, 0.3); c.fillRect(R() * CS, R() * CS, 1.5, 10 + R() * 30); } });
  cell(CELL.broad, () => cluster(96, 23, 11.5, 'lobed', 120)); // (many small leaves to a card, not a few large ones: up close a crown reads as leaves the size of a hand)
  cell(CELL.heart, () => cluster(110, 19, 9.5, 'heart', 122));
  cell(CELL.oak, () => cluster(100, 21, 6.5, 'oak', 122));
  cell(CELL.palmate, () => { for (let k = 0; k < 11; k++) { const a = R() * 6.28, r = Math.sqrt(R()) * 78, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r; twig([[128, 140], [x, y]], 3, 75); for (let q = 0; q < 7; q++) leaf(x, y, -Math.PI / 2 + (q - 3) * 0.42 + (R() - 0.5) * 0.3 + (a - Math.PI * 1.5) * 0.3, 36 + R() * 10 - Math.abs(q - 3) * 5, 7.5, 150 + k * 9 + R() * 15); } });
  cell(CELL.needle, () => { for (let k = 0; k < 16; k++) { const a = R() * 6.28, r = Math.sqrt(R()) * 72, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r, v = 130 + (k / 16) * 115; twig([[128, 150], [x, y]], 3, 60); c.strokeStyle = g(v); c.lineWidth = 1.6; for (let q = 0; q < 34; q++) { const b = R() * 6.28, l = 22 + R() * 26; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(b) * l, y + Math.sin(b) * l * 0.8); c.stroke(); } } });
  // cypress sprays: a dozen narrow flames of fine scale-leaves side by side, each drawn to a point, their tips at different heights – a
  // card of them reads as close dark foliage with a feathered top (fans of blobs the size of a hand had read as large ragged leaves:
  // the screenshot of 2026-12-03)
  cell(CELL.scale, () => { for (let k = 0; k < 14; k++) { const x0 = 128 + (R() - 0.5) * 168, top = 10 + R() * 90, low = 252 - R() * 56, v = 104 + R() * 100, lean = ((x0 - 128) / 128) * 0.26 + (R() - 0.5) * 0.1, wmax = 13 + R() * 9; // (each a spindle: drawn in at its foot too, the feet at different heights – a card's lower edge is no line)
      for (let y = low; y > top; y -= 3) { const t = (low - y) / (low - top), w = wmax * Math.pow(Math.sin(Math.PI * Math.min(1, 0.05 + t * 0.95)), 0.75) * (1 - t * 0.25) + 1.2, cx = x0 + Math.sin(lean) * (252 - y);
        for (let e = 0; e < 7; e++) { const sx = cx + (R() - 0.5) * 2 * w, sy = y + (R() - 0.5) * 6; if (sx < 3 || sx > 253 || sy < 3) continue; c.fillStyle = g(v + R() * 30 - (Math.abs(sx - cx) / w) * 26 + t * 24); c.beginPath(); c.ellipse(sx, sy, 1.5 + R() * 1.3, 3.4 + R() * 3, lean + ((sx - cx) / w) * 0.35, 0, 7); c.fill(); } } } });
  cell(CELL.strand, () => { for (let k = 0; k < 9; k++) { const x0 = 14 + k * 28 + R() * 10, v = 150 + R() * 100; let x = x0; const pts = []; for (let y = 0; y <= 256; y += 8) { x += (R() - 0.5) * 3; pts.push([x, y]); } twig(pts, 1.5, 90); for (let q = 2; q < pts.length; q++) { const [px, py] = pts[q]; leaf(px, py, (q % 2 ? 1 : -1) * (0.35 + R() * 0.3), 18 + R() * 8, 3.2, v + R() * 20); } } });
  cell(CELL.frond, () => { twig([[2, 128], [254, 128]], 3, 120); for (let x = 8; x < 250; x += 5) { const t = x / 256, L = 112 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08)) * (1 - t * 0.35); for (const sd of [-1, 1]) { c.save(); c.translate(x, 128); c.rotate(sd > 0 ? -0.8 : Math.PI + 0.8); c.fillStyle = g(150 + R() * 100); c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(3.2, L * 0.5, 0, L); c.quadraticCurveTo(-3.2, L * 0.5, 0, 0); c.fill(); c.restore(); } } });
  cell(CELL.blossom, () => { for (let k = 0; k < 7; k++) { const a = -Math.PI / 2 + (R() - 0.5) * 2.4, pts = [[128 + (R() - 0.5) * 40, 250]]; for (let q = 1; q < 6; q++) pts.push([pts[q - 1][0] + Math.cos(a) * 36 + (R() - 0.5) * 16, pts[q - 1][1] + Math.sin(a) * 36]); twig(pts, 2.5, 90); for (const [x, y] of pts) for (let q = 0; q < 9; q++) { const fx = x + (R() - 0.5) * 30, fy = y + (R() - 0.5) * 30, v = 200 + R() * 55; c.fillStyle = g(v); for (let p = 0; p < 5; p++) { c.beginPath(); c.ellipse(fx + Math.cos(p * 1.26) * 3.6, fy + Math.sin(p * 1.26) * 3.6, 3.4, 2.4, p * 1.26, 0, 7); c.fill(); } c.fillStyle = g(v * 0.6); c.beginPath(); c.arc(fx, fy, 1.6, 0, 7); c.fill(); } } });
  cell(CELL.small, () => { for (let k = 0; k < 520; k++) { const a = R() * 6.28, r = Math.sqrt(R()) * 118; leaf(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, R() * 6.28, 11 + R() * 7, 5, 130 + (k / 520) * 120); } });
  cell(CELL.narrow, () => { for (let k = 0; k < 7; k++) { const a = R() * 6.28, r = Math.sqrt(R()) * 58, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r; for (let q = 0; q < 8; q++) leaf(x, y, q * 0.785 + R() * 0.4, 58 + R() * 26, 7, 150 + k * 14 + R() * 14); } });
  cell(CELL.bloom, () => { for (let k = 0; k < 4; k++) { const cx = 70 + R() * 116, cy = 70 + R() * 116; for (let q = 0; q < 9; q++) { const x = cx + (R() - 0.5) * 70, y = cy + (R() - 0.5) * 70, r = 11 + R() * 7, v = 205 + R() * 50; c.fillStyle = g(v); for (let p = 0; p < 5; p++) { c.beginPath(); c.ellipse(x + Math.cos(p * 1.26 + q) * r * 0.55, y + Math.sin(p * 1.26 + q) * r * 0.55, r * 0.55, r * 0.38, p * 1.26 + q, 0, 7); c.fill(); } c.fillStyle = g(v * 0.55); c.beginPath(); c.arc(x, y, r * 0.18, 0, 7); c.fill(); } } });
  cell(CELL.rose, () => { for (let k = 0; k < 7; k++) { const x = 40 + R() * 176, y = 40 + R() * 176, r = 18 + R() * 12; c.fillStyle = g(150); for (let q = 0; q < 3; q++) leaf(x, y, R() * 6.28, r * 1.5, r * 0.45, 140); for (let q = 0; q < 4; q++) { c.fillStyle = g(175 + q * 22); c.beginPath(); c.arc(x + (R() - 0.5) * 3, y + (R() - 0.5) * 3, r * (1 - q * 0.22), 0, 7); c.fill(); c.strokeStyle = g(130 + q * 15, 0.8); c.lineWidth = 2; c.beginPath(); c.arc(x, y, r * (1 - q * 0.22) * 0.8, q, q + 3.6); c.stroke(); } } });
  cell(CELL.ball, () => { for (let k = 0; k < 4; k++) { const x0 = 64 + (k % 2) * 128 + (R() - 0.5) * 20, y0 = 64 + (k >> 1) * 128 + (R() - 0.5) * 20; for (let q = 0; q < 120; q++) { const a = R() * 6.28, r = Math.sqrt(R()) * 52, x = x0 + Math.cos(a) * r, y = y0 + Math.sin(a) * r, v = 160 + (1 - r / 52) * 70 + R() * 25; c.fillStyle = g(v); for (let p = 0; p < 4; p++) { c.beginPath(); c.ellipse(x + Math.cos(p * 1.57 + q) * 3.6, y + Math.sin(p * 1.57 + q) * 3.6, 3.6, 2.6, p * 1.57 + q, 0, 7); c.fill(); } } } });
  const t = new THREE.CanvasTexture(cv); t.premultiplyAlpha = true; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; return t;
}
const cellRect = (k) => { const e = 2 / (CS * CELLS), col = k % CELLS, row = Math.floor(k / CELLS); return [col / CELLS + e, 1 - (row + 1) / CELLS + e, (col + 1) / CELLS - e, 1 - row / CELLS - e]; };

// ---------------------------------------------------------------- a tree as arrays: branches as tubes, leaves as cards
class Geo {
  constructor(ao = () => 1) { this.P = []; this.N = []; this.U = []; this.C = []; this.L = []; this.I = []; this.ao = ao; }
  v(p, n, u, v, col, leaf) { const a = this.ao(p); this.P.push(p.x, p.y, p.z); this.N.push(n.x, n.y, n.z); this.U.push(u, v); this.C.push(col.r * a, col.g * a, col.b * a); this.L.push(leaf); return this.P.length / 3 - 1; }
  // along points [V3, radius]; rings: the texture's streaks go round it (a palm's), not along
  tube(pts, sides, col, cell = CELL.bark, rings = false) {
    const [u0, v0, u1, v1] = cellRect(cell), D = [0]; for (let k = 1; k < pts.length; k++) D.push(D[k - 1] + pts[k][0].distanceTo(pts[k - 1][0])); const len = D[D.length - 1] || 1, base = this.P.length / 3; let n = null;
    for (let k = 0; k < pts.length; k++) {
      const t = pts[Math.min(pts.length - 1, k + 1)][0].clone().sub(pts[Math.max(0, k - 1)][0]).normalize();
      n = n ? n.sub(t.clone().multiplyScalar(n.dot(t))) : (Math.abs(t.y) < 0.9 ? UP.clone().cross(t) : new V3(1, 0, 0).cross(t)); n.normalize(); const b = t.clone().cross(n);
      for (let s = 0; s <= sides; s++) { const a = (s / sides) * Math.PI * 2, d = n.clone().multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a)), uu = s / sides, vv = D[k] / len;
        this.v(pts[k][0].clone().addScaledVector(d, pts[k][1]), d, rings ? u0 + (u1 - u0) * vv : u0 + (u1 - u0) * uu, rings ? v0 + (v1 - v0) * uu : v0 + (v1 - v0) * vv, col, 0); }
    }
    for (let k = 0; k < pts.length - 1; k++) for (let s = 0; s < sides; s++) { const a = base + k * (sides + 1) + s, b = a + sides + 1; this.I.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  // a card about o, half its sides ax, ay (ay towards the cell's top); nf(p): its normal there
  card(o, ax, ay, cell, col, leaf, nf) {
    const [u0, v0, u1, v1] = cellRect(cell), k = this.P.length / 3;
    for (const [sx, sy, u, v] of [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]]) { const p = o.clone().addScaledVector(ax, sx).addScaledVector(ay, sy); this.v(p, nf(p), u, v, col, leaf); }
    this.I.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  // a strip along points [V3, half width, across V3] (a palm's frond); u along it
  strip(pts, cell, col, leaf, nf) {
    const [u0, v0, u1, v1] = cellRect(cell), k = this.P.length / 3;
    pts.forEach(([p, w, a], i) => { const u = u0 + ((u1 - u0) * i) / (pts.length - 1); for (const [s, v] of [[-1, v0], [1, v1]]) { const q = p.clone().addScaledVector(a, w * s); this.v(q, nf(q), u, v, col, leaf); } });
    for (let i = 0; i < pts.length - 1; i++) { const a = k + i * 2; this.I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  geometry() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3)); g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(this.L, 1)); g.setIndex(this.P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1)); g.computeBoundingBox(); g.computeBoundingSphere(); return g;
  }
}
const hsl = (h, s, l) => new THREE.Color().setHSL(h, s, l);
const jitter = (R, [h, s, l], dh = 0.02, ds = 0.06, dl = 0.05) => hsl(h + (R() - 0.5) * dh * 2, clamp(s + (R() - 0.5) * ds * 2, 0, 1), clamp(l + (R() - 0.5) * dl * 2, 0, 1));
const inBall = (R) => { for (;;) { const p = new V3(R() * 2 - 1, R() * 2 - 1, R() * 2 - 1); if (p.lengthSq() <= 1) return p; } };
const unit = (R) => inBall(R).normalize();
const across = (n, R) => { const a = (Math.abs(n.y) < 0.95 ? UP : new V3(1, 0, 0)).clone().cross(n).normalize(), b = n.clone().cross(a), t = R() * Math.PI * 2; return [a.clone().multiplyScalar(Math.cos(t)).addScaledVector(b, Math.sin(t)), b.clone().multiplyScalar(Math.cos(t)).addScaledVector(a, -Math.sin(t))]; };
const curve = (a, b, lift, n, r0, r1, wob, R) => { const out = []; for (let k = 0; k <= n; k++) { const t = k / n, p = a.clone().lerp(b, t); p.y += Math.sin(Math.PI * t) * lift; if (k && k < n) p.add(inBall(R).multiplyScalar(wob)); out.push([p, r0 + (r1 - r0) * t]); } return out; };

// a broad crown in an envelope (centre c, radii rad, lobed): clusters of cards in it, a twig to each from the limbs, the limbs from the trunk(s)
function crowned(o, seed) {
  // (here a tree's crown keeps the cards it is given: a circuit's trees are all drawn as they are, never as pictures, and a phone has to draw them)
  // (fewer clusters of larger cards: as full to the eye, at half the triangles)
  if (o.trunkH > 0.3) o = { ...o, clusters: Math.round(o.clusters * 0.45), size: o.size * 1.4 };
  const R = rand(seed), C = new V3(...o.c), rad = new V3(...o.rad), q = (p) => p.clone().sub(C).divide(rad);
  const out = (p) => { const e = q(p).divide(rad); return e.lengthSq() > 1e-9 ? e.normalize() : UP.clone(); };
  const G = new Geo((p) => (0.42 + 0.58 * smooth(0.15, 1.05, q(p).length())) * (0.8 + 0.2 * clamp(p.y / (C.y + rad.y), 0, 1)));
  const bark = hsl(...o.bark), stems = o.stems || 1, tops = [];
  for (let k = 0; k < stems; k++) { const a = (k / stems) * 6.28 + R(), spread = stems > 1 ? o.splay || 0.12 : 0, top = new V3((o.lean?.[0] || 0) + Math.cos(a) * spread, o.trunkH * (stems > 1 ? 0.9 + R() * 0.2 : 1), (o.lean?.[1] || 0) + Math.sin(a) * spread), r = o.trunkR / Math.sqrt(stems);
    const pts = curve(new V3(Math.cos(a) * r * 0.5 * (stems > 1), 0, Math.sin(a) * r * 0.5 * (stems > 1)), top, 0, 5, r, r * 0.62, r * 0.35, R); pts[0][1] *= 1.45; G.tube(pts, o.sides || 7, bark, o.barkCell ?? CELL.bark); tops.push(top); }
  // the clusters: more at the shell than inside
  const lobe = (d) => 1 + (o.lobes || 0) * (Math.sin(3 * Math.atan2(d.z, d.x) + seed) * 0.6 + Math.cos(2.3 * d.y * 3 + seed * 0.7) * 0.4), cl = [];
  for (let n = 0; cl.length < o.clusters && n < 5000; n++) { const b = inBall(R), l = b.length(); if (l < 0.45 && R() > 0.2) continue; const p = C.clone().add(b.clone().multiply(rad).multiplyScalar(lobe(b.clone().normalize()))); if (p.y < (o.low ?? o.trunkH * 0.8)) continue; cl.push(p); }
  // the limbs: to the clusters farthest apart
  const limbs = [], pick = [cl[0]]; while (pick.length < Math.min(o.limbs || 0, cl.length)) { let best = null, bd = -1; for (const p of cl) { const d = Math.min(...pick.map((s) => s.distanceToSquared(p))); if (d > bd) { bd = d; best = p; } } pick.push(best); }
  if (o.limbs) for (const t of pick) { const from = tops[Math.floor(R() * tops.length)].clone(); from.y -= R() * o.trunkH * 0.15; const to = from.clone().lerp(t, 0.72), pts = curve(from, to, 0.06, 4, o.trunkR * 0.55, o.trunkR * 0.14, o.trunkR * 0.4, R); G.tube(pts, 5, bark, o.barkCell ?? CELL.bark); for (let k = 0; k <= 8; k++) limbs.push(pts[0][0].clone().lerp(pts[4][0], k / 8)); }
  for (const t of tops) limbs.push(t);
  const twigs = []; for (const p of cl) { if (q(p).length() < 0.6 && R() > 0.3) continue; let a = limbs[0], ad = 1e9; for (const s of limbs) { const d = s.distanceToSquared(p); if (d < ad) { ad = d; a = s; } } if (Math.sqrt(ad) < 0.06) continue; const t = curve(a, p, 0.03, 2, o.trunkR * 0.2, o.trunkR * 0.05, 0.02, R); G.tube(t, 4, bark, o.barkCell ?? CELL.bark); twigs.push(a.clone().lerp(p, 0.5), a.clone().lerp(p, 0.75)); }
  cl.push(...twigs.filter(() => R() < (o.along ?? 0.5)));
  // the cards: per cluster, from the mix of kinds (cell, colour, share, tinted, size)
  const mix = o.mix, total = mix.reduce((s, m) => s + m.share, 0);
  for (const p of cl) for (let k = 0; k < o.cards; k++) {
    let r = R() * total, m = mix[0]; for (const x of mix) { if ((r -= x.share) < 0) { m = x; break; } }
    if (m.outer && q(p).length() < 0.7) m = mix[0];
    const c = p.clone().add(inBall(R).multiplyScalar(o.spread)), n = out(c).multiplyScalar(0.9).add(unit(R).multiplyScalar(0.8)).addScaledVector(UP, m.upright ? 0 : 0.25).normalize(), size = (m.size || o.size) * (0.8 + R() * 0.4);
    let [ax, ay] = across(n, R); if (m.upright) { ay = UP.clone(); ax = n.clone().cross(UP).normalize(); ay.multiplyScalar(1.6); }
    // Light reaches the outer, upper sprays first. Give each cluster a shared tone
    // and turn the leaf normals around its own centre as well as the whole crown.
    const col = jitter(R, m.col);
    if (m.tint && o.trunkH > 0.3) {
      const h = clamp(q(p).y * 0.5 + 0.5, 0, 1);
      col.multiplyScalar(0.76 + 0.46 * h).offsetHSL(0.027 - 0.046 * h, 0.025, 0);
    }
    G.card(c, ax.multiplyScalar(size), ay.multiplyScalar(size), m.cell, col, m.tint ? 1 : 0, (v) => out(v).multiplyScalar(0.72).addScaledVector(n, 0.14).addScaledVector(v.clone().sub(p).normalize(), 0.24).normalize());
  }
  return G;
}

// a stone pine: a tall bare trunk, forking under a flat umbrella of needles
function stonePine(seed) {
  const R = rand(seed), C = new V3(0, 1.5, 0), G = new Geo((p) => 0.5 + 0.5 * smooth(1.25, 1.62, p.y) * (0.75 + 0.25 * smooth(0, 0.9, Math.hypot(p.x, p.z)))), bark = hsl(0.05, 0.32, 0.27), lean = new V3(0.12, 1.08, 0.05);
  G.tube(curve(new V3(0, 0, 0), lean, 0.0, 6, 0.065, 0.042, 0.03, R).map((e, k) => (k ? e : [e[0], e[1] * 1.4])), 7, bark);
  const ends = []; for (let k = 0; k < 4; k++) { const a = (k / 4) * 6.28 + R() * 0.8, end = new V3(lean.x + Math.cos(a) * (0.42 + R() * 0.22), 1.32 + R() * 0.08, lean.z + Math.sin(a) * (0.42 + R() * 0.22)); G.tube(curve(lean.clone(), end, 0.08, 4, 0.034, 0.012, 0.02, R), 5, bark); ends.push(end); }
  ends.push(lean.clone().setY(1.38)); const out = (p) => new V3((p.x - C.x) * 0.35, (p.y - C.y + 0.25) * 2.2, (p.z - C.z) * 0.35).normalize();
  for (let k = 0; k < 18; k++) { const a = R() * 6.28, r = Math.sqrt(R()) * 0.98, p = new V3(Math.cos(a) * r + lean.x * 0.6, 1.44 + 0.12 * (1 - r * r) + (R() - 0.5) * 0.06, Math.sin(a) * r + lean.z * 0.6);
    let e = ends[0], ed = 1e9; for (const s of ends) { const d = s.distanceToSquared(p); if (d < ed) { ed = d; e = s; } } if (r > 0.3) G.tube(curve(e, p, 0.02, 2, 0.012, 0.004, 0.01, R), 4, bark);
    for (let q = 0; q < 6; q++) { const c = p.clone().add(inBall(R).multiply(new V3(0.17, 0.06, 0.17))), n = UP.clone().addScaledVector(unit(R), 0.65).addScaledVector(out(c), 0.3).normalize(), [ax, ay] = across(n, R), s = 0.25 * (0.8 + R() * 0.4); G.card(c, ax.multiplyScalar(s), ay.multiplyScalar(s), CELL.needle, jitter(R, [0.29, 0.32, 0.18]), 1, (v) => out(v).multiplyScalar(0.8).addScaledVector(n, 0.2).normalize()); } }
  return G;
}

// an Italian cypress (Cupressus sempervirens): a dark flame some seven times as tall as it is wide, its sprays turned up, furrowed
// down its length; old (Karacaahmet's, Eyüp's): taller, the trunk bare and leaning a little below, the green in ragged clumps along it
function cypress(seed, old = false) {
  const R = rand(seed), H = old ? 4.55 : 3.9, base = old ? 0.64 : 0.22, phase = R() * 6.28;
  const bark = hsl(0.075, 0.22, 0.26), G = new Geo();
  const axis = (y) => {
    const t = y / H, lean = old ? 0.16 : 0.048;
    return new V3(lean * t * (t + 0.25 * Math.sin(7 * t)), y, lean * t * Math.sin(4 * t + phase));
  };
  G.tube(Array.from({ length: 6 }, (_, i) => [axis((base + 0.4) * i / 5), (old ? 0.059 : 0.043) * (i ? 1 - i * 0.11 : 1.48)]), 7, bark);
  // One continuous crown, with vertical folds. Let a few boughs of the older trees
  // spread away from it, without breaking the leader into a stack of separate tufts.
  const radius = (t, a) => {
    const foot = 0.44 + 0.56 * Math.sqrt(smooth(0, 0.16, t));
    const taper = Math.pow(Math.max(0, 1 - t ** 1.85), 0.82);
    const fold = 0.084 * Math.cos(7 * a + 3 * t) + 0.053 * Math.sin(4 * a - 6 * t);
    const branch = Math.sin(23 * t + phase + 2 * a) * Math.cos(9 * t - a);
    return (old ? 0.309 : 0.257) * foot * taper * (1 + fold + branch * (old ? 0.33 : 0.095));
  };
  const radial = a => new V3(Math.cos(a), 0, Math.sin(a));
  // A shaded interior closes pinholes, including in the small atlas pictures.
  const sides = 10, rings = 15, [u, v, U, V] = cellRect(CELL.bark);
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, c = axis(base + (H - base) * t);
    for (let j = 0; j <= sides; j++) {
      const a = 2 * Math.PI * j / sides, n = radial(a), k = G.P.length / 3;
      G.v(c.clone().addScaledVector(n, 0.76 * radius(t, a) + 0.002), n, u + (U - u) * j / sides, v + (V - v) * t, hsl(0.37, 0.36, 0.076 + 0.06 * t), 1);
      if (i && j) G.I.push(k - sides - 2, k - 1, k, k - sides - 2, k, k - sides - 1);
    }
  }
  // Overlapping pairs, each with a shadowed skirt and a yellow-green growing tip.
  // Stagger heights around the trunk so the paired sprays never form horizontal rings.
  for (let i = 0; i < 120; i++) {
    const t = (i + R()) / 120, a = i * 2.39996 + phase + R() * 0.26, n = radial(a);
    const r = radius(t, a), s = (0.14 + R() * 0.058) * (0.34 + 0.66 * Math.min(1, r / 0.21));
    const y = base + 0.075 + t * (H - base - 0.15), c = axis(y).addScaledVector(n, r * (0.85 + R() * 0.14));
    const across = UP.clone().cross(n), lift = 0.04 + R() * 0.21;
    const value = 0.105 + t * 0.065 + R() * 0.043;
    for (const tip of [false, true]) {
      const w = tip ? s * 0.69 : s, side = across.clone().addScaledVector(n, tip ? 0.49 : -0.27).normalize();
      const dir = UP.clone().addScaledVector(n, lift - 0.29 * t).addScaledVector(across, R() * 0.23 - 0.115);
      const p = c.clone().addScaledVector(UP, tip ? s * 0.84 : 0).addScaledVector(n, tip ? 0.11 * s : 0);
      const col = jitter(R, [tip ? 0.314 : 0.365, old ? 0.29 : 0.36, value * (tip ? 1.18 : 0.82)], 0.015, 0.04, 0.012);
      G.card(p, side.multiplyScalar(w), dir.multiplyScalar(w * 1.63), CELL.scale, col, 1,
        q => n.clone().addScaledVector(UP, 0.19 + t * 0.22).addScaledVector(across, q.clone().sub(c).dot(across) * 2).normalize());
    }
  }
  return G;
}

// a weeping willow: a dome, and long strands hanging from it nearly to the ground
function willow(seed) {
  const o = { c: [0, 1.12, 0], rad: [0.8, 0.42, 0.8], trunkH: 0.62, trunkR: 0.075, lean: [0.05, 0], limbs: 5, clusters: 26, cards: 5, spread: 0.16, size: 0.16, lobes: 0.15, low: 0.85, bark: [0.08, 0.2, 0.25], mix: [{ cell: CELL.narrow, col: [0.2, 0.45, 0.33], share: 1, tint: true }] };
  const G = crowned(o, seed), R = rand(seed + 9), C = new V3(...o.c);
  for (let k = 0; k < 64; k++) { const a = R() * 6.28, r = 0.45 + R() * 0.42, top = new V3(Math.cos(a) * r, 1.0 + (1 - r) * 0.5 + R() * 0.12, Math.sin(a) * r), len = 0.55 + R() * 0.45, n = new V3(Math.cos(a), 0.15, Math.sin(a)).normalize(), ax = n.clone().cross(UP).normalize().multiplyScalar(0.07 + R() * 0.03);
    const mid = top.clone().addScaledVector(UP, -len * 0.5).addScaledVector(n, 0.04), col = jitter(R, [0.19, 0.48, 0.36]); G.card(mid, ax, UP.clone().multiplyScalar(len * 0.5), CELL.strand, col, 1, (v) => v.clone().sub(C).setY(0.2).normalize().addScaledVector(n, 0.3).normalize()); }
  return G;
}

// a palm: a ringed trunk, a crown of fronds, the old ones hanging
function palm(seed) {
  const R = rand(seed), G = new Geo((p) => (p.y > 1.6 ? 0.7 + 0.3 * smooth(1.5, 2.0, p.y) : 0.85)), top = new V3(0.14, 1.78, -0.05);
  G.tube(curve(new V3(0, 0, 0), top, 0, 7, 0.085, 0.07, 0.015, R).map((e, k) => (k ? e : [e[0], e[1] * 1.25])), 8, hsl(0.08, 0.22, 0.33), CELL.bark, true);
  for (let k = 0; k < 22; k++) { const yaw = k * 2.4 + R() * 0.3, pitch = 0.95 - (k / 22) * 1.45 + (R() - 0.5) * 0.2, len = 0.78 + R() * 0.2, dir = new V3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)), side = UP.clone().cross(dir).normalize(), pts = []; let p = top.clone(), d = dir.clone();
    for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push([p.clone(), 0.2 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08)) * (1 - t * 0.3), side.clone().addScaledVector(UP, 0.12 * (i % 2 ? 1 : -1)).normalize()]); p.addScaledVector(d, len / 6); d.y -= 0.12 + (k / 22) * 0.1; d.normalize(); }
    const col = jitter(R, k > 17 ? [0.14, 0.35, 0.32] : [0.24, 0.42, 0.27]); G.strip(pts, CELL.frond, col, k > 17 ? 0 : 1, (v) => v.clone().sub(top).normalize().addScaledVector(UP, 0.8).normalize()); }
  return G;
}

// the kinds: [name, scale against the size the map gives, tree or bush, how it is made]
export const KINDS = [
  ['plane', 1.26, 'tree', (s) => crowned({ c: [0, 1.15, 0], rad: [1.0, 0.68, 1.0], trunkH: 0.62, trunkR: 0.085, lean: [0.06, -0.03], limbs: 6, clusters: 30, cards: 7, spread: 0.2, size: 0.21, lobes: 0.18, barkCell: CELL.pale, bark: [0.11, 0.12, 0.62], mix: [{ cell: CELL.broad, col: [0.25, 0.42, 0.25], share: 1, tint: true }] }, s)],
  ['linden', 1.1, 'tree', (s) => crowned({ c: [0, 1.12, 0], rad: [0.68, 0.82, 0.68], trunkH: 0.5, trunkR: 0.06, limbs: 5, clusters: 30, cards: 7, spread: 0.17, size: 0.17, lobes: 0.08, bark: [0.07, 0.15, 0.27], mix: [{ cell: CELL.heart, col: [0.23, 0.44, 0.27], share: 1, tint: true }] }, s)],
  ['chestnut', 1.14, 'tree', (s) => crowned({ c: [0, 1.08, 0], rad: [0.82, 0.78, 0.82], trunkH: 0.48, trunkR: 0.07, limbs: 5, clusters: 30, cards: 7, spread: 0.18, size: 0.19, lobes: 0.1, bark: [0.06, 0.2, 0.24], mix: [{ cell: CELL.palmate, col: [0.27, 0.46, 0.21], share: 0.9, tint: true }, { cell: CELL.bloom, col: [0.1, 0.25, 0.9], share: 0.1, size: 0.07, upright: true, outer: true }] }, s)],
  ['oak', 1.2, 'tree', (s) => crowned({ c: [0, 1.05, 0], rad: [0.95, 0.68, 0.9], trunkH: 0.5, trunkR: 0.085, lean: [-0.08, 0.05], limbs: 6, clusters: 30, cards: 7, spread: 0.2, size: 0.2, lobes: 0.3, bark: [0.07, 0.12, 0.22], mix: [{ cell: CELL.oak, col: [0.26, 0.38, 0.2], share: 1, tint: true }] }, s)],
  ['pine', 1.12, 'tree', (s) => stonePine(s)],
  ['cypress', 0.9, 'tree', (s) => cypress(s)],
  ['judas', 0.86, 'tree', (s) => crowned({ c: [0, 0.92, 0], rad: [0.66, 0.48, 0.66], trunkH: 0.5, trunkR: 0.055, stems: 3, splay: 0.16, limbs: 4, clusters: 24, cards: 6, spread: 0.17, size: 0.15, lobes: 0.2, bark: [0.03, 0.15, 0.18], mix: [{ cell: CELL.blossom, col: [0.92, 0.6, 0.6], share: 0.68 }, { cell: CELL.heart, col: [0.24, 0.42, 0.3], share: 0.32, tint: true }] }, s)],
  ['willow', 1.08, 'tree', (s) => willow(s)],
  ['palm', 1.2, 'tree', (s) => palm(s)],
  ['boxwood', 1.0, 'bush', (s) => crowned({ c: [0, 0.17, 0], rad: [0.24, 0.16, 0.24], trunkH: 0.04, trunkR: 0.02, clusters: 14, cards: 6, spread: 0.07, size: 0.085, low: 0.03, bark: [0.08, 0.2, 0.2], mix: [{ cell: CELL.small, col: [0.27, 0.42, 0.2], share: 1, tint: true }] }, s)],
  ['laurel', 1.0, 'bush', (s) => crowned({ c: [0, 0.3, 0], rad: [0.21, 0.29, 0.21], trunkH: 0.1, trunkR: 0.025, stems: 3, splay: 0.05, clusters: 16, cards: 6, spread: 0.08, size: 0.1, low: 0.06, lobes: 0.15, bark: [0.07, 0.2, 0.2], mix: [{ cell: CELL.narrow, col: [0.28, 0.38, 0.18], share: 1, tint: true }] }, s)],
  ['oleander', 1.0, 'bush', (s) => crowned({ c: [0, 0.33, 0], rad: [0.26, 0.22, 0.26], trunkH: 0.28, trunkR: 0.03, stems: 6, splay: 0.12, clusters: 16, cards: 6, spread: 0.08, size: 0.1, low: 0.12, lobes: 0.2, bark: [0.1, 0.2, 0.3], mix: [{ cell: CELL.narrow, col: [0.27, 0.36, 0.26], share: 0.72, tint: true }, { cell: CELL.bloom, col: [0.94, 0.62, 0.66], share: 0.28, size: 0.065, outer: true }] }, s)],
  ['rose', 1.0, 'bush', (s) => crowned({ c: [0, 0.16, 0], rad: [0.2, 0.14, 0.2], trunkH: 0.08, trunkR: 0.015, stems: 4, splay: 0.06, clusters: 13, cards: 6, spread: 0.07, size: 0.075, low: 0.03, lobes: 0.2, bark: [0.1, 0.3, 0.25], mix: [{ cell: CELL.small, col: [0.28, 0.4, 0.24], share: 0.72, tint: true }, { cell: CELL.rose, col: [0.98, 0.72, 0.42], share: 0.28, size: 0.05, outer: true }] }, s)],
  ['hydrangea', 1.0, 'bush', (s) => crowned({ c: [0, 0.2, 0], rad: [0.26, 0.19, 0.26], trunkH: 0.06, trunkR: 0.015, stems: 5, splay: 0.08, clusters: 14, cards: 6, spread: 0.08, size: 0.09, low: 0.04, lobes: 0.12, bark: [0.1, 0.3, 0.25], mix: [{ cell: CELL.heart, col: [0.26, 0.42, 0.28], share: 0.6, tint: true }, { cell: CELL.ball, col: [0.66, 0.42, 0.68], share: 0.4, size: 0.07, outer: true }] }, s)],
  ['oldcypress', 0.9, 'tree', (s) => cypress(s, true)],
];
export const KIND = Object.fromEntries(KINDS.map(([n], k) => [n, k]));

// a spruce (for the cold places): a straight trunk, tiers of boughs hanging outwards, narrowing to a point; snow on them if asked
function spruce(seed, snowy = false) {
  const R = rand(seed), H = 2.1, G = new Geo((p) => 0.55 + 0.45 * smooth(0.02, 0.5, Math.hypot(p.x, p.z))), bark = hsl(0.06, 0.3, 0.22), white = new THREE.Color('#f4f7fb');
  G.tube(curve(new V3(0, 0, 0), new V3(0, H * 0.96, 0), 0, 6, 0.06, 0.008, 0.008, R).map((e, k) => (k ? e : [e[0], e[1] * 1.4])), 6, bark);
  const tiers = 13;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1), y = H * (0.16 + 0.82 * t), rad = 0.62 * Math.pow(1 - t, 0.85) + 0.05, n = Math.max(4, Math.round(11 * (1 - t) + 4));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.283 + i * 1.9 + R() * 0.4, out = new V3(Math.cos(a), 0, Math.sin(a)), r = rad * (0.55 + R() * 0.45);
      const c = new V3(out.x * r * 0.62, y - r * 0.22 + (R() - 0.5) * 0.05, out.z * r * 0.62), dir = out.clone().addScaledVector(UP, -0.42 - R() * 0.2).normalize();
      const side = UP.clone().cross(out).normalize(), s = r * 0.62 + 0.05;
      let col = jitter(R, [0.39, 0.34, 0.15 + 0.05 * t], 0.015, 0.05, 0.02);
      if (snowy && R() < 0.5) col = col.lerp(white, 0.55 + R() * 0.3);
      G.card(c, side.multiplyScalar(s * 0.62), dir.multiplyScalar(s), CELL.needle, col, 1, (v) => out.clone().multiplyScalar(0.75).addScaledVector(UP, 0.55).normalize());
    }
  }
  return G;
}

// ---------------------------------------------------------------- what the game asks for
const MAKER = Object.fromEntries(KINDS.map(([name, , , make]) => [name, make]));
MAKER.spruce = (s) => spruce(s); MAKER.snowspruce = (s) => spruce(s, true);
// a prop's kind → the kinds of tree it may be: [kind, metres to its unit, wider by]
const CHOICE = {
  tree: [['plane', 5.4], ['linden', 5.6], ['chestnut', 5.6], ['oak', 5.4], ['plane', 5.0], ['linden', 5.2], ['oak', 5.8], ['judas', 5.0]],
  pine: [['pine', 6.6], ['pine', 7.2]],
  spruce: [['spruce', 5.6], ['spruce', 6.4]],
  snowspruce: [['snowspruce', 5.6], ['snowspruce', 6.4]],
  palm: [['palm', 5.4], ['palm', 6.2]],
  cypress: [['cypress', 2.9], ['cypress', 3.3], ['oldcypress', 2.6]],
  acacia: [['pine', 5.2, 1.5]],
  willow: [['willow', 5.6]],
  bush: [['boxwood', 7.5], ['laurel', 7], ['oleander', 7], ['rose', 8], ['hydrangea', 7.5], ['boxwood', 9]],
};
const VARIANTS = 2, shapes = new Map();
let material = null;
export function floraMaterial() {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ map: cardTexture(), vertexColors: true, side: THREE.DoubleSide, roughness: 0.86, alphaTest: 0.5 });
  material.color.setRGB(1.5, 1.58, 1.4);   // (brighter than a real wood: this is a toy world)
  material.userData.rich = true;      // (when meshes are joined, this one's pictures and colours go with it)
  // (far off, a card's picture is read small and its leaves thin out to nothing: they are filled in a little there)
  material.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', 'diffuseColor.a *= 1.0 + smoothstep(30.0, 220.0, vViewPosition.z) * 1.6;\n#include <alphatest_fragment>');
  };
  return material;
}
// a tree or a bush of a prop's kind, standing at the origin, in metres; seed 0..1 chooses which
export function floraModel(type, seed) {
  const list = CHOICE[type] || CHOICE.tree, [kind, metres, wide = 1] = list[Math.floor(seed * list.length) % list.length], variant = Math.floor(seed * 97) % VARIANTS;
  const key = kind + variant;
  if (!shapes.has(key)) shapes.set(key, MAKER[kind](1 + variant * 37 + kind.length * 11).geometry());
  const m = new THREE.Mesh(shapes.get(key), floraMaterial());
  m.scale.set(metres * wide, metres * (wide > 1 ? 0.82 : 1), metres * wide);
  return m;
}
export const floraShapes = () => [...shapes].map(([k, g]) => [k, g.index.count / 3]);
