// The 3D world of one circuit: sky, the painted plot, the road with its
// kerbs, bridges and pit lane, the start lights, and everything standing on
// the plot. The editor and the race both look at it; the editor asks for
// partial rebuilds (just the road, just the ground, just the props) as the
// child builds.
import { THREE, mat, basic, box, cyl, sphere, group, canvasTex, textTex, logoTex, bannerTex, mergeByMaterial } from './gfx.js';
import { build, pointAt, wrap, gridSlot, pitRange, ahead, nearest, PLOT, HALF, STEP } from './track.js';
import { decodeGround, GRID, GROUND, groundAt } from './circuit.js';
import { CITY, BIOMES } from './cities.js';
import { propModel } from './props.js';
import { zonesOf } from './sim.js';

const MERGE = new Set(['tree', 'palm', 'pine', 'cypress', 'acacia', 'bush', 'house', 'block', 'skyscraper', 'tyres', 'wall', 'fountain', 'statue']);
const ROAD_Y = 0.12;

const GROUND_COL = { 1: '#4fb4ff', 2: '#f2dc9b', 3: '#b9b2a6', 4: '#e4e1da', 5: '#7cc95a' };

export class World {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.3, 5000);
    this.camera.position.set(0, 500, 500);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(this.camera);
    this.hemi = new THREE.HemisphereLight('#ffffff', '#88aa66', 1.6);
    this.sun = new THREE.DirectionalLight('#ffffff', 2.2);
    this.sun.position.set(300, 600, 200);
    this.scene.add(this.hemi, this.sun);
    this.layers = {};
    for (const k of ['sky', 'ground', 'road', 'props', 'live', 'cars', 'fx', 'editor']) {
      this.layers[k] = new THREE.Group();
      this.scene.add(this.layers[k]);
    }
    this.animated = [];
    this.flagMeshes = [];
    this.lightsOn = 0;
    this.t = 0;
    this.circuit = null;
    this.T = null;
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  clear(layer) {
    const g = this.layers[layer];
    while (g.children.length) {
      const c = g.children.pop();
      c.traverse((o) => { if (o.geometry && o.userData.own) o.geometry.dispose(); if (o.material && o.userData.ownMat) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
    }
  }

  // everything, for a circuit
  setCircuit(c) {
    this.circuit = c;
    this.city = CITY[c.city];
    this.biome = BIOMES[this.city?.biome] || BIOMES.temperate;
    this.buildSky();
    this.buildGround();
    this.buildTrack();
    this.buildProps();
    this.setWeather(c.rules.weather);
  }

  // ---- sky -----------------------------------------------------------------------

  buildSky() {
    this.clear('sky');
    const [top, bottom] = this.biome.sky;
    const geo = new THREE.SphereGeometry(2400, 24, 12);
    const cols = [], ct = new THREE.Color(top), cb = new THREE.Color(bottom);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = Math.max(0, p.getY(i) / 2400);
      const c = cb.clone().lerp(ct, Math.pow(k, 0.6));
      cols.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.skyMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    this.skyMesh.userData.own = true;
    this.layers.sky.add(this.skyMesh);
    this.sunDisc = new THREE.Mesh(new THREE.CircleGeometry(90, 24), new THREE.MeshBasicMaterial({ color: '#fff6b0', fog: false }));
    this.sunDisc.position.set(900, 1300, -1500);
    this.sunDisc.lookAt(0, 0, 0);
    this.layers.sky.add(this.sunDisc);
    // puffy clouds
    this.clouds = new THREE.Group();
    const cm = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#bbbbbb' });
    for (let i = 0; i < 16; i++) {
      const c = new THREE.Group();
      for (let k = 0; k < 5; k++) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(20 + Math.random() * 18, 10, 7), cm);
        s.position.set(k * 24 - 48, Math.random() * 12, (Math.random() - 0.5) * 30);
        c.add(s);
      }
      const a = Math.random() * Math.PI * 2, r = 600 + Math.random() * 900;
      c.position.set(Math.cos(a) * r, 220 + Math.random() * 160, Math.sin(a) * r);
      this.clouds.add(c);
    }
    this.layers.sky.add(this.clouds);
    this.scene.fog = new THREE.Fog(bottom, 700, 2300);
  }

  // ---- the plot ----------------------------------------------------------------------

  groundCanvas() {
    const g = decodeGround(this.circuit.ground);
    this.ground = g;
    const S = 1024, cell = S / GRID;
    if (!this.gcan) { this.gcan = document.createElement('canvas'); this.gcan.width = this.gcan.height = S; }
    const ctx = this.gcan.getContext('2d');
    const base = this.biome.ground, base2 = this.biome.ground2;
    ctx.filter = 'none';
    ctx.fillStyle = base; ctx.fillRect(0, 0, S, S);
    // mown stripes
    ctx.fillStyle = base2; ctx.globalAlpha = 0.35;
    for (let i = 0; i < S; i += 64) ctx.fillRect(i, 0, 32, S);
    ctx.globalAlpha = 1;
    // cells (soft edges)
    ctx.filter = 'blur(5px)';
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const v = g[j * GRID + i];
      if (!v) continue;
      ctx.fillStyle = GROUND_COL[v];
      ctx.fillRect(i * cell - 1, j * cell - 1, cell + 2, cell + 2);
    }
    ctx.filter = 'none';
    // doodles on top: waves, flowers, tiles, pebbles
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const v = g[j * GRID + i];
      const x = i * cell, y = j * cell;
      if (v === GROUND.water) {
        ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2;
        ctx.beginPath(); const yy = y + cell * (0.3 + ((i * 7 + j * 3) % 5) / 10);
        ctx.moveTo(x + 3, yy); ctx.quadraticCurveTo(x + cell / 2, yy - 4, x + cell - 3, yy); ctx.stroke();
      } else if (v === GROUND.flowers) {
        for (let k = 0; k < 4; k++) { ctx.fillStyle = ['#ff6b9d', '#ffd23b', '#ffffff', '#b06bff'][(i + j + k) % 4]; ctx.beginPath(); ctx.arc(x + ((k * 37 + i * 13) % cell), y + ((k * 23 + j * 17) % cell), 2.6, 0, 7); ctx.fill(); }
      } else if (v === GROUND.plaza) {
        ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 1; ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
      } else if (v === GROUND.gravel || v === GROUND.sand) {
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(x + ((k * 41 + i * 11) % cell), y + ((k * 29 + j * 7) % cell), 1.2, 0, 7); ctx.fill(); }
      }
    }
    return this.gcan;
  }

  buildGround() {
    this.clear('ground');
    const can = this.groundCanvas();
    this.groundTex = new THREE.CanvasTexture(can);
    this.groundTex.colorSpace = THREE.SRGBColorSpace;
    this.groundTex.anisotropy = 8;
    const plot = new THREE.Mesh(new THREE.PlaneGeometry(PLOT, PLOT).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: this.groundTex }));
    plot.userData.own = true;
    this.layers.ground.add(plot);
    // the land beyond the plot, and the sea where the city has one
    const beyond = new THREE.Mesh(new THREE.RingGeometry(PLOT * 0.7, 2600, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: this.biome.ground }));
    beyond.position.y = -0.2;
    beyond.userData.own = true;
    this.layers.ground.add(beyond);
    const w = this.city?.water;
    const sea = new THREE.MeshLambertMaterial({ color: '#4fb4ff' });
    const seaRect = (x, z, sx, sz) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz).rotateX(-Math.PI / 2), sea); m.position.set(x, -0.1, z); m.userData.own = true; this.layers.ground.add(m); };
    const far = 2600, band = 7 * (PLOT / GRID);
    if (w === 'N') seaRect(0, -HALF - far / 2 + band, far * 2, far);
    if (w === 'S') seaRect(0, HALF + far / 2 - band, far * 2, far);
    if (w === 'W') seaRect(-HALF - far / 2 + band, 0, far, far * 2);
    if (w === 'E') seaRect(HALF + far / 2 - band, 0, far, far * 2);
    if (w === 'river') {
      const z = (GRID * 0.88 + 0.5) * (PLOT / GRID) - HALF;
      seaRect(-HALF - far / 2, z, far, 75); seaRect(HALF + far / 2, z, far, 75);
    }
    if (w === 'bay') seaRect(HALF + far / 2 - 150, HALF + far / 2 - 150, far, far);
  }

  // repaint after the brush (cheap: the canvas only)
  repaintGround() {
    if (!this.groundTex) return this.buildGround();
    this.groundCanvas();
    this.groundTex.needsUpdate = true;
  }

  // ---- the road --------------------------------------------------------------------------

  buildTrack() {
    this.clear('road');
    this.flagMeshes = this.flagMeshes.filter((f) => f.userData.prop);
    this.startLights = null;
    const c = this.circuit;
    this.T = build(c.track, { pitU: c.pitU, startU: c.startU });
    const T = this.T;
    if (!T) return;
    const L = this.layers.road;
    const ground = decodeGround(c.ground);
    const asphalt = roadTexture();
    const half = T.width / 2;

    // the ribbon
    L.add(ribbon(T, -half, half, ROAD_Y, new THREE.MeshLambertMaterial({ map: asphalt, side: THREE.DoubleSide }), 1 / 24));
    // kerbs on corners (inside always, outside on the sharp ones) and the child's own
    const kerbTex = canvasTex(64, 64, (g) => { g.fillStyle = '#e83a3a'; g.fillRect(0, 0, 64, 32); g.fillStyle = '#ffffff'; g.fillRect(0, 32, 64, 32); }, [1, 1]);
    kerbTex.wrapS = kerbTex.wrapT = THREE.RepeatWrapping;
    const kerbMat = new THREE.MeshLambertMaterial({ map: kerbTex, side: THREE.DoubleSide });
    const kerbOn = new Int8Array(T.n * 2); // [i*2 + (side>0)]
    if (c.autoKerbs) {
      for (let i = 0; i < T.n; i++) {
        const k = T.k[i];
        if (Math.abs(k) > 1 / 110) kerbOn[i * 2 + (k > 0 ? 1 : 0)] = 1;
        if (Math.abs(k) > 1 / 45) kerbOn[i * 2 + (k > 0 ? 0 : 1)] = 1;
      }
    }
    for (const kb of c.kerbs) {
      const ci = Math.round(kb.u * T.n), span = Math.round(kb.len / STEP / 2);
      for (let o = -span; o <= span; o++) kerbOn[wrap(T, ci + o) * 2 + (kb.side > 0 ? 1 : 0)] = 1;
    }
    for (const side of [0, 1]) {
      let run = [];
      const flush = () => { if (run.length > 2) L.add(ribbon(T, side ? half : -half - 1.8, side ? half + 1.8 : -half, ROAD_Y + 0.03, kerbMat, 1 / 3, run)); run = []; };
      for (let i = 0; i <= T.n; i++) { if (kerbOn[(i % T.n) * 2 + side] && T.h[i % T.n] < 1) run.push(i % T.n); else flush(); }
      flush();
    }
    // the start line, the grid boxes
    {
      const chk = canvasTex(128, 32, (g) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(i * 8, j * 8, 8, 8); } });
      const s = T.start;
      const line = new THREE.Mesh(new THREE.PlaneGeometry(T.width, 3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: chk }));
      line.position.set(T.x[s], T.h[s] + ROAD_Y + 0.05, T.y[s]);
      line.rotation.y = -Math.atan2(T.ty[s], T.tx[s]) + Math.PI / 2;
      L.add(line);
      for (let k = 0; k < 12; k++) {
        const g = gridSlot(T, k), p = pointAt(T, g.f, g.lat);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 3.4).rotateX(-Math.PI / 2), basic('#ffffff'));
        m.position.set(p.x + p.tx * 2.4, p.h + ROAD_Y + 0.05, p.y + p.ty * 2.4);
        m.rotation.y = -Math.atan2(p.ty, p.tx) + Math.PI / 2;
        L.add(m);
      }
      this.buildStartGantry(L, T, s);
    }
    // bridges: pillars under raised road and road over water; rails along both
    const pillar = new THREE.CylinderGeometry(1.2, 1.4, 1, 8).translate(0, 0.5, 0);
    for (let i = 0; i < T.n; i += 5) {
      const water = groundAt(ground, T.x[i], T.y[i]) === GROUND.water;
      if (T.h[i] < 1.5 && !water) continue;
      for (const s of [-1, 1]) {
        const p = new THREE.Mesh(pillar, mat('#c9c9c9'));
        const hh = T.h[i] + ROAD_Y + (water ? 2 : 0);
        p.scale.y = hh + 1; p.position.set(T.x[i] + T.nx[i] * s * (half - 1.5), -1, T.y[i] + T.ny[i] * s * (half - 1.5));
        L.add(p);
      }
    }
    const railIdx = [];
    for (let i = 0; i < T.n; i++) if (T.h[i] > 1.2 || groundAt(ground, T.x[i], T.y[i]) === GROUND.water) railIdx.push(i);
    if (railIdx.length) {
      // the deck's underside and side walls
      L.add(ribbon(T, -half - 0.6, -half, ROAD_Y + 1.0, mat('#e0e0e0', { side: THREE.DoubleSide }), 1, railIdx, true));
      L.add(ribbon(T, half, half + 0.6, ROAD_Y + 1.0, mat('#e0e0e0', { side: THREE.DoubleSide }), 1, railIdx, true));
    }
    // the pit lane, its wall and the garages
    this.buildPits(L, T);
    // Overtake / DRS activation lines
    if (c.rules.overtake !== 'none') {
      for (const zi of zonesOf(c, T)) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(T.width, 1.2).rotateX(-Math.PI / 2), basic(c.rules.overtake === 'drs' ? '#22c55e' : '#ff5fd8'));
        m.position.set(T.x[zi], T.h[zi] + ROAD_Y + 0.06, T.y[zi]);
        m.rotation.y = -Math.atan2(T.ty[zi], T.tx[zi]) + Math.PI / 2;
        L.add(m);
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, 2.4), new THREE.MeshBasicMaterial({ map: textTex(c.rules.overtake === 'drs' ? 'DRS' : '⚡ OVERTAKE', { bg: c.rules.overtake === 'drs' ? '#22c55e' : '#ff5fd8', fg: '#ffffff' }), side: THREE.DoubleSide }));
        const out = -Math.sign(T.k[zi] || 1);
        sign.position.set(T.x[zi] + T.nx[zi] * out * (half + 5), T.h[zi] + 3.5, T.y[zi] + T.ny[zi] * out * (half + 5));
        sign.rotation.y = -Math.atan2(T.ty[zi], T.tx[zi]) + Math.PI / 2;
        L.add(sign, box(0.3, 2.3, 0.3, '#666', sign.position.x, T.h[zi], sign.position.z));
      }
    }
    // the child's bridges over the track, with the sponsor's banner
    const banner = bannerTex(c.sponsor, c.name);
    for (const gt of c.gantries) {
      const i = wrap(T, Math.round(gt.u * T.n));
      const g = new THREE.Group();
      g.add(box(2, 9, 2, '#c9c9c9', 0, 0, half + 2), box(2, 9, 2, '#c9c9c9', 0, 0, -half - 2));
      g.add(box(3, 3, T.width + 6, '#d9dde3', 0, 9, 0));
      for (const sx of [-1.55, 1.55]) {
        const b = new THREE.Mesh(new THREE.PlaneGeometry(T.width + 6, 2.6), new THREE.MeshBasicMaterial({ map: banner, side: THREE.DoubleSide }));
        b.position.set(sx, 10.5, 0); b.rotation.y = Math.PI / 2;
        g.add(b);
      }
      g.position.set(T.x[i], T.h[i], T.y[i]);
      g.rotation.y = -Math.atan2(T.ty[i], T.tx[i]);
      L.add(g);
    }
    // marshal posts along the outside, every ~300 m
    for (let d = 150; d < T.length - 100; d += 300) {
      const i = wrap(T, T.start + Math.round(d / STEP));
      if (T.h[i] > 1) continue;
      const out = T.k[i] > 0 ? -1 : 1;
      const x = T.x[i] + T.nx[i] * out * (half + 9), y = T.y[i] + T.ny[i] * out * (half + 9);
      if (groundAt(ground, x, y) === GROUND.water) continue;
      const m = propModel({ t: 'marshal', x, y, r: -Math.atan2(T.ty[i], T.tx[i]) + (out > 0 ? Math.PI : 0), s: 1 }, this.city?.biome);
      m.userData.trackI = i;
      L.add(m);
      m.traverse((o) => { if (o.userData.flag) { o.userData.trackI = i; this.flagMeshes.push(o); } });
    }
    // the circuit's name on a big sign near the start
    {
      const s = wrap(T, T.start + 12);
      const side = -T.pit.side;
      const sign = new THREE.Group();
      const board = new THREE.Mesh(new THREE.PlaneGeometry(26, 6.5), new THREE.MeshBasicMaterial({ map: textTex((c.name || '').toUpperCase() || '🏁', { w: 1024, h: 256, bg: '#1b1b2f', fg: '#ffffff', font: '900 150px system-ui, sans-serif' }), side: THREE.DoubleSide }));
      board.position.y = 9;
      const logo = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.MeshBasicMaterial({ map: logoTex(c.sponsor), transparent: true, side: THREE.DoubleSide }));
      logo.position.set(-17, 9, 0.1);
      sign.add(board, logo, box(0.8, 6, 0.8, '#666', -10, 0, 0), box(0.8, 6, 0.8, '#666', 10, 0, 0));
      sign.position.set(T.x[s] + T.nx[s] * side * (half + 14), T.h[s], T.y[s] + T.ny[s] * side * (half + 14));
      sign.rotation.y = -Math.atan2(T.ty[s], T.tx[s]) + (side > 0 ? Math.PI : 0);
      L.add(sign);
    }
  }

  buildStartGantry(L, T, s) {
    const g = new THREE.Group();
    const half = T.width / 2;
    g.add(box(1.5, 9, 1.5, '#3b3f4a', 0, 0, half + 1.5), box(1.5, 9, 1.5, '#3b3f4a', 0, 0, -half - 1.5), box(1.6, 2.6, T.width + 4, '#1b1b2f', 0, 8, 0));
    const lights = [];
    for (let k = 0; k < 5; k++) {
      const z = -4 + k * 2;
      for (const x of [-0.85, 0.85]) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), new THREE.MeshBasicMaterial({ color: '#331111' }));
        m.position.set(x, 9.3, z);
        g.add(m);
        lights.push({ m, k });
      }
    }
    g.position.set(T.x[s], T.h[s], T.y[s]);
    g.rotation.y = -Math.atan2(T.ty[s], T.tx[s]);
    L.add(g);
    this.startLights = lights;
    this.setStartLights(this.lightsOn);
  }

  // n red lights on (0..5); 'go' turns them all off; 'green' for the parade
  setStartLights(n) {
    this.lightsOn = n;
    if (!this.startLights) return;
    for (const { m, k } of this.startLights) m.material.color.set(n === 'green' ? '#22ff55' : k < n ? '#ff2020' : '#331111');
  }

  buildPits(L, T) {
    const pr = pitRange(T), side = T.pit.side, off = T.pit.offset;
    const idx = [];
    for (let i = pr.entry, n = 0; n < T.n; i = wrap(T, i + 1), n++) { idx.push(i); if (i === pr.exit) break; }
    if (idx.length < 10) return;
    const len = idx.length, ramp = Math.round(40 / STEP);
    const latAt = (k) => (k < ramp ? side * (T.width * 0.2 + (off - T.width * 0.2) * (k / ramp)) : k > len - 1 - ramp ? side * (off - (off - T.width * 0.2) * ((k - (len - 1 - ramp)) / ramp)) : side * off);
    // pit lane surface
    const pos = [], uv = [], ind = [];
    idx.forEach((i, k) => {
      const lat = latAt(k);
      for (const s of [-3.5, 3.5]) {
        pos.push(T.x[i] + T.nx[i] * (lat + s), T.h[i] + ROAD_Y - 0.02, T.y[i] + T.ny[i] * (lat + s));
        uv.push(s > 0 ? 1 : 0, k / 6);
      }
      if (k) { const a = (k - 1) * 2; ind.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(ind);
    geo.computeVertexNormals();
    const pm = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: '#7d828c', side: THREE.DoubleSide }));
    pm.userData.own = true;
    L.add(pm);
    // the pit wall between the track and the lane
    const wallIdx = idx.slice(ramp + 2, len - ramp - 2);
    if (wallIdx.length > 2) {
      const half = T.width / 2;
      L.add(ribbon(T, side > 0 ? half + 2.2 : -half - 3, side > 0 ? half + 3 : -half - 2.2, ROAD_Y + 1.1, mat('#f4f4f4', { side: THREE.DoubleSide }), 1, wallIdx, true));
    }
    // garages: a row of boxes behind the lane, one per team colour
    const cols = ['#ff3b3b', '#2f7bff', '#ffd23b', '#22c55e', '#ff8a00', '#a855f7', '#00d1d1', '#ff5fb7', '#ffffff', '#1f2937'];
    let gi = 0;
    for (let k = ramp + 3; k < len - ramp - 3; k += 3) {
      const i = idx[k];
      const lat = side * (off + 8.5);
      const b = box(11, 6, 10, '#e7e9ee', 0, 0, 0);
      b.position.set(T.x[i] + T.nx[i] * lat, T.h[i], T.y[i] + T.ny[i] * lat);
      b.rotation.y = -Math.atan2(T.ty[i], T.tx[i]);
      const door = box(11.2, 4.4, 0.4, cols[gi++ % cols.length], 0, 0, 0);
      door.position.copy(b.position).add(new THREE.Vector3(-T.nx[i] * side * 5.1, 0, -T.ny[i] * side * 5.1));
      door.rotation.y = b.rotation.y;
      L.add(b, door);
    }
    this.pitIdx = idx;
  }

  // ---- props -----------------------------------------------------------------------------

  buildProps(skip = null) {
    this.clear('props');
    this.clear('live');
    this.animated = [];
    this.flagMeshes = this.flagMeshes.filter((f) => !f.userData.prop);
    const biome = this.city?.biome;
    const merged = new THREE.Group();
    for (const p of this.circuit.props) {
      if (p === skip) continue;
      const m = propModel(p, biome);
      if (MERGE.has(p.t)) { merged.add(m); continue; }
      // a hotel on the road: lift it so the road goes underneath
      this.layers.live.add(m);
      m.traverse((o) => {
        if (o.userData.spin) this.animated.push(o);
        if (o.userData.flag) { o.userData.prop = true; this.flagMeshes.push(o); }
        if (o.userData.crowd) this.animated.push(o);
      });
    }
    const mm = mergeByMaterial(merged);
    mm.traverse((o) => { if (o.geometry) o.userData.own = true; });
    this.layers.props.add(mm);
  }

  // ---- weather ---------------------------------------------------------------------------

  setWeather(w) {
    this.weather = w;
    this.clear('fx');
    const night = w === 'night';
    this.hemi.intensity = night ? 0.45 : w === 'rain' ? 1.1 : 1.6;
    this.sun.intensity = night ? 0.25 : w === 'rain' ? 0.9 : 2.2;
    if (this.skyMesh) {
      const tint = night ? '#0b1640' : w === 'rain' ? '#8a96a8' : w === 'snow' ? '#dfe8f5' : null;
      this.skyMesh.material.color.set(tint || '#ffffff');
      this.skyMesh.material.vertexColors = !tint;
      this.skyMesh.material.needsUpdate = true;
      this.scene.fog.color.set(night ? '#0b1640' : w === 'rain' ? '#8a96a8' : w === 'snow' ? '#e8eef7' : this.biome.sky[1]);
      this.sunDisc.visible = w === 'sun';
      this.sunDisc.material.color.set(night ? '#f4f4ff' : '#fff6b0');
      if (night) { this.sunDisc.visible = true; }
    }
    if (this.clouds) this.clouds.children.forEach((c) => c.children.forEach((s) => s.material.color.set(w === 'rain' ? '#9aa3ad' : '#ffffff')));
    if (w === 'rain' || w === 'snow') {
      const n = 2500, pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 160; pos[i * 3 + 1] = Math.random() * 60; pos[i * 3 + 2] = (Math.random() - 0.5) * 160; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.precip = new THREE.Points(g, new THREE.PointsMaterial({ color: w === 'rain' ? '#cfe3ff' : '#ffffff', size: w === 'rain' ? 0.35 : 0.7, transparent: true, opacity: 0.8 }));
      this.precip.userData.own = true;
      this.layers.fx.add(this.precip);
    } else this.precip = null;
    if (night) {
      // street lamps along the road
      const T = this.T;
      if (T) for (let i = 0; i < T.n; i += 14) {
        const out = T.k[i] > 0 ? -1 : 1, half = T.width / 2 + 4;
        const x = T.x[i] + T.nx[i] * out * half, z = T.y[i] + T.ny[i] * out * half;
        const lamp = group(cyl(0.2, 0.25, 8, '#555', 6), sphere(0.8, '#fff3b0', 0, 8.3, 0, 8));
        lamp.children[1].material = basic('#fff3b0');
        lamp.position.set(x, T.h[i], z);
        this.layers.fx.add(lamp);
      }
    }
  }

  // ---- every frame -----------------------------------------------------------------------

  update(dt, race = null) {
    this.t += dt;
    for (const o of this.animated) {
      if (o.userData.spin) o.rotation.z += o.userData.spin * dt;
      if (o.userData.crowd) o.position.y = Math.abs(Math.sin(this.t * 6 + o.id)) * (race && race.phase !== 'grid' ? 0.4 : 0.1);
    }
    if (this.clouds) this.clouds.rotation.y += dt * 0.003;
    if (this.precip) {
      const p = this.precip.geometry.attributes.position;
      const fall = this.weather === 'rain' ? 40 : 6;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) - fall * dt;
        if (y < 0) y += 60;
        p.setY(i, y);
        if (this.weather === 'snow') p.setX(i, p.getX(i) + Math.sin(this.t + i) * dt);
      }
      p.needsUpdate = true;
      this.precip.position.set(this.camera.position.x, this.camera.position.y - 30, this.camera.position.z);
    }
    // marshals wave yellow near trouble, chequered at the end
    if (race && this.T) {
      for (const f of this.flagMeshes) {
        const i = f.userData.trackI;
        let col = null;
        if (race.leaderDone) col = 'chequered';
        else if (i != null && race.yellows.some((y) => ahead(this.T, i, y.i) < 250 || ahead(this.T, y.i, i) < 60)) col = '#ffd23b';
        else if (race.phase === 'lights' || (race.raceT0 && race.t - race.raceT0 < 4)) col = '#22c55e';
        f.visible = !!col;
        if (col) {
          f.material = col === 'chequered' ? chequeredMat() : basic(col);
          f.rotation.z = Math.sin(this.t * 9) * 0.5;
        }
      }
    } else for (const f of this.flagMeshes) f.visible = false;
  }

  // the plot point under a screen position (x, y in −1..1), on the ground
  pick(ndcX, ndcY, height = 0) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -height);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    return { x: hit.x, y: hit.z };
  }

  // nearest road point to a plot point (for tools that work on the road)
  roadAt(x, y) {
    if (!this.T) return null;
    const q = nearest(this.T, x, y);
    return { ...q, u: q.i / this.T.n };
  }
}

