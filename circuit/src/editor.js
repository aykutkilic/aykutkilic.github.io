// Building a circuit: every tool from the sketch, worked with one finger (or
// the mouse). Two fingers move the camera (right mouse button, wheel).
//
// The editor changes the circuit object and asks the world to rebuild only
// what changed; every finished change goes on the undo list and is reported
// through onChange (autosave, the room's guests).
import { THREE, basic, mat } from './gfx.js?v=8dc8f3e.12131944';
import { strokeToControls, straightCorners, piecesToControls, fitToPlot, nearest, HALF } from './track.js?v=8dc8f3e.12131944';
import { decodeGround, encodeGround, paint, GROUND, footprint, PROPS } from './circuit.js?v=8dc8f3e.12131944';
import { propModel } from './props.js?v=8dc8f3e.12131944';
import { TEMPLATES } from './templates.js?v=8dc8f3e.12131944';
import { CITY, BIOMES } from './cities.js?v=8dc8f3e.12131944';

const ROAD_TOOLS = new Set(['pitbox', 'kerb', 'bridge', 'start', 'hill', 'zone']);
const FACE_ROAD = new Set(['grandstand', 'marshal', 'tyres', 'waterfront', 'hotel']);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// the glow on a prop: a copy of it drawn on top with light added, softly for
// the one under the mouse, stronger (and breathing) for the selected one
const glowMat = (color, opacity) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
});
const GLOW = { hover: glowMat('#fff3b0', 0.28), sel: glowMat('#ffe066', 0.5), erase: glowMat('#ff5a5a', 0.45) };
const HOVER_TOOLS = new Set(['move', 'erase']);

