// The globe on the home screen: a cartoon Earth with pins for featured, selected and saved cities.
// Drag to spin it, pinch or scroll to zoom, tap a pin (or its label).
import { THREE } from './gfx.js?v=9d8f270.12271950';
import { LAND } from './land.js?v=9d8f270.12271950';
import { CITIES, flagOf } from './cities.js?v=9d8f270.12271950';

const R = 100;
const HEAD = 5.5;                   // how high a pin's head stands
const DRAG = 3, SPIN_IN = 2.4;      // how soon a spin runs out (a second's share), and the first one's speed
const PIN = { plain: new THREE.Color('#ff3b3b'), made: new THREE.Color('#22c55e'), sel: new THREE.Color('#ffd23b') };

// the soft light round the pin of a city that has a circuit of one's own
function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,255,255,0.45)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function earthTexture() {
  const W = 2048, H = 1024;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, '#3d9be9'); grd.addColorStop(0.5, '#4fb4ff'); grd.addColorStop(1, '#3d9be9');
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  // little waves in the sea
  g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 2;
  for (let k = 0; k < 500; k++) {
    const x = (k * 733) % W, y = (k * 389) % H;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 8, y - 5, x + 16, y); g.stroke();
  }
  const X = (lon) => ((lon + 180) / 360) * W, Y = (lat) => ((90 - lat) / 180) * H;
  const rings = LAND.split('|').map((r) => r.split(' ').map((p) => p.split(',').map(Number)));
  const landPath = new Path2D();
  for (const r of rings) r.forEach(([lon, lat], i) => (i ? landPath.lineTo(X(lon), Y(lat)) : landPath.moveTo(X(lon), Y(lat))));
  // a sandy beach, then the land, then a dark outline (reuses 1 Path2D instead of rebuilding 4×)
  g.lineJoin = 'round'; g.strokeStyle = '#f2dc9b'; g.lineWidth = 9; g.stroke(landPath);
  g.fillStyle = '#6cc65a'; g.fill(landPath, 'evenodd');
  // deserts and snow, painted loosely by latitude
  g.save(); g.clip(landPath, 'evenodd');
  g.fillStyle = 'rgba(240, 210, 130, 0.75)';
  for (const [lon, lat, rx, ry] of [[15, 23, 300, 70], [45, 24, 130, 50], [133, -25, 150, 60], [-112, 33, 60, 30], [100, 42, 160, 30]]) { g.beginPath(); g.ellipse(X(lon), Y(lat), rx, ry, 0, 0, 7); g.fill(); }
  g.fillStyle = 'rgba(40, 140, 60, 0.6)';
  for (const [lon, lat, rx, ry] of [[-60, -5, 130, 70], [22, 0, 90, 50], [110, 0, 100, 40]]) { g.beginPath(); g.ellipse(X(lon), Y(lat), rx, ry, 0, 0, 7); g.fill(); }
  g.fillStyle = '#ffffff'; g.fillRect(0, Y(-62), W, H); g.fillRect(0, 0, W, Y(72));
  g.restore();
  g.strokeStyle = 'rgba(30, 60, 30, 0.6)'; g.lineWidth = 2.5; g.stroke(landPath);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// a few soft clouds, drawn once: puffs in drifting banks, fewer over the deserts' latitudes
