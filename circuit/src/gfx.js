// The look: chunky shapes in physically based materials; thin outlines on the
// things that matter (landmarks) while building, none while racing. Small helpers that
// landmarks.js, props.js, world.js and car.js build everything from.
import * as THREE from '../vendor/three.module.min.js?v=3ebeea7.01011127';

export { THREE };

// Physically based materials: they take light, shadows and the sky's
// reflections. Cached by colour and options so a city stays a few materials.
const mats = new Map();
export function mat(color, opts) {
  if (color.isMaterial) return color;      // (a shape given its material, not a colour)
  let key = color;
  if (opts) { for (const k in opts) { key += JSON.stringify(opts); break; } }
  if (mats.has(key)) return mats.get(key);
  const m = new THREE.MeshStandardMaterial(opts ? { color, roughness: 0.78, metalness: 0, ...opts } : { color, roughness: 0.78, metalness: 0 });
  mats.set(key, m);
  return m;
}
// Windows: glass that is lit from inside when it gets dark. A model takes its window colour from
// here; of the two shades one stays dark at night, so a building's floors are not all lit alike.
export const GLASS = { lit: ['#bfe4ff', '#a9d6ff'], dark: ['#bfe4fe', '#a9d6fe'] };
let glow = 0;
// After dark a wall of windows is rooms, each lit or not by itself: squares on the wall, by where they are in the
// city (along the wall and up it, whichever way it faces). `glass`: a band of glass that shines already, and is
// only divided into its rooms; otherwise a plain wall, dark but for its lit windows.
const ROOMS = { value: 0 };
const ROOM_FS = (glass) => `#include <emissivemap_fragment>
  if (roomsOn > 0.0) {
    vec3 rp = cameraPosition - vViewPosition * mat3(viewMatrix) / dot(viewMatrix[0].xyz, viewMatrix[0].xyz), rn = normal * mat3(viewMatrix);
    if (abs(rn.y) < 0.5 * length(rn)) {
      vec2 side = normalize(vec2(-rn.z, rn.x)), at = vec2(dot(rp.xz, side) / ${glass ? '2.7' : '2.3'}, rp.y / ${glass ? '4.5' : '2.5'}), id = floor(at), f = abs(fract(at) - 0.5), w = fwidth(at) + 1e-4;
      float h = fract(sin(dot(vec4(id, floor(rn.xz / length(rn) * 3.7 + 0.5)), vec4(127.1, 311.7, 74.7, 19.3))) * 43758.5453), h2 = fract(h * 57.31);
      vec3 room = mix(vec3(1.0, 0.62, 0.28), vec3(0.86, 0.92, 1.0), step(0.78, h2)) * (0.45 + 0.75 * fract(h * 13.7));
      // (far off, where a window is less than a pixel, the wall has their mean light and does not flicker)
      float far = smoothstep(0.35, 0.9, max(w.x, w.y));
      ${glass
    ? 'totalEmissiveRadiance *= mix(1.0, mix(0.12 + 0.35 * h2, 1.15, step(0.38, h)) * (1.0 - 0.6 * smoothstep(0.44 - w.x, 0.44 + w.x, f.x)), roomsOn * (1.0 - far));'
    : `float pane = (1.0 - smoothstep(0.33 - w.x, 0.33 + w.x, f.x)) * (1.0 - smoothstep(0.27 - w.y, 0.27 + w.y, f.y));
      totalEmissiveRadiance += mix(room * pane * step(0.64, h), vec3(0.085, 0.062, 0.038), far) * 0.8 * roomsOn;`}
    }
  }`;