export class Editor {
  constructor(world, el) {
    this.world = world;
    this.el = el;
    this.circuit = null;
    this.tool = 'draw';
    this.straight = localStorage.getItem('cm-straight') === '1'; // draw road: straight sections
    this.history = []; this.future = [];
    this.pieces = [];
    this.cam = { x: 0, z: 0, dist: 900, yaw: 0, pitch: 1.2 };
    this.camGoal = null;
    this.active = false;
    this.selected = null;
    this.onChange = null;
    this.onSelect = null;
    this.onHint = null;
    this.readOnly = false;
    this.overlay = world.layers.editor;
    this.strokeLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ff3b3b', linewidth: 3 }));
    this.strokeLine.frustumCulled = false;
    this.overlay.add(this.strokeLine);
    this.handles = new THREE.Group();
    this.overlay.add(this.handles);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 40).rotateX(-Math.PI / 2), basic('#ffd23b', { transparent: true, opacity: 0.9, depthTest: false }));
    this.ring.renderOrder = 10;
    this.ring.visible = false;
    this.overlay.add(this.ring);
    this.glows = { hover: null, sel: null };
    this.hovered = null;
    this.bindPointer();
  }

  // ---- the circuit -----------------------------------------------------------------

  load(c) {
    this.circuit = c;
    this.history = []; this.future = [];
    this.pieces = [];
    this.selected = null; this.hovered = null;
    this.world.setCircuit(c);
    this.refreshHandles();
    this.refreshGlows();
    this.frame();
  }

  snapshot() { return JSON.stringify(this.circuit); }
  commit(before) {
    this.history.push(before);
    if (this.history.length > 60) this.history.shift();
    this.future = [];
    if (this.onChange) this.onChange(this.circuit);
  }
  restore(json) {
    const c = JSON.parse(json);
    Object.keys(this.circuit).forEach((k) => delete this.circuit[k]);
    Object.assign(this.circuit, c);
    this.selected = null; this.hovered = null;
    this.world.setCircuit(this.circuit);
    this.refreshHandles();
    this.refreshGlows();
    if (this.onSelect) this.onSelect(null);
    if (this.onChange) this.onChange(this.circuit);
  }
  undo() { if (!this.history.length) return; this.future.push(this.snapshot()); this.restore(this.history.pop()); }
  redo() { if (!this.future.length) return; this.history.push(this.snapshot()); this.restore(this.future.pop()); }

  // change something, rebuild what it touched, remember it for undo
  change(what, f) {
    if (this.readOnly) return;
    const before = this.snapshot();
    f(this.circuit);
    if (what.includes('track')) this.world.buildTrack();
    if (what.includes('props')) this.world.buildProps();
    if (what.includes('ground')) { this.world.repaintGround(); this.world.buildTrack(); }
    if (what.includes('all')) this.world.setCircuit(this.circuit);
    this.refreshHandles();
    this.refreshGlows();
    this.commit(before);
  }

  setTrack(pts) {
    if (!pts) return;
    this.change(['track'], (c) => { c.track.pts = pts; c.pitU = null; c.startU = null; c.zones = []; c.kerbs = []; c.track.hills = []; c.gantries = c.gantries.slice(0, 2); });
  }

  applyTemplate(id) {
    const tpl = TEMPLATES[id];
    if (!tpl) return;
    this.change(['track', 'props'], (c) => {
      c.track.pts = fitToPlot(tpl.pts);
      c.pitU = null; c.startU = null; c.zones = []; c.kerbs = []; c.track.hills = [];
      c.gantries = (tpl.extras || []).filter((e) => e.t === 'gantry').map((e) => ({ u: e.u }));
      for (const p of tpl.props || []) {
        // make room for it
        c.props = c.props.filter((q) => Math.hypot(q.x - p.x, q.y - p.y) > footprint(q) + footprint(p));
        c.props.push({ ...p });
      }
    });
    this.clearRoadProps();
    this.frame();
  }

  addPiece(id) {
    this.pieces.push(id);
    const pts = piecesToControls(this.pieces);
    if (pts && this.pieces.length >= 2) { this.setTrack(pts); this.clearRoadProps(); }
  }
  undoPiece() {
    this.pieces.pop();
    const pts = this.pieces.length >= 2 ? piecesToControls(this.pieces) : null;
    if (pts) this.setTrack(pts);
  }

  clearTrack() { this.pieces = []; this.change(['track'], (c) => { c.track.pts = []; c.zones = []; c.kerbs = []; c.gantries = []; c.pitU = null; c.startU = null; }); }

  setTool(t) {
    this.tool = t;
    this.selected = null; this.hovered = null;
    this.ring.visible = false;
    this.refreshGlows && this.circuit && this.refreshGlows();
    if (this.onSelect) this.onSelect(null);
    this.refreshHandles();
  }

  // ---- the selected prop ----------------------------------------------------------------

  select(p) {
    this.selected = p;
    if (this.onSelect) this.onSelect(p);
    this.placeRing();
  }
  placeRing() {
    const p = this.selected;
    this.ring.visible = !!p;
    this.setGlow('sel', p);
    if (!p) return;
    const r = footprint(p) + 2;
    this.ring.scale.setScalar(r);
    this.ring.position.set(p.t === 'wall' ? (p.x + p.x2) / 2 : p.x, 0.6, p.t === 'wall' ? (p.y + p.y2) / 2 : p.y);
  }
  rotateSelected(a = Math.PI / 8) { const p = this.selected; if (!p) return; this.change(['props'], () => { p.r = Math.round(((p.r || 0) + a) * 1000) / 1000; }); this.placeRing(); }
  scaleSelected(k) { const p = this.selected; if (!p) return; this.change(['props'], () => { p.s = clamp(Math.round((p.s || 1) * k * 100) / 100, 0.4, 3); }); this.placeRing(); }
  deleteSelected() { const p = this.selected; if (!p) return; this.change(['props'], (c) => { c.props = c.props.filter((q) => q !== p); }); this.select(null); }

  // ---- camera ----------------------------------------------------------------------------

  frame() {
    const pts = this.circuit?.track.pts;
    if (pts && pts.length >= 3) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
      const aspect = Math.max(0.3, this.world.camera.aspect || 1);
      this.camGoal = { x: (minX + maxX) / 2, z: (minY + maxY) / 2 + 40, dist: Math.max(380, Math.max((maxX - minX) / Math.min(1.4, aspect), maxY - minY) * 1.3) };
    } else this.camGoal = { x: 0, z: 40, dist: 950 / Math.min(1, Math.max(0.45, this.world.camera.aspect || 1)) };
  }
  setView(top) { this.cam.pitch = top ? 1.35 : 0.85; }

  updateCamera(dt) {
    const c = this.cam;
    if (this.camGoal) {
      const k = Math.min(1, dt * 4);
      c.x += (this.camGoal.x - c.x) * k; c.z += (this.camGoal.z - c.z) * k; c.dist += (this.camGoal.dist - c.dist) * k;
      if (Math.abs(this.camGoal.dist - c.dist) < 1) this.camGoal = null;
    }
    const cam = this.world.camera;
    const h = Math.sin(c.pitch) * c.dist, back = Math.cos(c.pitch) * c.dist;
    cam.position.set(c.x + Math.sin(c.yaw) * back, h, c.z + Math.cos(c.yaw) * back);
    cam.lookAt(c.x, 0, c.z);
    // the near plane follows the distance: from far away the depth buffer
    // still tells a roof from the roof next to it
    cam.near = clamp(c.dist * 0.04, 0.3, 40);
    cam.far = 6000;
    cam.updateProjectionMatrix();
    // handles keep a finger-friendly size on screen
    const s = c.dist / 90;
    for (const h2 of this.handles.children) h2.scale.setScalar(s);
    GLOW.sel.opacity = 0.42 + 0.14 * Math.sin(performance.now() / 260);
  }

  // ---- overlays ----------------------------------------------------------------------------

  refreshHandles() {
    const g = this.handles;
    while (g.children.length) g.remove(g.children[0]);
    if (!this.circuit || this.tool !== 'points') return;
    const geo = new THREE.SphereGeometry(1, 14, 10);
    this.circuit.track.pts.forEach(([x, y], i) => {
      const m = new THREE.Mesh(geo, basic(i === 0 ? '#22c55e' : '#ff3b3b', { depthTest: false }));
      m.renderOrder = 11;
      m.position.set(x, 2, y);
      m.userData.i = i;
      g.add(m);
    });
    this.updateCamera(0);
  }

  showStroke(pts) {
    const arr = new Float32Array(pts.length * 3);
    pts.forEach((p, i) => arr.set([p[0], 1.5, p[1]], i * 3));
    this.strokeLine.geometry.dispose();
    this.strokeLine.geometry = new THREE.BufferGeometry();
    this.strokeLine.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.strokeLine.visible = pts.length > 1;
  }

  // ---- pointer -------------------------------------------------------------------------------

  ndc(e) {
    const r = this.el.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
  }
  plotAt(e) {
    if (e.plot) return { x: clamp(e.plot.x, -HALF + 2, HALF - 2), y: clamp(e.plot.y, -HALF + 2, HALF - 2) };
    const [x, y] = this.ndc(e);
    const p = this.world.pick(x, y, 0);
    if (!p) return null;
    return { x: clamp(p.x, -HALF + 2, HALF - 2), y: clamp(p.y, -HALF + 2, HALF - 2) };
  }
  screenOf(x, y, h = 0) {
    const v = new THREE.Vector3(x, h, y).project(this.world.camera);
    const r = this.el.getBoundingClientRect();
    return [(v.x * 0.5 + 0.5) * r.width, (-v.y * 0.5 + 0.5) * r.height];
  }

  bindPointer() {
    const el = this.el;
    const pts = new Map();
    let gesture = null, op = null, lastTap = { t: 0, i: -1 };
    const two = () => {
      const [a, b] = [...pts.values()];
      return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x) };
    };
    el.addEventListener('contextmenu', (e) => { if (this.active) e.preventDefault(); });
    el.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        // a second finger: cancel what the first started, move the camera
        if (op && op.cancel) op.cancel();
        op = null;
        gesture = { ...two(), cam: { ...this.cam } };
        return;
      }
      if (e.button === 2 || e.button === 1) { gesture = { mouse: true, x: e.clientX, y: e.clientY, cam: { ...this.cam }, rotate: e.button === 2 && e.shiftKey }; return; }
      this.camGoal = null;
      op = this.startOp(e, lastTap);
      if (op && op.tapInfo) lastTap = op.tapInfo;
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.active || !pts.has(e.pointerId)) {
        if (this.active && !pts.size) this.hover(e);
        return;
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gesture && gesture.mouse) {
        const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
        if (gesture.rotate) { this.cam.yaw = gesture.cam.yaw - dx * 0.005; this.cam.pitch = clamp(gesture.cam.pitch + dy * 0.004, 0.35, 1.45); }
        else this.panBy(gesture.cam, dx, dy);
        return;
      }
      if (gesture && pts.size === 2) {
        const g = two();
        this.cam.dist = clamp(gesture.cam.dist * gesture.d / Math.max(20, g.d), 60, 2200);
        this.cam.yaw = gesture.cam.yaw + (g.a - gesture.a);
        this.panBy({ ...gesture.cam, dist: this.cam.dist, yaw: this.cam.yaw }, g.cx - gesture.cx, g.cy - gesture.cy);
        return;
      }
      if (op && op.move) op.move(e);
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (gesture) { if (!pts.size) gesture = null; return; }
      if (op && op.end) op.end(e);
      op = null;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', (e) => { if (op && op.cancel) op.cancel(); op = null; pts.delete(e.pointerId); gesture = null; });
    el.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.camGoal = null;
      if (e.ctrlKey) { this.cam.dist = clamp(this.cam.dist * (1 + e.deltaY * 0.01), 60, 1500); return; }
      this.cam.dist = clamp(this.cam.dist * (1 + e.deltaY * 0.0012), 60, 2200);
    }, { passive: false });
  }

  panBy(from, dx, dy) {
    const r = this.el.getBoundingClientRect();
    const k = (from.dist / r.height) * 1.1;
    const cy = Math.cos(this.cam.yaw), sy = Math.sin(this.cam.yaw);
    const mx = -dx * k, mz = -dy * k / Math.max(0.5, Math.sin(this.cam.pitch));
    this.cam.x = clamp(from.x + mx * cy + mz * sy, -HALF, HALF);
    this.cam.z = clamp(from.z - mx * sy + mz * cy, -HALF, HALF + 200);
  }

  // the prop under the mouse glows (only with the tools that work on props)
  hover(e) {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    let hit = null;
    if (HOVER_TOOLS.has(this.tool) && !this.readOnly) { const p = this.plotAt(e); if (p) hit = this.propAt(p); }
    if (hit === this.selected && this.tool !== 'erase') hit = null;
    this.hovered = hit;
    this.setGlow('hover', hit);
    this.el.style.cursor = hit ? 'pointer' : '';
  }

  setGlow(kind, p) {
    const cur = this.glows[kind];
    const key = p ? JSON.stringify([p.t, p.x, p.y, p.r, p.s, p.x2, p.y2, this.tool === 'erase']) : '';
    if (cur && cur.userData.prop === p && cur.userData.key === key) return;
    if (cur) {
      this.overlay.remove(cur);
      cur.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
    }
    this.glows[kind] = null;
    if (!p || !this.circuit || !this.circuit.props.includes(p)) return;
    const m = propModel(p, CITY[this.circuit.city]?.biome);
    const material = kind === 'sel' ? GLOW.sel : this.tool === 'erase' ? GLOW.erase : GLOW.hover;
    m.traverse((o) => {
      if (!o.isMesh) return;
      o.raycast = () => {};
      if (o.material && o.material.side === THREE.BackSide) { o.visible = false; return; } // outlines
      o.material = material;
      o.castShadow = o.receiveShadow = false;
    });
    m.scale.multiplyScalar(1.015);
    m.userData.prop = p; m.userData.key = key;
    m.renderOrder = 5;
    this.overlay.add(m);
    this.glows[kind] = m;
  }

  // after a rebuild the props may be new objects (undo) or moved
  refreshGlows() {
    if (this.selected && !this.circuit.props.includes(this.selected)) this.selected = null;
    if (this.hovered && !this.circuit.props.includes(this.hovered)) this.hovered = null;
    this.setGlow('sel', this.selected);
    this.setGlow('hover', this.hovered);
  }

  // one finger (or the left button) with the current tool
  startOp(e, lastTap) {
    if (this.readOnly) return null;
    if (this.hovered) { this.hovered = null; this.setGlow('hover', null); }
    const p = this.plotAt(e);
    if (!p) return null;
    const c = this.circuit, tool = this.tool;
    const hint = (k) => this.onHint && this.onHint(k);

    if (tool === 'draw') {
      const stroke = [[p.x, p.y]];
      this.showStroke(stroke);
      return {
        move: (ev) => {
          const q = this.plotAt(ev); if (!q) return;
          const l = stroke[stroke.length - 1];
          if (Math.hypot(q.x - l[0], q.y - l[1]) <= 2) return;
          stroke.push([q.x, q.y]);
          // straight mode shows the straight sections it will make, as they form
          const c = this.straight && stroke.length > 8 && straightCorners(stroke);
          this.showStroke(c ? [...c, stroke[stroke.length - 1]] : stroke);
        },
        end: () => {
          this.showStroke([]);
          const ctrl = strokeToControls(stroke, this.straight);
          if (ctrl) { this.pieces = []; this.setTrack(ctrl); this.clearRoadProps(); }
          else hint('hint_draw');
        },
        cancel: () => this.showStroke([]),
      };
    }

    if (tool === 'points') {
      // nearest handle on screen
      const [sx, sy] = [e.clientX - this.el.getBoundingClientRect().left, e.clientY - this.el.getBoundingClientRect().top];
      let best = -1, bd = 32;
      if (e.plot) { bd = 20; c.track.pts.forEach(([x, y], i) => { const d = Math.hypot(x - p.x, y - p.y); if (d < bd) { bd = d; best = i; } }); }
      else c.track.pts.forEach(([x, y], i) => { const [hx, hy] = this.screenOf(x, y, 2); const d = Math.hypot(hx - sx, hy - sy); if (d < bd) { bd = d; best = i; } });
      const now = performance.now();
      if (best >= 0) {
        if (lastTap.i === best && now - lastTap.t < 380 && c.track.pts.length > 4) {
          this.change(['track'], () => { c.track.pts.splice(best, 1); });
          return { tapInfo: { t: 0, i: -1 } };
        }
        const before = this.snapshot();
        let moved = false;
        return {
          tapInfo: { t: now, i: best },
          move: (ev) => {
            const q = this.plotAt(ev);
            if (!q) return;
            moved = true;
            c.track.pts[best] = [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10];
            this.handles.children[best]?.position.set(q.x, 2, q.y);
            if (!this.dragT || now - this.dragT > 0) { this.world.buildTrack(); }
          },
          end: () => { if (moved) { this.world.buildTrack(); this.refreshHandles(); this.commit(before); } },
          cancel: () => { this.restore(before); },
        };
      }
      // tap on the road: a new point between the two nearest
      const T = this.world.T;
      if (T) {
        const q = nearest(T, p.x, p.y);
        if (Math.abs(q.lat) < T.width) {
          const pts = c.track.pts;
          let bi = 0, bdd = Infinity;
          for (let i = 0; i < pts.length; i++) {
            const a = pts[i], b = pts[(i + 1) % pts.length];
            const d = segDist(p.x, p.y, a[0], a[1], b[0], b[1]);
            if (d < bdd) { bdd = d; bi = i; }
          }
          this.change(['track'], () => { pts.splice(bi + 1, 0, [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]); });
        }
      }
      return null;
    }

    if (tool.startsWith('paint:')) {
      const type = GROUND[tool.slice(6)] ?? 0;
      const before = this.snapshot();
      const g = decodeGround(c.ground);
      const brush = (q) => { paint(g, q.x, q.y, 16, type); c.ground = encodeGround(g); this.world.repaintGround(); };
      brush(p);
      return {
        move: (ev) => { const q = this.plotAt(ev); if (q) brush(q); },
        end: () => { this.world.buildTrack(); this.commit(before); },
        cancel: () => this.restore(before),
      };
    }

    if (tool.startsWith('place:') || tool.startsWith('lm:')) {
      const t = tool.startsWith('lm:') ? tool : tool.slice(6);
      const prop = { t, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, r: 0, s: 1 };
      this.faceRoad(prop);
      const before = this.snapshot();
      const ghost = propModel(prop, CITY[c.city]?.biome);
      this.overlay.add(ghost);
      return {
        move: (ev) => { const q = this.plotAt(ev); if (!q) return; prop.x = Math.round(q.x * 10) / 10; prop.y = Math.round(q.y * 10) / 10; this.faceRoad(prop); ghost.position.set(prop.x, 0, prop.y); ghost.rotation.y = prop.r; },
        end: () => {
          this.overlay.remove(ghost);
          c.props.push(prop);
          this.world.buildProps();
          this.commit(before);
          this.select(prop);
        },
        cancel: () => this.overlay.remove(ghost),
      };
    }

    if (tool === 'wall') {
      const prop = { t: 'wall', x: p.x, y: p.y, x2: p.x + 1, y2: p.y, r: 0, s: 1 };
      let ghost = null;
      const show = () => { if (ghost) this.overlay.remove(ghost); ghost = propModel(prop); this.overlay.add(ghost); };
      return {
        move: (ev) => { const q = this.plotAt(ev); if (!q) return; prop.x2 = q.x; prop.y2 = q.y; show(); },
        end: () => {
          if (ghost) this.overlay.remove(ghost);
          if (Math.hypot(prop.x2 - prop.x, prop.y2 - prop.y) < 3) return hint('hint_wall');
          for (const k of ['x', 'y', 'x2', 'y2']) prop[k] = Math.round(prop[k] * 10) / 10;
          this.change(['props'], (cc) => { cc.props.push(prop); });
        },
        cancel: () => { if (ghost) this.overlay.remove(ghost); },
      };
    }

    if (tool === 'erase') {
      const hit = this.propAt(p);
      if (hit) { this.change(['props'], (cc) => { cc.props = cc.props.filter((q) => q !== hit); }); return null; }
      const T = this.world.T;
      if (T) {
        const q = nearest(T, p.x, p.y);
        const u = q.i / T.n, near = (a) => a.findIndex((z) => Math.abs(((z.u - u + 1.5) % 1) - 0.5) * T.length < 30);
        for (const key of ['zones', 'gantries', 'kerbs']) {
          const k = near(c[key]);
          if (k >= 0) { this.change(['track'], (cc) => { cc[key].splice(k, 1); }); return null; }
        }
        const hk = c.track.hills.findIndex((h) => Math.abs(((h[0] - u + 1.5) % 1) - 0.5) * T.length < 60);
        if (hk >= 0) this.change(['track'], (cc) => { cc.track.hills.splice(hk, 1); });
      }
      return null;
    }

    if (tool === 'move') {
      const hit = this.propAt(p);
      this.select(hit);
      if (!hit) return null;
      const before = this.snapshot();
      const ox = p.x - hit.x, oy = p.y - hit.y;
      let ghost = null, moved = false;
      return {
        move: (ev) => {
          const q = this.plotAt(ev);
          if (!q) return;
          if (!moved) { moved = true; this.world.buildProps(hit); ghost = propModel(hit, CITY[c.city]?.biome); this.overlay.add(ghost); }
          const dx = q.x - ox - hit.x, dy = q.y - oy - hit.y;
          hit.x = Math.round((hit.x + dx) * 10) / 10; hit.y = Math.round((hit.y + dy) * 10) / 10;
          if (hit.t === 'wall') { hit.x2 += dx; hit.y2 += dy; }
          if (FACE_ROAD.has(hit.t)) this.faceRoad(hit);
          this.overlay.remove(ghost); ghost = propModel(hit, CITY[c.city]?.biome); this.overlay.add(ghost);
          this.placeRing();
        },
        end: () => { if (ghost) this.overlay.remove(ghost); if (moved) { this.world.buildProps(); this.commit(before); } },
        cancel: () => { if (ghost) this.overlay.remove(ghost); this.restore(before); },
      };
    }

    if (ROAD_TOOLS.has(tool)) {
      const T = this.world.T;
      if (!T) { hint('needTrack'); return null; }
      const q = nearest(T, p.x, p.y);
      if (Math.abs(q.lat) > T.width / 2 + 20) { hint('hint_' + tool); return null; }
      const u = Math.round((q.i / T.n) * 1000) / 1000;
      this.change(['track'], (cc) => {
        if (tool === 'pitbox') cc.pitU = u;
        if (tool === 'start') cc.startU = u;
        if (tool === 'kerb') cc.kerbs.push({ u, side: q.lat >= 0 ? 1 : -1, len: 40 });
        if (tool === 'bridge') { if (cc.gantries.length >= 8) cc.gantries.shift(); cc.gantries.push({ u }); }
        if (tool === 'hill') { if (cc.track.hills.length >= 12) cc.track.hills.shift(); cc.track.hills.push([u, 7]); }
        if (tool === 'zone') {
          if (cc.zones.length >= 4) cc.zones.shift();
          cc.zones.push({ u });
          if (cc.rules.overtake === 'none') cc.rules.overtake = 'overtake';
        }
      });
      return null;
    }
    return null;
  }

  // the prop under a plot point (the smallest that covers it)
  propAt(p) {
    let best = null, bd = Infinity;
    for (const q of this.circuit.props) {
      let d;
      if (q.t === 'wall') d = segDist(p.x, p.y, q.x, q.y, q.x2, q.y2) - 3;
      else d = Math.hypot(q.x - p.x, q.y - p.y) - footprint(q) - 3;
      if (d < 0 && d < bd + 1e-6) { const s = footprint(q); if (!best || s < footprint(best) || d < bd) { best = q; bd = d; } }
    }
    return best;
  }

  // grandstands look at the road; the hotel lines up with it
  faceRoad(prop) {
    const T = this.world.T;
    if (!T || !FACE_ROAD.has(prop.t)) return;
    const q = nearest(T, prop.x, prop.y);
    const ang = Math.atan2(T.ty[q.i], T.tx[q.i]);
    if (prop.t === 'hotel') { prop.r = Math.round((-ang + Math.PI / 2) * 1000) / 1000; return; }
    // the model's front is +z: turn it to face the road
    const dx = T.x[q.i] - prop.x, dy = T.y[q.i] - prop.y;
    prop.r = Math.round(Math.atan2(dx, dy) * 1000) / 1000;
  }

  // a freshly drawn road clears the small things in its way
  clearRoadProps() {
    const T = this.world.T;
    if (!T) return;
    const c = this.circuit;
    const keep = c.props.filter((p) => {
      if (p.t.startsWith('lm:') || p.t === 'hotel') return true;
      if (p.t === 'wall') return true;
      const q = nearest(T, p.x, p.y);
      return q.d > T.width / 2 + footprint(p) + 2;
    });
    if (keep.length !== c.props.length) {
      c.props = keep;
      this.world.buildProps();
      if (this.onChange) this.onChange(c);
    }
  }
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

export { PROPS, BIOMES, mat };
