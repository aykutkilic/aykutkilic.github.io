// The globe on the home screen: a cartoon Earth with a pin on every city.
// Drag to spin it, pinch or scroll to zoom, tap a pin (or its label).
import { THREE, mat } from './gfx.js?v=699c2d9.12172035';
import { LAND } from './land.js?v=699c2d9.12172035';
import { CITIES, flagOf } from './cities.js?v=699c2d9.12172035';

const R = 100;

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

const toVec = (lat, lon, r = R) => {
  const phi = (90 - lat) * Math.PI / 180, th = (lon + 180) * Math.PI / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
};

export class Globe {
  constructor(renderer, labelLayer) {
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
    const sp = new Float32Array(1500 * 3);
    for (let i = 0; i < 1500; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(1200 + Math.random() * 400); sp.set([v.x, v.y, v.z], i * 3); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: '#ffffff', size: 2.2, sizeAttenuation: false })));
    this.earth = new THREE.Group();
    this.scene.add(this.earth);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), new THREE.MeshLambertMaterial({ map: earthTexture() }));
    this.earth.add(ball);
    const halo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.04, 48, 32), new THREE.MeshBasicMaterial({ color: '#8fd3ff', transparent: true, opacity: 0.18, side: THREE.BackSide }));
    this.scene.add(halo);
    // pins
    this.pins = [];
    this.made = new Set();
    this.glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: '#b6ff8a', transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    this.t = 0;
    const head = new THREE.SphereGeometry(1.6, 12, 8), stick = new THREE.CylinderGeometry(0.25, 0.25, 5, 6).translate(0, 2.5, 0);
    for (const c of CITIES) {
      const p = new THREE.Group();
      const pos = toVec(c.lat, c.lon);
      p.position.copy(pos);
      p.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pos.clone().normalize());
      const s = new THREE.Mesh(stick, mat('#ffffff'));
      const h = new THREE.Mesh(head, mat('#ff3b3b'));
      h.position.y = 5.5;
      // (the light of a city with a circuit of one's own: there for every pin, shown for those: setMade)
      const glow = new THREE.Sprite(this.glowMat);
      glow.position.y = 5.5; glow.scale.setScalar(11); glow.visible = false;
      p.add(s, h, glow);
      p.userData.city = c;
      h.userData.city = c;
      this.earth.add(p);
      const el = document.createElement('button');
      el.className = 'pin-label';
      el.innerHTML = `<span class="flag">${flagOf(c.cc)}</span><span>${c.name}</span>`;
      el.addEventListener('click', (e) => { e.stopPropagation(); this.onPick && this.onPick(c); });
      this.labels.appendChild(el);
      this.pins.push({ c, p, h, el, glow, shown: true, tx: -9999, ty: -9999, isSel: false });
    }
    // turn so Europe faces us first
    this.rot = { x: 0.5, y: -1.9 };
    this.vel = { x: 0, y: 0.06 };
    this.selected = null;
    this.target = null;
    this.ray = new THREE.Raycaster();
    this.active = false;
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._topInset = 80;
    this._shown = [];
    this._placed = [];
  }

  attach(el) {
    this.el = el;
    let drag = null, pinch = null, moved = 0;
    const pts = new Map();
    this.handlers = {
      pointerdown: (e) => {
        if (!this.active) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: this.dist }; }
        drag = { x: e.clientX, y: e.clientY, t: performance.now() };
        moved = 0;
        this.target = null;
        el.setPointerCapture(e.pointerId);
      },
      pointermove: (e) => {
        if (!this.active || !pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && pts.size === 2) {
          const [a, b] = [...pts.values()];
          this.dist = Math.min(600, Math.max(150, pinch.dist * pinch.d / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))));
          return;
        }
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        moved += Math.abs(dx) + Math.abs(dy);
        const k = 0.005 * (this.dist / 330);
        this.rot.y += dx * k; this.rot.x = Math.max(-1.3, Math.min(1.3, this.rot.x + dy * k));
        const dt = Math.max(1, performance.now() - drag.t);
        this.vel = { x: (dy * k) / dt * 16, y: (dx * k) / dt * 16 };
        drag = { x: e.clientX, y: e.clientY, t: performance.now() };
      },
      pointerup: (e) => {
        if (!this.active) return;
        pts.delete(e.pointerId);
        if (pts.size < 2) pinch = null;
        if (moved < 8 && drag) this.tap(e);
        drag = null;
      },
      wheel: (e) => { if (!this.active) return; e.preventDefault(); this.dist = Math.min(600, Math.max(150, this.dist * (1 + e.deltaY * 0.001))); },
    };
    el.addEventListener('pointerdown', this.handlers.pointerdown);
    el.addEventListener('pointermove', this.handlers.pointermove);
    el.addEventListener('pointerup', this.handlers.pointerup);
    el.addEventListener('pointercancel', this.handlers.pointerup);
    el.addEventListener('wheel', this.handlers.wheel, { passive: false });
  }

  tap(e) {
    const r = this.el.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(v, this.camera);
    this.ray.params.Points = { threshold: 0 };
    const hits = this.ray.intersectObjects(this.pins.map((p) => p.h), false);
    if (hits.length && this.onPick) this.onPick(hits[0].object.userData.city);
  }

  // spin the globe to put a city in front
  focus(c) {
    this.selected = c;
    // rotation that brings (lat, lon) to face +z
    this.target = { x: c.lat * Math.PI / 180, y: -(c.lon + 90) * Math.PI / 180 };
    this.vel = { x: 0, y: 0 };
    this.paint();
  }

  // The cities one has already made a circuit in (their ids): a green pin with a soft light that breathes,
  // and a flag on the label, which also keeps its place when labels crowd.
  setMade(ids) {
    this.made = new Set(ids);
    this.paint();
  }
  paint() {
    for (const p of this.pins) {
      const made = this.made.has(p.c.id);
      p.h.material = mat(p.c === this.selected ? '#ffd23b' : made ? '#22c55e' : '#ff3b3b');
      p.glow.visible = made;
      p.el.classList.toggle('made', made);
    }
  }

  setTopInset(bottomPx) { this._topInset = bottomPx; }
  resize(w, h) {
    this.w = w; this.h = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const head = document.querySelector('.home-top');
    if (head && this.labels) this._topInset = head.getBoundingClientRect().bottom - this.labels.getBoundingClientRect().top;
  }

  update(dt) {
    // (the light breathes, mildly: a little larger and brighter, every three seconds)
    this.t += dt;
    if (this.made.size) {
      const breath = 0.5 + 0.5 * Math.sin(this.t * 2.1);
      this.glowMat.opacity = 0.42 + 0.26 * breath;
      const sc = 10 + 2.5 * breath;
      for (let i = 0; i < this.pins.length; i++) if (this.pins[i].glow.visible) this.pins[i].glow.scale.setScalar(sc);
    }
    if (this.target) {
      let dy = this.target.y - this.rot.y;
      while (dy > Math.PI) dy -= 2 * Math.PI;
      while (dy < -Math.PI) dy += 2 * Math.PI;
      this.rot.y += dy * Math.min(1, dt * 4);
      this.rot.x += (this.target.x - this.rot.x) * Math.min(1, dt * 4);
      this.dist += (230 - this.dist) * Math.min(1, dt * 2);
    } else {
      this.rot.y += this.vel.y; this.rot.x = Math.max(-1.3, Math.min(1.3, this.rot.x + this.vel.x));
      this.vel.x *= 0.92; this.vel.y = this.vel.y * 0.95 + (this.selected ? 0 : 0.0006) * 0.05 * 60 * dt;
    }
    this.earth.rotation.set(this.rot.x, this.rot.y, 0, 'XYZ');
    this.camera.position.set(0, 0, this.dist);
    this.camera.lookAt(0, 0, 0);
    this.earth.updateMatrixWorld(true);
    // labels: only on the near side, zero per-frame Vector3 allocs & zero forced synchronous reflow!
    const v = this._v, s = this._s, shown = this._shown, placed = this._placed;
    shown.length = 0; placed.length = 0;
    const w = this.w, h = this.h;
    for (let i = 0; i < this.pins.length; i++) {
      const p = this.pins[i];
      p.h.getWorldPosition(v);
      // Camera is on +Z axis looking at origin -> camDir = (0, 0, 1), so facing = v.z / |v|
      const invL = 1 / (Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) || 1);
      const facing = v.z * invL;
      if (facing > 0.35) {
        s.copy(v).project(this.camera);
        shown.push({ p, x: (s.x * 0.5 + 0.5) * w, y: (-s.y * 0.5 + 0.5) * h, facing });
      } else if (p.shown) {
        p.shown = false;
        p.el.style.visibility = 'hidden';
        p.el.style.pointerEvents = 'none';
      }
    }
    // hide labels that would overlap a nearer one
    const sel = this.selected, made = this.made;
    shown.sort((a, b) => {
      const ra = a.p.c === sel ? 2 : made.has(a.p.c.id) ? 1 : 0;
      const rb = b.p.c === sel ? 2 : made.has(b.p.c.id) ? 1 : 0;
      return rb - ra || b.facing - a.facing;
    });
    const top = this._topInset;
    for (let i = 0; i < shown.length; i++) {
      const it = shown[i], p = it.p;
      let clash = it.y - 52 < top;
      if (!clash) {
        for (let j = 0; j < placed.length; j++) {
          const q = placed[j];
          if (Math.abs(q.x - it.x) < 92 && Math.abs(q.y - it.y) < 26) { clash = true; break; }
        }
      }
      if (clash && p.c !== sel) {
        if (p.shown) { p.shown = false; p.el.style.visibility = 'hidden'; p.el.style.pointerEvents = 'none'; }
        continue;
      }
      placed.push(it);
      if (!p.shown) { p.shown = true; p.el.style.visibility = ''; p.el.style.pointerEvents = ''; }
      const tx = it.x | 0, ty = (it.y | 0) - 26;
      if (tx !== p.tx || ty !== p.ty) {
        p.tx = tx; p.ty = ty;
        p.el.style.transform = `translate3d(${tx}px, ${ty}px, 0) translate(-50%, -100%)`;
      }
      const isSel = p.c === sel;
      if (isSel !== p.isSel) { p.isSel = isSel; p.el.classList.toggle('sel', isSel); }
    }
  }

  render() { this.renderer.render(this.scene, this.camera); }
  setActive(on) { this.active = on; this.labels.style.display = on ? '' : 'none'; }
}
