// Procedural textures for the realistic look: asphalt (colour, bumps,
// roughness), grass grain, water ripples, carbon fibre, barriers, the catch
// fence, clouds and smoke. All drawn on canvases at start-up – nothing to
// download. Each is made once and shared.
import { THREE } from './gfx.js?v=86109f1.12311430';

const cache = new Map();
const once = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };

// tileable value noise in 0..1, a few octaves
function fbm(N, octaves = 5, seed = 1, base = 4) {
  const out = new Float32Array(N * N);
  let s = seed * 9301 + 49297;
  const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const G = base << o;
    const lat = new Float32Array(G * G);
    for (let i = 0; i < lat.length; i++) lat[i] = rnd();
    for (let y = 0; y < N; y++) {
      const fy = (y / N) * G, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < N; x++) {
        const fx = (x / N) * G, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
        const a = lat[(y0 % G) * G + (x0 % G)], b = lat[(y0 % G) * G + ((x0 + 1) % G)];
        const c = lat[((y0 + 1) % G) * G + (x0 % G)], d = lat[((y0 + 1) % G) * G + ((x0 + 1) % G)];
        out[y * N + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
    total += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function canvas(N, M = N) { const c = document.createElement('canvas'); c.width = N; c.height = M; return c; }
function tex(c, { srgb = true, repeat = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  t.userData.shared = true;
  return t;
}
// a normal map from a height field
function normalCanvas(h, N, strength) {
  const c = canvas(N), g = c.getContext('2d'), img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const l = h[y * N + ((x - 1 + N) % N)], r = h[y * N + ((x + 1) % N)];
    const u = h[((y - 1 + N) % N) * N + x], d = h[((y + 1) % N) * N + x];
    let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const k = (y * N + x) * 4;
    img.data[k] = (nx * 0.5 + 0.5) * 255; img.data[k + 1] = (ny * 0.5 + 0.5) * 255; img.data[k + 2] = (nz * 0.5 + 0.5) * 255; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// Asphalt across the road's width (u: 0 = left edge, 1 = right edge),
// repeating along it: the grain, a darker rubbered line, white edge lines.
export function asphalt() {
  return once('asphalt', () => {
    const N = 512;
    const grain = fbm(N, 6, 3, 8), blot = fbm(N, 3, 7, 2);
    const col = canvas(N), g = col.getContext('2d'), img = g.createImageData(N, N);
    const rough = canvas(N), gr = rough.getContext('2d'), rimg = gr.createImageData(N, N);
    const h = new Float32Array(N * N);
    let s = 17;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, u = x / N;
      const stone = rnd() < 0.06 ? (rnd() - 0.3) * 40 : 0;
      // (the rubbered line is not in the picture: the road's material wears it in along the racing line)
      let v = 62 + (grain[i] - 0.5) * 34 + (blot[i] - 0.5) * 18 + stone;
      let r = 0.86 + (grain[i] - 0.5) * 0.2;
      const edge = (u > 0.022 && u < 0.046) || (u > 0.954 && u < 0.978);
      if (edge) { v = 222 + (grain[i] - 0.5) * 30; r = 0.55; }
      h[i] = grain[i] * 0.7 + (stone ? 0.3 : 0);
      const k = i * 4;
      img.data[k] = v; img.data[k + 1] = v + 1; img.data[k + 2] = v + 4; img.data[k + 3] = 255;
      rimg.data[k] = rimg.data[k + 1] = rimg.data[k + 2] = Math.max(0, Math.min(255, r * 255)); rimg.data[k + 3] = 255;
    }
    g.putImageData(img, 0, 0); gr.putImageData(rimg, 0, 0);
    const map = tex(col), roughnessMap = tex(rough, { srgb: false }), normalMap = tex(normalCanvas(h, N, 3), { srgb: false });
    for (const t of [map, roughnessMap, normalMap]) t.wrapS = THREE.ClampToEdgeWrapping;
    return { map, roughnessMap, normalMap };
  });
}

// pit lane and plaza concrete
export function concrete() {
  return once('concrete', () => {
    const N = 256, n = fbm(N, 5, 11, 4);
    const c = canvas(N), g = c.getContext('2d'), img = g.createImageData(N, N);
    for (let i = 0; i < N * N; i++) { const v = 140 + (n[i] - 0.5) * 40; img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v + 3; img.data[i * 4 + 3] = 255; }
    g.putImageData(img, 0, 0);
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 2; g.strokeRect(0, 0, N, N);
    return { map: tex(c), normalMap: tex(normalCanvas(n, N, 2), { srgb: false }) };
  });
}

// Grain around 0.5 that multiplies the ground colour up close. Red: only what is fine, for the sheets that repeat
// every few metres (anything broad in them would come round with each tile, and the ground looks woven). Green: the
// broad and the fine, for the one sheet that repeats seldom.
export function groundDetail() {
  return once('groundDetail', () => {
    const N = 256, f = fbm(N, 3, 11, 32), a = fbm(N, 6, 5, 8), b = fbm(N, 3, 9, 4);
    const c = canvas(N), g = c.getContext('2d'), img = g.createImageData(N, N);
    for (let i = 0; i < N * N; i++) { const v = (0.5 + (a[i] - 0.5) * 0.55 + (b[i] - 0.5) * 0.25) * 255; img.data[i * 4] = f[i] * 255; img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
    g.putImageData(img, 0, 0);
    return tex(c, { srgb: false });
  });
}

export function waterNormal() {
  return once('waterNormal', () => { const N = 256; return tex(normalCanvas(fbm(N, 5, 21, 4), N, 6), { srgb: false }); });
}

export function carbon() {
  return once('carbon', () => {
    const N = 64, c = canvas(N), g = c.getContext('2d');
    g.fillStyle = '#16171a'; g.fillRect(0, 0, N, N);
    for (let y = 0; y < N; y += 8) for (let x = 0; x < N; x += 8) {
      const odd = ((x + y) / 8) % 2;
      const gr = g.createLinearGradient(x, y, odd ? x + 8 : x, odd ? y : y + 8);
      gr.addColorStop(0, '#1d1f23'); gr.addColorStop(0.5, '#2b2e34'); gr.addColorStop(1, '#1d1f23');
      g.fillStyle = gr; g.fillRect(x + 0.5, y + 0.5, 7, 7);
    }
    const t = tex(c); t.repeat.set(6, 6); return t;
  });
}

// energy-absorbing barrier blocks: blue, white, red with dark seams
export function barrier() {
  return once('barrier', () => {
    const c = canvas(256, 64), g = c.getContext('2d');
    ['#1f4fbf', '#f2f2f2', '#d22b2b', '#f2f2f2'].forEach((col, i) => { g.fillStyle = col; g.fillRect(i * 64, 0, 64, 64); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(i * 64, 0, 3, 64); g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(i * 64 + 3, 0, 61, 6); });
    return tex(c);
  });
}

// diamond wire mesh (alpha-tested)
export function fence() {
  return once('fence', () => {
    const N = 64, c = canvas(N), g = c.getContext('2d');
    g.strokeStyle = 'rgba(190,195,200,1)'; g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(N, N); g.moveTo(N, 0); g.lineTo(0, N); g.moveTo(-N / 2, N / 2); g.lineTo(N / 2, -N / 2); g.moveTo(N / 2, N * 1.5); g.lineTo(N * 1.5, N / 2); g.stroke();
    return tex(c);
  });
}

// a soft cumulus puff for billboard clouds
export function cloud(seed = 0) {
  return once('cloud' + seed, () => {
    const W = 256, H = 128, c = canvas(W, H), g = c.getContext('2d');
    let s = 31 + seed * 7;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let k = 0; k < 26; k++) {
      const x = W * (0.18 + rnd() * 0.64), y = H * (0.45 + (rnd() - 0.5) * 0.35), r = 18 + rnd() * 34;
      const gr = g.createRadialGradient(x, y - r * 0.2, 1, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.6, 'rgba(246,248,252,0.55)'); gr.addColorStop(1, 'rgba(235,240,248,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    // flatter, greyer bottoms
    const sh = g.createLinearGradient(0, H * 0.4, 0, H);
    sh.addColorStop(0, 'rgba(160,170,185,0)'); sh.addColorStop(1, 'rgba(150,160,178,0.55)');
    g.globalCompositeOperation = 'source-atop'; g.fillStyle = sh; g.fillRect(0, 0, W, H);
    return tex(c, { repeat: false });
  });
}

// A soft white shape, worked out number by number and not drawn on a canvas: Safari gives the thin parts of a canvas
// back in every colour there is (as 4, 255, 4 for white), and stretched over the road that was a carpet of confetti.
function white(N, alpha) {
  const d = new Uint8Array(N * N * 4).fill(255);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) d[(y * N + x) * 4 + 3] = Math.round(255 * Math.max(0, Math.min(1, alpha((x + 0.5) / N, (y + 0.5) / N))));
  const t = new THREE.DataTexture(d, N, N);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.userData.shared = true; t.needsUpdate = true;
  return t;
}
// the same for a picture drawn on a canvas in white alone: how solid it is at each point is kept, the colour is said again
export function whiteOf(c) {
  const W = c.width, H = c.height, src = c.getContext('2d').getImageData(0, 0, W, H).data, d = new Uint8Array(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[(y * W + x) * 4 + 3] = src[((H - 1 - y) * W + x) * 4 + 3];   // (a canvas is stored from the top down)
  const t = new THREE.DataTexture(d, W, H);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
export function puff() {
  return once('puff', () => white(64, (x, y) => { const r = Math.hypot(x - 0.5, y - 0.5) * 2; return r < 0.45 ? 1 - (r / 0.45) * 0.5 : 0.5 * (1 - (r - 0.45) / 0.55); }));
}

// a wheel rim with spokes (for the wheel's face)
export function rim() {
  return once('rim', () => {
    const N = 128, c = canvas(N), g = c.getContext('2d'), m = N / 2;
    g.fillStyle = '#0d0e10'; g.fillRect(0, 0, N, N);
    g.fillStyle = '#2a2d33'; g.beginPath(); g.arc(m, m, m * 0.96, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#5a5f68'; g.lineWidth = 9;
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; g.beginPath(); g.moveTo(m + Math.cos(a) * 12, m + Math.sin(a) * 12); g.lineTo(m + Math.cos(a + 0.25) * m * 0.92, m + Math.sin(a + 0.25) * m * 0.92); g.stroke(); }
    g.fillStyle = '#16181c'; g.beginPath(); g.arc(m, m, m * 0.3, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#c9ccd2'; g.beginPath(); g.arc(m, m, m * 0.12, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#3c4048'; g.lineWidth = 4; g.beginPath(); g.arc(m, m, m * 0.95, 0, Math.PI * 2); g.stroke();
    // (a bright machined lip round the rim's edge, as the wheels have)
    g.strokeStyle = '#9aa0aa'; g.lineWidth = 2; g.beginPath(); g.arc(m, m, m * 0.9, 0, Math.PI * 2); g.stroke();
    return tex(c, { repeat: false });
  });
}
// The same rim spinning too fast to see its spokes: each ring of it the average of all round it, as a
// camera sees a wheel at speed (car.js blends it in as the wheel turns faster than a frame can show).
export function rimBlur() {
  return once('rimBlur', () => {
    const src = rim().image, N = src.width, m = N / 2, d = src.getContext('2d').getImageData(0, 0, N, N).data;
    const B = N, sum = new Float32Array(B * 4);
    const ring = (x, y) => Math.min(B - 1, Math.floor(Math.hypot(x + 0.5 - m, y + 0.5 - m) * 2));
    // (averaged as light, not as the screen's numbers: a blur of light and dark spokes is not too dark)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const k = (y * N + x) * 4, r = ring(x, y) * 4;
      for (let c = 0; c < 3; c++) sum[r + c] += (d[k + c] / 255) ** 2.2;
      sum[r + 3]++;
    }
    const c = canvas(N), g = c.getContext('2d'), img = g.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const k = (y * N + x) * 4, r = ring(x, y) * 4, n = Math.max(1, sum[r + 3]);
      for (let ch = 0; ch < 3; ch++) img.data[k + ch] = Math.round(255 * (sum[r + ch] / n) ** (1 / 2.2));
      img.data[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return tex(c, { repeat: false });
  });
}

// a falling raindrop, for the rain's points
export function streak() {
  return once('streak', () => white(32, (x, y) => (Math.abs(x - 0.5) < 1 / 32 ? 0.9 * (1 - Math.abs(y - 0.5) * 2) : 0)));
}