function rooms(m, glass) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.roomsOn = ROOMS;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float roomsOn;').replace('#include <emissivemap_fragment>', ROOM_FS(glass));
  };
  m.customProgramCacheKey = () => 'cm-rooms-' + glass;
  return m;
}
// a building's wall with windows that are lit after dark
const walls = new Set();
export function facade(color) {
  const m = mat(color, { roughness: 0.78 });
  if (!walls.has(m)) { walls.add(m); rooms(m, false); }
  return m;
}
export function setWindowGlow(k) {
  if (!walls.has('glass')) { walls.add('glass'); for (const c of GLASS.lit) rooms(mat(c), true); }
  glow = ROOMS.value = k;
  for (const c of GLASS.lit) { const m = mat(c); m.emissive.set('#ffcf7a'); m.emissiveIntensity = 1.2 * k; }
  // (the dark ones lose their daytime sky-blue too)
  for (const c of GLASS.dark) mat(c).color.set(c).lerp(new THREE.Color('#2b3a4d'), k * 0.8);
  for (const c of GLASS.lit) mat(c).color.set(c).lerp(new THREE.Color('#ffe2a8'), k * 0.6);
}
export function basic(color, opts) {
  let key = 'b' + color;
  if (opts) { for (const k in opts) { key += JSON.stringify(opts); break; } }
  if (mats.has(key)) return mats.get(key);
  const m = new THREE.MeshBasicMaterial(opts ? { color, ...opts } : { color });
  mats.set(key, m);
  return m;
}

const OUTLINE = new THREE.MeshBasicMaterial({ color: '#1b1b2f', side: THREE.BackSide });
// the cartoon outlines show while building and hide while racing
export function setOutlines(on) { OUTLINE.visible = on; }
// an inverted-hull outline as a child of mesh
export function outline(mesh, w = 0.06) {
  const o = new THREE.Mesh(mesh.geometry, OUTLINE);
  o.scale.setScalar(1 + w);
  o.castShadow = false;
  o.receiveShadow = false;
  o.userData.isOutline = true;
  o.raycast = () => {};
  mesh.add(o);
  return mesh;
}
export function outlineAll(group, w = 0.05) {
  const list = [];
  group.traverse((m) => { if (m.isMesh && !m.userData.noOutline) list.push(m); });
  for (const m of list) outline(m, w);
  return group;
}

const geos = new Map();
const geo = (key, make) => { if (!geos.has(key)) geos.set(key, make()); return geos.get(key); };