function cloudTexture() {
  const W = 1024, H = 512, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 46; k++) {
    const x = rnd() * W, y = H * (0.14 + 0.72 * rnd()), n = 5 + Math.floor(rnd() * 7), big = 9 + rnd() * 15;
    const squash = 1 / Math.max(0.35, Math.cos((0.5 - y / H) * Math.PI));   // (as wide on the ball near the poles as at its middle)
    for (let i = 0; i < n; i++) {
      const px = x + (i - n / 2) * big * 0.95 * squash, py = y + (rnd() - 0.5) * big * 0.9, r = big * (0.55 + rnd() * 0.6);
      for (const ox of [-W, 0, W]) {
        g.save(); g.translate(px + ox, py); g.scale(squash, 0.7);
        const grd = g.createRadialGradient(0, 0, 0, 0, 0, r);
        grd.addColorStop(0, 'rgba(255,255,255,0.75)'); grd.addColorStop(0.55, 'rgba(255,255,255,0.45)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd; g.fillRect(-r, -r, 2 * r, 2 * r);
        g.restore();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

// the air round the globe: a rim of light on the ball itself, and a glow outside it that fades into the dark
const AIR_VS = 'varying vec3 vN, vP; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vP = normalize(-p.xyz); gl_Position = projectionMatrix * p; }';
const airMat = (side, fragment) => new THREE.ShaderMaterial({ vertexShader: AIR_VS, fragmentShader: `varying vec3 vN, vP; void main() { ${fragment} }`, side, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

const toVec = (lat, lon, r = R) => {
  const phi = (90 - lat) * Math.PI / 180, th = (lon + 180) * Math.PI / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
};

export class Globe {
  constructor(renderer, labelLayer, maxSaves) {
    this.renderer = renderer;
    this.labels = labelLayer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 1, 3000);
    this.dist = 330;
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#335577', 2.2));
    const sun = new THREE.DirectionalLight('#ffffff', 1.4);
    sun.position.set(200, 300, 400);
    this.scene.add(sun);
    // a starry, deep-blue background
    this.scene.background = new THREE.Color('#14244d');
    // (many faint ones and a few bright; round, in a cold, a white and a warm light, and they turn very slowly)
    this.stars = new THREE.Group();
    this.scene.add(this.stars);
    const dot = glowTexture(), tints = ['#cfe0ff', '#ffffff', '#ffeccc'].map((x) => new THREE.Color(x));
    for (const [n, size, opacity] of [[1300, 2.4, 0.75], [240, 4.2, 0.9], [36, 8, 1]]) {
      const sp = new Float32Array(n * 3), sc = new Float32Array(n * 3), v = new THREE.Vector3();
      for (let i = 0; i < n; i++) { v.randomDirection().multiplyScalar(1200 + Math.random() * 400).toArray(sp, i * 3); tints[i % 3].toArray(sc, i * 3); }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); sg.setAttribute('color', new THREE.BufferAttribute(sc, 3));
      this.stars.add(new THREE.Points(sg, new THREE.PointsMaterial({ map: dot, vertexColors: true, size: size * Math.min(2, devicePixelRatio || 1), sizeAttenuation: false, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending })));
    }
    this.earth = new THREE.Group();
    this.scene.add(this.earth);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), new THREE.MeshLambertMaterial({ map: earthTexture() }));
    this.earth.add(ball);
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(R * 1.012, 48, 32), new THREE.MeshLambertMaterial({ map: cloudTexture(), transparent: true, opacity: 0.8, depthWrite: false }));
    this.earth.add(this.clouds);
    this.scene.add(
      new THREE.Mesh(new THREE.SphereGeometry(R * 1.014, 64, 48), airMat(THREE.FrontSide, 'float k = pow(1.0 - max(0.0, dot(vN, vP)), 3.0); gl_FragColor = vec4(vec3(0.45, 0.78, 1.0) * k * 0.75, 1.0);')),
      new THREE.Mesh(new THREE.SphereGeometry(R * 1.17, 64, 48), airMat(THREE.BackSide, 'float k = pow(clamp(-dot(vN, vP) * 1.75, 0.0, 1.0), 2.6); gl_FragColor = vec4(vec3(0.28, 0.60, 1.0) * k * 0.85, 1.0);')),
    );
    // pins: all their sticks in one draw and all their heads in another
    this.pins = [];
    this.made = new Map();
    this.glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: '#b6ff8a', transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    this.t = 0;
    const N = CITIES.length + maxSaves + 1;
    this.sticks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.25, 5, 6).translate(0, 2.5, 0), new THREE.MeshLambertMaterial({ color: '#ffffff' }), N);
    this.heads = new THREE.InstancedMesh(new THREE.SphereGeometry(1.6, 16, 12).translate(0, HEAD, 0), new THREE.MeshPhongMaterial({ color: '#ffffff', shininess: 60, specular: '#555555' }), N);
    this.sticks.frustumCulled = this.heads.frustumCulled = false;
    this.earth.add(this.sticks, this.heads);
    for (const c of CITIES) this.addPin(c);
    this.sticks.count = this.heads.count = this.pins.length;
    this.pinScale = 0;
    // it comes to rest with Europe in front (half a turn's push, which runs out: update)
    this.rot = { x: 0.6, y: -1.95 - SPIN_IN / DRAG };
    this.vel = { x: 0, y: SPIN_IN };           // (radians a second)
    this.selected = null;
    this.target = null;
    this.active = false;
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._at = { x: 0, y: 0, facing: 0 };
    this.home = 330; this.zoomGoal = 0; this.held = false; this.touched = false;
    this._topInset = 80;
    this._shown = [];
    this._placed = [];
  }

  addPin(c) {
    const p = new THREE.Group();
    const pos = toVec(c.lat, c.lon);
    p.position.copy(pos);
    p.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pos.clone().normalize());
    // (the light of a city with a circuit of one's own: there for every pin, shown for those: setMade)
    const glow = new THREE.Sprite(this.glowMat);
    glow.position.y = HEAD; glow.scale.setScalar(11); glow.visible = false;
    p.add(glow);
    this.earth.add(p);
    const el = document.createElement('button');
    el.className = 'pin-label';
    const flag = document.createElement('span'), title = document.createElement('span');
    flag.className = 'flag';
    flag.textContent = flagOf(c.cc);
    title.textContent = c.name;
    el.append(flag, title);
    el.addEventListener('click', (e) => { e.stopPropagation(); this.onPick && this.onPick(c); });
    this.labels.appendChild(el);
    this.pins.push({ c, p, el, glow, up: pos.clone().normalize(), shown: true, tx: -9999, ty: -9999, isSel: false });
  }

  attach(el) {
    this.el = el;
    let drag = null, pinch = null, moved = 0;
    const pts = new Map();
    this.handlers = {
      pointerdown: (e) => {
        if (!this.active) return;
        document.activeElement?.blur?.();        // (the phone's keyboard goes when the globe is touched)
        el.classList.add('grabbing');
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: this.dist }; }
        drag = { x: e.clientX, y: e.clientY, t: performance.now() };
        moved = 0;
        this.target = null; this.zoomGoal = 0; this.held = true; this.vel = { x: 0, y: 0 };
        el.setPointerCapture(e.pointerId);
      },
      pointermove: (e) => {
        if (!this.active || !pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && pts.size === 2) {
          const [a, b] = [...pts.values()];
          this.zoomTo(pinch.dist * pinch.d / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)));
          return;
        }
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        moved += Math.abs(dx) + Math.abs(dy);
        const k = 0.005 * (this.dist / 330);
        this.rot.y += dx * k; this.rot.x = Math.max(-1.3, Math.min(1.3, this.rot.x + dy * k));
        const dt = Math.max(4, performance.now() - drag.t) / 1000;
        // (what the finger lets go with: its speed over the last few moves, not of one jumpy one)
        this.vel = { x: this.vel.x * 0.6 + (dy * k) / dt * 0.4, y: this.vel.y * 0.6 + (dx * k) / dt * 0.4 };
        drag = { x: e.clientX, y: e.clientY, t: performance.now() };
      },
      pointerup: (e) => {
        if (!this.active) return;
        pts.delete(e.pointerId);
        if (!pts.size) { el.classList.remove('grabbing'); this.held = false; }
        if (pts.size < 2) pinch = null;
        // (held still before it was let go: it stays where it is)
        if (drag && performance.now() - drag.t > 90) this.vel = { x: 0, y: 0 };
        if (moved < 8 && drag && e.type === 'pointerup') this.tap(e);
        drag = null;
      },
      wheel: (e) => { if (!this.active) return; e.preventDefault(); this.zoomTo((this.zoomGoal || this.dist) * Math.exp(Math.max(-120, Math.min(120, e.deltaY)) * (e.ctrlKey ? 0.008 : 0.0016)), true); },
    };
    el.addEventListener('pointerdown', this.handlers.pointerdown);
    el.addEventListener('pointermove', this.handlers.pointermove);
    el.addEventListener('pointerup', this.handlers.pointerup);
    el.addEventListener('pointercancel', this.handlers.pointerup);
    el.addEventListener('wheel', this.handlers.wheel, { passive: false });
  }

  tap(e) {
    const r = this.el.getBoundingClientRect();
    // (the pin nearest the finger, within a finger's width: the heads themselves are a few pixels on a phone)
    const x = e.clientX - r.left, y = e.clientY - r.top;
    // A tap between labels in detailed mode explores the surface itself.
    // Transform the ray hit back into the rotating Earth's coordinates.
    if (this.onExplore) {
      const ray = new THREE.Raycaster();
      ray.setFromCamera({ x: 2 * x / r.width - 1, y: 1 - 2 * y / r.height }, this.camera);
      const hit = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), R), new THREE.Vector3());
      if (hit) {
        this.earth.worldToLocal(hit).normalize();
        this.onExplore({ lat: Math.asin(hit.y) * 180 / Math.PI, lon: Math.atan2(-hit.z, hit.x) * 180 / Math.PI });
      }
      return;
    }
    let best = null, bd = e.pointerType === 'mouse' ? 18 : 30;
    for (const p of this.pins) {
      const at = this.headAt(p);
      if (at.facing < 0.12) continue;
      const d = Math.hypot(at.x - x, at.y - y);
      if (d < bd) { bd = d; best = p; }
    }
    if (best && this.onPick) this.onPick(best.c);
  }
  // where a pin's head is on the screen, and how much it faces us (0 at the globe's edge, 1 in the middle)
  headAt(p) {
    const v = this._v.copy(p.up).multiplyScalar(R + HEAD * this.pinScale).applyMatrix4(this.earth.matrixWorld), o = this._at;
    o.facing = v.z / (v.length() || 1);
    v.project(this.camera);
    o.x = (v.x * 0.5 + 0.5) * this.w; o.y = (-v.y * 0.5 + 0.5) * this.h;
    return o;
  }
  zoomTo(d, soft = false) {
    d = Math.max(150, Math.min(720, d));
    if (soft) this.zoomGoal = d; else { this.zoomGoal = 0; this.dist = d; }
    this.touched = true;
  }
  // the pins, at a size that suits how near the globe is (they do not swell as one zooms in), the chosen one larger
  placePins() {
    const m = this._m, one = this._s;
    this.pins.forEach((p, i) => {
      const s = this.pinScale * (p.c.id === this.selected?.id ? 1.5 : 1);
      m.compose(p.p.position, p.p.quaternion, one.set(s, s, s));
      this.sticks.setMatrixAt(i, m); this.heads.setMatrixAt(i, m);
      p.glow.position.y = HEAD * s;
    });
    this.sticks.instanceMatrix.needsUpdate = this.heads.instanceMatrix.needsUpdate = true;
  }

  // spin the globe to put a city in front
  focus(c) {
    this.selected = c;
    // rotation that brings (lat, lon) to face +z
    this.target = { x: c.lat * Math.PI / 180, y: -(c.lon + 90) * Math.PI / 180 };
    this.vel = { x: 0, y: 0 };
    this.zoomGoal = 0;
    this.paint();
  }

  // The cities one has already made a circuit in: a green pin with a soft light that breathes,
  // and a flag on the label, which also keeps its place when labels crowd.
  setMade(cities) {
    this.made = new Map(cities.map((c) => [c.id, c]));
    this.paint();
  }
  paint() {
    // Only the extra pins change. Keep their count bounded even after
    // browsing hundreds of cities without building any circuits.
    const wanted = new Map(this.made);
    if (this.selected) wanted.set(this.selected.id, this.selected);
    for (const c of CITIES) wanted.delete(c.id);
    for (let i = this.pins.length - 1; i >= CITIES.length; i--) {
      const pin = this.pins[i];
      const next = wanted.get(pin.c.id);
      if (next && next.lat === pin.c.lat && next.lon === pin.c.lon && next.name === pin.c.name) {
        wanted.delete(pin.c.id);
        continue;
      }
      pin.el.remove();
      this.earth.remove(pin.p);
      this.pins.splice(i, 1);
    }
    for (const c of wanted.values()) this.addPin(c);
    this.sticks.count = this.heads.count = this.pins.length;
    this.pins.forEach((p, i) => {
      const made = this.made.has(p.c.id);
      this.heads.setColorAt(i, p.c.id === this.selected?.id ? PIN.sel : made ? PIN.made : PIN.plain);
      p.glow.visible = made;
      p.el.classList.toggle('made', made);
    });
    this.heads.instanceColor.needsUpdate = true;
    this.pinScale = 0;                         // (placed again: the chosen one is larger)
  }

  setTopInset(bottomPx) { this._topInset = bottomPx; if (this.w) this.fit(); }
  // The globe in the middle of the room the title leaves, and as large as that room (until one zooms by hand). On
  // a screen held upright it may reach a little past the sides.
  fit() {
    const w = this.w, h = this.h, top = Math.min(this._topInset, h * 0.42), half = Math.tan((this.camera.fov * Math.PI) / 360);
    const room = Math.min((h - top) / h, (w / h) * 1.12);
    this.home = Math.max(300, Math.min(620, (R * 1.12) / Math.sin(Math.atan(half * room))));
    if (!this.touched && !this.selected) this.dist = this.home;
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, 0, -top * 0.5, w, h);
  }
  resize(w, h) {
    this.w = w; this.h = h;
    const head = document.querySelector('.home-top');
    if (head && this.labels) {
      // (at the globe only: in the editor or a race the title is not laid out, and measures nothing)
      const b = head.getBoundingClientRect();
      if (b.height) this._topInset = b.bottom - this.labels.getBoundingClientRect().top;
    }
    this.fit();
  }

  update(dt) {
    // (the light breathes, mildly: a little larger and brighter, every three seconds)
    this.t += dt;
    if (this.made.size) {
      const breath = 0.5 + 0.5 * Math.sin(this.t * 2.1);
      this.glowMat.opacity = 0.42 + 0.26 * breath;
      const sc = (10 + 2.5 * breath) * (this.pinScale || 1);
      for (let i = 0; i < this.pins.length; i++) if (this.pins[i].glow.visible) this.pins[i].glow.scale.setScalar(sc);
    }
    if (this.target) {
      let dy = this.target.y - this.rot.y;
      while (dy > Math.PI) dy -= 2 * Math.PI;
      while (dy < -Math.PI) dy += 2 * Math.PI;
      this.rot.y += dy * Math.min(1, dt * 4);
      this.rot.x += (this.target.x - this.rot.x) * Math.min(1, dt * 4);
      this.dist += (this.home * 0.7 - this.dist) * Math.min(1, dt * 2);
    } else if (!this.held) {
      // (by the clock and not by the frame: the same on a screen of any rate)
      this.rot.y += this.vel.y * dt; this.rot.x = Math.max(-1.3, Math.min(1.3, this.rot.x + this.vel.x * dt));
      const k = Math.exp(-DRAG * dt);
      this.vel.x *= k; this.vel.y = this.vel.y * k + (this.selected || this.touched ? 0 : 0.03) * (1 - k);
    }
    if (this.zoomGoal) {
      this.dist += (this.zoomGoal - this.dist) * Math.min(1, dt * 12);
      if (Math.abs(this.zoomGoal - this.dist) < 0.3) this.zoomGoal = 0;
    }
    this.clouds.rotation.y += dt * 0.006;
    this.stars.rotation.y += dt * 0.002;
    const ps = Math.max(0.5, Math.min(1.1, this.dist / 330));
    if (Math.abs(ps - this.pinScale) > 0.01) { this.pinScale = ps; this.placePins(); }
    this.earth.rotation.set(this.rot.x, this.rot.y, 0, 'XYZ');
    this.camera.position.set(0, 0, this.dist);
    this.camera.lookAt(0, 0, 0);
    this.earth.updateMatrixWorld(true);
    // labels: only on the near side, zero per-frame Vector3 allocs & zero forced synchronous reflow!
    this.camera.updateMatrixWorld();
    const shown = this._shown, placed = this._placed;
    shown.length = 0; placed.length = 0;
    const w = this.w, h = this.h;
    for (let i = 0; i < this.pins.length; i++) {
      const p = this.pins[i], at = this.headAt(p);
      // (only those the screen has room for, the whole label)
      if (at.facing > 0.35 && at.x > 40 && at.x < w - 40 && at.y > 0 && at.y < h - (this.selected ? 0 : 64)) {
        p.x = at.x; p.y = at.y; p.facing = at.facing;
        shown.push(p);
      } else if (p.shown) {
        p.shown = false;
        p.el.style.visibility = 'hidden';
        p.el.style.pointerEvents = 'none';
      }
    }
    // hide labels that would overlap a nearer one
    const sel = this.selected, made = this.made;
    shown.sort((a, b) => {
      const ra = a.c.id === sel?.id ? 2 : made.has(a.c.id) ? 1 : 0;
      const rb = b.c.id === sel?.id ? 2 : made.has(b.c.id) ? 1 : 0;
      return rb - ra || b.facing - a.facing;
    });
    const top = this._topInset;
    for (let i = 0; i < shown.length; i++) {
      const it = shown[i], p = it;
      let clash = it.y - 40 < top;
      if (!clash) {
        for (let j = 0; j < placed.length; j++) {
          const q = placed[j];
          if (Math.abs(q.x - it.x) < 92 && Math.abs(q.y - it.y) < 26) { clash = true; break; }
        }
      }
      if (clash && p.c.id !== sel?.id) {
        if (p.shown) { p.shown = false; p.el.style.visibility = 'hidden'; p.el.style.pointerEvents = 'none'; }
        continue;
      }
      placed.push(it);
      if (!p.shown) { p.shown = true; p.el.style.visibility = ''; p.el.style.pointerEvents = ''; }
      const tx = it.x | 0, ty = (it.y | 0) - 12;
      if (tx !== p.tx || ty !== p.ty) {
        p.tx = tx; p.ty = ty;
        p.el.style.transform = `translate3d(${tx}px, ${ty}px, 0) translate(-50%, -100%)`;
      }
      const isSel = p.c.id === sel?.id;
      if (isSel !== p.isSel) { p.isSel = isSel; p.el.classList.toggle('sel', isSel); }
    }
  }

  render() { this.renderer.render(this.scene, this.camera); }
  setActive(on) { this.active = on; this.labels.style.display = on ? '' : 'none'; }
}