let chq = null;
function chequeredMat() {
  if (!chq) chq = new THREE.MeshBasicMaterial({ map: canvasTex(32, 32, (g) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(i * 8, j * 8, 8, 8); } }) });
  return chq;
}

let roadTex = null;
function roadTexture() {
  if (roadTex) return roadTex;
  roadTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#5d6270'; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 900; k++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    g.fillStyle = '#ffffff'; g.fillRect(6, 0, 8, h); g.fillRect(w - 14, 0, 8, h);
  });
  roadTex.wrapS = THREE.ClampToEdgeWrapping; roadTex.wrapT = THREE.RepeatWrapping;
  return roadTex;
}

// a strip along the track between lateral offsets a..b; `only` limits it to
// some samples (runs of consecutive ones), `wall` makes it stand up
function ribbon(T, a, b, y, material, vScale, only = null, wall = false) {
  const idx = only || Array.from({ length: T.n + 1 }, (_, i) => i % T.n);
  const pos = [], uv = [], ind = [];
  let v = 0, prev = -1, vi = 0;
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    const cont = prev >= 0 && (wrap(T, prev + 1) === i);
    if (k && !cont) prev = -1;
    const bank = T.bank[i];
    for (const [lat, u] of [[a, 0], [b, 1]]) {
      const yy = T.h[i] + y + lat * bank * 0.5;
      pos.push(T.x[i] + T.nx[i] * lat, wall ? yy : yy, T.y[i] + T.ny[i] * lat);
      uv.push(u, v * vScale);
    }
    if (wall) {
      for (const [lat, u] of [[a, 0], [b, 1]]) {
        pos.push(T.x[i] + T.nx[i] * lat, T.h[i] + y - 1.1, T.y[i] + T.ny[i] * lat);
        uv.push(u, v * vScale);
      }
    }
    const per = wall ? 4 : 2;
    if (prev >= 0) {
      const p0 = vi - per, p1 = vi;
      ind.push(p0, p0 + 1, p1, p0 + 1, p1 + 1, p1);
      if (wall) {
        ind.push(p0, p1, p0 + 2, p1, p1 + 2, p0 + 2);
        ind.push(p0 + 1, p0 + 3, p1 + 1, p1 + 1, p0 + 3, p1 + 3);
      }
    }
    vi += per;
    v += STEP;
    prev = i;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(ind);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, material);
  m.userData.own = true;
  return m;
}