export function box(w, h, d, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0)), mat(color));
  m.position.set(x, y, z);
  return m;
}
export function cyl(rt, rb, h, color, seg = 12, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo(`c${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg).translate(0, h / 2, 0)), mat(color));
  m.position.set(x, y, z);
  return m;
}
export function cone(r, h, color, seg = 12, x = 0, y = 0, z = 0) { return cyl(0.001, r, h, color, seg, x, y, z); }
export function sphere(r, color, x = 0, y = 0, z = 0, seg = 14) {
  const m = new THREE.Mesh(geo(`s${r},${seg}`, () => new THREE.SphereGeometry(r, seg, Math.max(6, seg / 1.6 | 0))), mat(color));
  m.position.set(x, y, z);
  return m;
}
export function dome(r, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo(`d${r}`, () => new THREE.SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), mat(color));
  m.position.set(x, y, z);
  return m;
}
export function torus(r, tube, color, x = 0, y = 0, z = 0, arc = Math.PI * 2) {
  const m = new THREE.Mesh(geo(`t${r},${tube},${arc}`, () => new THREE.TorusGeometry(r, tube, 8, 28, arc)), mat(color));
  m.position.set(x, y, z);
  return m;
}
export function group(...children) {
  const g = new THREE.Group();
  for (const c of children) if (c) g.add(c);
  return g;
}
export function at(obj, x, y, z, ry = 0, s = 1) {
  obj.position.set(x, y, z);
  obj.rotation.y = ry;
  if (s !== 1) obj.scale.setScalar(s);
  return obj;
}

// a canvas-drawn texture
export function canvasTex(w, h, draw, repeat = null) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

// a word on a flat board (signs, the circuit's name)
export function textTex(text, { w = 512, h = 128, bg = '#ffffff', fg = '#1b1b2f', font = 'bold 72px system-ui, sans-serif' } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = parseInt(font.match(/(\d+)px/)[1], 10);
    while (size > 12 && g.measureText(text).width > w * 0.92) { size -= 4; g.font = font.replace(/\d+px/, size + 'px'); }
    g.fillText(text, w / 2, h / 2 + 4);
  });
}

// the sponsor's logo on a canvas (also used by the logo editor's preview)
export function drawLogo(g, sp, x, y, r) {
  g.save();
  g.translate(x, y);
  g.fillStyle = sp.bg;
  g.strokeStyle = '#1b1b2f';
  g.lineWidth = r * 0.08;
  g.beginPath();
  const poly = (n, rot = -Math.PI / 2, rr = r) => { for (let i = 0; i < n; i++) { const a = rot + (i / n) * Math.PI * 2; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.closePath(); };
  switch (sp.shape) {
    case 'none': break;
    case 'square': g.roundRect(-r * 0.9, -r * 0.9, r * 1.8, r * 1.8, r * 0.25); break;
    case 'diamond': poly(4, -Math.PI / 2, r * 1.05); break;
    case 'hexagon': poly(6, 0, r); break;
    case 'star': for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i / 10) * Math.PI * 2, rr = i % 2 ? r * 0.5 : r * 1.05; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.closePath(); break;
    case 'shield': g.moveTo(-r * 0.85, -r * 0.85); g.lineTo(r * 0.85, -r * 0.85); g.lineTo(r * 0.85, 0); g.quadraticCurveTo(r * 0.8, r * 0.7, 0, r); g.quadraticCurveTo(-r * 0.8, r * 0.7, -r * 0.85, 0); g.closePath(); break;
    default: g.arc(0, 0, r, 0, Math.PI * 2);
  }
  if (sp.shape !== 'none') { g.fill(); g.stroke(); }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (sp.icon) { g.font = `${r * (sp.text ? 0.7 : 1.1)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`; g.fillText(sp.icon, 0, sp.text ? -r * 0.22 : r * 0.06); }
  if (sp.text) {
    g.fillStyle = sp.fg;
    let size = r * 0.42;
    g.font = `900 ${size}px system-ui, sans-serif`;
    while (size > 8 && g.measureText(sp.text).width > r * 1.6) { size -= 2; g.font = `900 ${size}px system-ui, sans-serif`; }
    g.fillText(sp.text, 0, sp.icon ? r * 0.45 : 0);
  }
  if (sp.art) drawArt(g, sp.art, r);
  g.restore();
}

// What the player drew on the logo: shapes in units of the logo's radius
// (0,0 its centre). { k: kind, c: colour, w: thickness 0–2, f: filled, p: [x1, y1, x2, y2] (a pen: every point) }
export const ART_KINDS = ['pen', 'line', 'rect', 'ellipse', 'tri', 'star', 'heart'];
export const ART_WIDTHS = [0.05, 0.1, 0.18];
export function drawArt(g, art, r) {
  g.save();
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const s of art) {
    const p = s.p.map((v) => v * r);
    g.strokeStyle = g.fillStyle = s.c;
    g.lineWidth = ART_WIDTHS[s.w] * r;
    g.beginPath();
    if (s.k === 'pen') {
      g.moveTo(p[0], p[1]);
      if (p.length === 2) g.lineTo(p[0] + 0.01, p[1]);
      // through the midpoints, so a hand's line comes out smooth
      for (let i = 2; i < p.length - 2; i += 2) g.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
      if (p.length > 2) g.lineTo(p[p.length - 2], p[p.length - 1]);
      g.stroke();
      continue;
    }
    if (s.k === 'line') { g.moveTo(p[0], p[1]); g.lineTo(p[2], p[3]); g.stroke(); continue; }
    const x1 = Math.min(p[0], p[2]), x2 = Math.max(p[0], p[2]), y1 = Math.min(p[1], p[3]), y2 = Math.max(p[1], p[3]);
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = (x2 - x1) / 2, ry = (y2 - y1) / 2;
    if (s.k === 'rect') g.rect(x1, y1, x2 - x1, y2 - y1);
    else if (s.k === 'ellipse') g.ellipse(cx, cy, Math.max(rx, 0.1), Math.max(ry, 0.1), 0, 0, Math.PI * 2);
    else if (s.k === 'tri') { g.moveTo(cx, y1); g.lineTo(x2, y2); g.lineTo(x1, y2); g.closePath(); }
    else if (s.k === 'star') { for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i / 10) * Math.PI * 2, f = i % 2 ? 0.45 : 1; g.lineTo(cx + Math.cos(a) * rx * f, cy + 0.08 * ry + Math.sin(a) * ry * f * 1.05); } g.closePath(); }
    else if (s.k === 'heart') {
      g.moveTo(cx, y2);
      g.bezierCurveTo(cx - rx * 0.2, y2 - ry * 0.35, x1, cy + ry * 0.15, x1, y1 + ry * 0.5);
      g.bezierCurveTo(x1, y1 - ry * 0.05, cx - rx * 0.1, y1 - ry * 0.05, cx, y1 + ry * 0.35);
      g.bezierCurveTo(cx + rx * 0.1, y1 - ry * 0.05, x2, y1 - ry * 0.05, x2, y1 + ry * 0.5);
      g.bezierCurveTo(x2, cy + ry * 0.15, cx + rx * 0.2, y2 - ry * 0.35, cx, y2);
      g.closePath();
    }
    if (s.f) g.fill(); else g.stroke();
  }
  g.restore();
}

export function logoTex(sp, size = 256, bg = null) {
  return canvasTex(size, size, (g, w, h) => {
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
    drawLogo(g, sp, w / 2, h / 2, w * 0.4);
  });
}

// a sponsor banner: logo, then the text, on a long strip
export function bannerTex(sp, name) {
  return canvasTex(1024, 128, (g, w, h) => {
    g.fillStyle = sp.bg; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; g.fillRect(0, h - 10, w, 10); g.fillRect(0, 0, w, 10);
    for (let k = 0; k < 2; k++) {
      drawLogo(g, { ...sp, bg: '#ffffff' }, 80 + k * 512, h / 2, 48);
      g.fillStyle = sp.fg; g.font = '900 64px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText((sp.text || name || '').slice(0, 12).toUpperCase(), 150 + k * 512, h / 2 + 4);
    }
  });
}

// merge many small meshes of the same material into one draw call
export function mergeByMaterial(root, { includeOutlines = false } = {}) {
  const byMat = new Map();
  root.updateMatrixWorld(true);
  root.traverse((m) => {
    if (!m.isMesh) return;
    const isOut = !!(m.userData.isOutline || m.material === OUTLINE);
    if (m.material.side === THREE.BackSide && !(includeOutlines && isOut)) return;
    const key = m.material.uuid;
    if (!byMat.has(key)) byMat.set(key, { mat: m.material, geos: [], isOut });
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    byMat.get(key).geos.push(g);
  });
  const out = new THREE.Group();
  for (const { mat: mm, geos: gs, isOut } of byMat.values()) {
    let total = 0;
    for (const g of gs) total += g.attributes.position.count;
    const attrs = [['position', 3]];
    if (gs.every((g) => g.attributes.normal)) attrs.push(['normal', 3]);
    if ((mm.map || mm.userData.rich) && gs.every((g) => g.attributes.uv)) attrs.push(['uv', 2]);
    if ((mm.vertexColors || mm.userData.rich) && gs.every((g) => g.attributes.color)) attrs.push(['color', 3]);
    const bg = new THREE.BufferGeometry();
    for (const [name, size] of attrs) {
      const arr = new Float32Array(total * size);
      let o = 0;
      for (const g of gs) { arr.set(g.attributes[name].array, o * size); o += g.attributes.position.count; }
      bg.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    for (const g of gs) g.dispose();
    bg.computeBoundingSphere();
    const mesh = new THREE.Mesh(bg, mm);
    if (isOut) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.isOutline = true;
      mesh.raycast = () => {};
    }
    out.add(mesh);
  }
  return out;
}
