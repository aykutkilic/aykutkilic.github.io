// Building a circuit: every tool from the sketch, worked with one finger (or
// the mouse). Two fingers move the camera (right mouse button, wheel).
//
// The editor changes the circuit object and asks the world to rebuild only
// what changed; every finished change goes on the undo list and is reported
// through onChange (autosave, the room's guests).
import { THREE, basic, mat } from './gfx.js?v=228eb98.01010036';
import { strokeToControls, fitToPlot, nearest, build, wrap, STEP, HALF, PITS, DEFAULT_WIDTH, polyLength, openLine, centreline, nearestOnLine, endPose, strokeToPart, extendTrack, spliceTrack, piecePart, inRoom, controlsOf, surfaceH } from './track.js?v=228eb98.01010036';
import { decodeGround, encodeGround, paint, groundAt, cityGround, GRID, CELL, GROUND, footprint, PROPS, retrack, boatsOffRoad } from './circuit.js?v=228eb98.01010036';
import { propModel } from './props.js?v=228eb98.01010036';
import { TEMPLATES } from './templates.js?v=228eb98.01010036';
import { BIOMES } from './cities.js?v=228eb98.01010036';
import { cityOf } from './places.js?v=228eb98.01010036';
import { speedMarks, straightZones } from './line.js?v=228eb98.01010036';

// (drawn by dragging, and begun on top of things as well)
const PENS = new Set(['draw', 'wall', 'pitlane', 'szone']);
const ROAD_TOOLS = new Set(['pitbox', 'kerb', 'bridge', 'start', 'hill', 'zone']);
const FACE_ROAD = new Set(['grandstand', 'marshal', 'tyres', 'waterfront', 'hotel']);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// the glow on a prop: a copy of it drawn on top with light added, softly for
// the one under the mouse, stronger (and breathing) for the selected one
const glowMat = (color, opacity) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
});
// a flat band of n steps (ring: its end joins its beginning); edge(i, side): a point of its left (-1) or right (1)
// edge, as [x, height, y]
function ribbon(n, ring, edge) {
  const pos = new Float32Array(n * 6), idx = [], g = new THREE.BufferGeometry();
  for (let i = 0; i < n; i++) {
    pos.set(edge(i, -1), i * 6); pos.set(edge(i, 1), i * 6 + 3);
    if (ring || i < n - 1) { const j = (i + 1) % n; idx.push(2 * i, 2 * i + 1, 2 * j, 2 * i + 1, 2 * j + 1, 2 * j); }
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}
// (the edges of a band along a line, so wide to each side, at the height h(x, y))
const along = (line, half, h) => (i, side) => {
  const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = (Math.hypot(dx, dy) || 1) / (half * side);
  const x = line[i][0] - dy / l, y = line[i][1] + dx / l;
  return [x, h(x, y), y];
};
// What is drawn on the ground lies on it: a little above, so that the ground does not show through, and behind
// whatever stands in front of it. (Only what is to be taken hold of – dots, ➕ – and the speeds' labels are always on top.)
const ON_GROUND = { depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }, LIFT = 0.5;
const bandMat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, toneMapped: false, ...ON_GROUND });
const BAND = { hover: bandMat('#ffe88a', 0.55), sel: bandMat('#ffd84d', 0.8), erase: bandMat('#ff5a5a', 0.65) };
const GLOW = { hover: glowMat('#fff3b0', 0.28), sel: glowMat('#ffe066', 0.5), erase: glowMat('#ff5a5a', 0.45) };
// (storage may be full or switched off: what is only a habit is then not remembered)
const recall = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } };
// what the pen draws with each tool: width in metres (0: the road's own), colour, edges
const STROKE = { draw: [0, '#4a4e57', '#ffffff'], pitlane: [6, '#ff8a00', '#ffffff'], szone: [6, '#38bdf8', '#ffffff'] };
const BRUSH = 16;    // m: the brush for the ground

export class Editor {
  constructor(world, el) {
    this.world = world;
    this.el = el;
    this.circuit = null;
    this.tool = 'draw';
    // how smooth a newly drawn road is made (0 as drawn .. 3 straight lines; track.js: smoothed)
    this.smooth = clamp(+(recall('cm-smooth') ?? (recall('cm-straight') === '1' ? 3 : 1)) | 0, 0, 3);
    this.history = []; this.future = [];
    this.cam = { x: 0, z: 0, dist: 900, yaw: 0, pitch: 1.2 };
    this.camGoal = null;
    this.active = false;
    this.selected = null;
    this.onChange = null;
    this.onSelect = null;
    this.onHint = null;
    this.readOnly = false;
    this.overlay = world.layers.editor;
    // what the pen draws: a band on the plot, as wide as the road it will be (thinner for a pit lane or a zone)
    this._strokeMax = 4096;
    this._strokeBuf = new Float32Array(this._strokeMax * 6);
    const strokeGeo = new THREE.BufferGeometry();
    this._strokeAttr = new THREE.BufferAttribute(this._strokeBuf, 3).setUsage(THREE.DynamicDrawUsage);
    strokeGeo.setAttribute('position', this._strokeAttr);
    {
      const idx = new Uint16Array((this._strokeMax - 1) * 6), side = new Float32Array(this._strokeMax * 2);
      for (let i = 0, k = 0; i < this._strokeMax - 1; i++) { const a = 2 * i; idx[k++] = a; idx[k++] = a + 1; idx[k++] = a + 2; idx[k++] = a + 1; idx[k++] = a + 3; idx[k++] = a + 2; }
      for (let i = 0; i < this._strokeMax; i++) { side[2 * i] = -1; side[2 * i + 1] = 1; }
      strokeGeo.setIndex(new THREE.BufferAttribute(idx, 1));
      strokeGeo.setAttribute('side', new THREE.BufferAttribute(side, 1));
    }
    strokeGeo.setDrawRange(0, 0);
    this.strokeLine = new THREE.Mesh(strokeGeo, new THREE.ShaderMaterial({
      uniforms: { fill: { value: new THREE.Color() }, rim: { value: new THREE.Color() } }, side: THREE.DoubleSide, transparent: true, ...ON_GROUND,
      vertexShader: 'attribute float side; varying float vS; void main() { vS = side; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 fill, rim; varying float vS; void main() { float e = smoothstep(0.74, 0.80, abs(vS)); gl_FragColor = vec4(mix(fill, rim, e), 0.92);\n#include <colorspace_fragment>\n}',
    }));
    this.strokeLine.renderOrder = 8;
    this.strokeLine.raycast = () => {};
    this.strokeLine.frustumCulled = false;
    this.strokeLine.visible = false;
    this.overlay.add(this.strokeLine);
    // where the mouse would plant or tap: a ring on the ground, and in it what would be placed
    this.aim = new THREE.Mesh(new THREE.BufferGeometry(), bandMat('#ffffff', 0.95));
    this.aim.renderOrder = 10; this.aim.visible = false; this.aim.raycast = () => {};
    this.overlay.add(this.aim);
    this.preview = null;
    // the road under the mouse, or taken hold of: a light over the whole of it
    this.roadLight = new THREE.Mesh(new THREE.BufferGeometry(), bandMat('#ffd84d', 0.4));
    this.roadLight.renderOrder = 7; this.roadLight.visible = false; this.roadLight.frustumCulled = false; this.roadLight.raycast = () => {};
    this.overlay.add(this.roadLight);
    this.roadHeld = false; this.roadHover = false;
    this.handleGeo = new THREE.SphereGeometry(1, 14, 10);
    this.handles = new THREE.Group();
    this.overlay.add(this.handles);
    this._rect = null;
    this._scrV = new THREE.Vector3();
    this._lastAct = performance.now();
    this._speedsT = undefined; this._speedsOn = undefined;
    this._lastCamNear = -1; this._lastHandleS = -1; this._lastCursor = '';
    // a road still being laid (its ends not joined yet): drawn here, with a ➕ at each end
    this.openRoad = new THREE.Group();
    this.overlay.add(this.openRoad);
    this.endMarks = new THREE.Group();
    this.overlay.add(this.endMarks);
    // where the lap is fastest and where it is slowest: labels on the road (line.js: speedMarks)
    this.speeds = new THREE.Group();
    this.overlay.add(this.speeds);
    this.showSpeeds = recall('cm-speeds') !== '0';
    {
      const c = document.createElement('canvas'); c.width = c.height = 96;
      const x = c.getContext('2d');
      x.fillStyle = '#22c55e'; x.beginPath(); x.arc(48, 48, 42, 0, Math.PI * 2); x.fill();
      x.lineWidth = 7; x.strokeStyle = '#fff'; x.stroke();
      x.lineWidth = 13; x.lineCap = 'round'; x.beginPath(); x.moveTo(48, 24); x.lineTo(48, 72); x.moveTo(24, 48); x.lineTo(72, 48); x.stroke();
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      this.plusMat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false });
    }
    this._cells = new Uint8Array(GRID * GRID);
    this.ring = new THREE.Mesh(new THREE.BufferGeometry(), bandMat('#ffd23b', 0.95));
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
    this.selected = null; this.hovered = null; this.roadHeld = this.roadHover = false;
    this.world.setCircuit(c);
    // (a circuit from before the boats gave way to the road: they do now. Said to nobody: it is saved with the
    // next change, and a friend's screen does the same to its copy)
    if (boatsOffRoad(c, this.world.T)) this.world.buildProps();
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
    this.selected = null; this.hovered = null; this.roadHeld = this.roadHover = false;
    this.world.setCircuit(this.circuit);
    this.refreshHandles();
    this.refreshGlows();
    if (this.onSelect) this.onSelect(null);
    if (this.onChange) this.onChange(this.circuit);
  }
  get canUndo() { return !this.readOnly && this.history.length > 0; }
  get canRedo() { return !this.readOnly && this.future.length > 0; }
  // (not in the middle of a drag or a stroke: that ends first)
  undo() { if (!this.canUndo || this.working) return; this.future.push(this.snapshot()); this.restore(this.history.pop()); }
  redo() { if (!this.canRedo || this.working) return; this.history.push(this.snapshot()); this.restore(this.future.pop()); }

  touchActivity() { this._lastAct = performance.now(); }
  resize() { this._rect = this.el ? this.el.getBoundingClientRect() : null; this._lastHandleS = -1; this.touchActivity(); }
  rect() { return this._rect || (this._rect = this.el.getBoundingClientRect()); }
  isActive(now = performance.now()) { return !!(this.spin || this.camGoal || this.pitchGoal || this.selected || this.world.brushGoes || now - this._lastAct < 600); }

  // change something, rebuild what it touched, remember it for undo
  change(what, f) {
    if (this.readOnly) return;
    this.touchActivity();
    const before = this.snapshot();
    f(this.circuit);
    const trk = what.includes('track') || what.includes('ground') || what.includes('all');
    // (the props are about to be built anyway: the track does not set them down again first)
    if (what.includes('track')) { if (what.includes('props')) this.world.propH = null; this.world.buildTrack(); }
    if (what.includes('props')) this.world.buildProps();
    if (what.includes('ground')) { this.world.repaintGround(null, true); this.world.buildTrack(); }
    if (what.includes('all')) this.world.setCircuit(this.circuit);
    this.refreshHandles(trk);
    this.refreshGlows();
    this.commit(before);
  }

  // a whole new track (a loop drawn in one go, a template): what stood along the old one goes
  setTrack(pts, smooth = 0) {
    if (!pts) return;
    this.change(['track'], (c) => { c.track.pts = pts; delete c.track.open; delete c.track.smooth; if (smooth) c.track.smooth = smooth; this.resetAlong(c); });
  }
  // How smooth the road is (0 as drawn, 1 smooth, 2 smoother, 3 straight lines). The drawing is kept:
  // the level only says how the road is made from it, so it can be changed, and changed back, at any
  // time, and the whole road follows at once. With no road yet it is what the next drawing starts with.
  // The road as it is shown becomes the drawing: its points are put on the smoothed road and the level
  // goes back to "as drawn". For changing the road by hand (points, pieces), which works on the points.
  settledPts() {
    const t = this.circuit.track;
    if (!t.smooth || t.pts.length < 2) return t.pts;
    const T = !t.open && this.world.T;
    return (T ? controlsOf(Array.from(T.x, (x, i) => [x, T.y[i]]), true) : !t.open ? null : controlsOf(openLine(t.pts, t.smooth), false)) || t.pts;
  }
  settleSmooth() {
    const t = this.circuit.track;
    if (this.readOnly || !t.smooth || t.pts.length < 2) return;
    const pts = this.settledPts(), was = this.world.T;
    this.change(['track'], (c) => { c.track.pts = pts; delete c.track.smooth; if (was && !c.track.open) retrack(c, was); });
  }
  smoothLevel() { const t = this.circuit && this.circuit.track; return t && t.pts.length >= 2 ? t.smooth | 0 : this.smooth; }
  setSmooth(level) {
    level = clamp(level | 0, 0, 3);
    this.smooth = level;
    remember('cm-smooth', String(level));
    const t = this.circuit.track;
    if (this.readOnly || t.pts.length < 2 || (t.smooth | 0) === level) return;
    const was = this.world.T;
    this.change(['track'], (c) => {
      if (level) c.track.smooth = level; else delete c.track.smooth;
      // (the road moves by a few metres: what stands along it moves with it)
      if (was && !c.track.open) retrack(c, was, 30);
    });
    if (!t.open) this.clearRoadProps();
  }
  resetAlong(c) { c.pitU = null; c.pitLen = null; c.startU = null; c.zones = []; c.szones = []; c.kerbs = []; c.track.hills = []; c.gantries = c.gantries.slice(0, 2); }

  applyTemplate(id) {
    const tpl = TEMPLATES[id];
    if (!tpl) return;
    this.change(['track'], (c) => {
      // (what stands on the old road is set on the new ground once, below, and not by the track as well)
      this.world.propH = null;
      c.track.pts = fitToPlot(tpl.pts); delete c.track.open; delete c.track.smooth;
      c.pitU = null; c.pitLen = null; c.startU = null; c.zones = []; c.szones = []; c.kerbs = []; c.track.hills = [];
      c.gantries = (tpl.extras || []).filter((e) => e.t === 'gantry').map((e) => ({ u: e.u }));
      for (const p of tpl.props || []) {
        // make room for it
        c.props = c.props.filter((q) => Math.hypot(q.x - p.x, q.y - p.y) > footprint(q) + footprint(p));
        c.props.push({ ...p });
      }
    });
    if (!this.clearRoadProps()) this.world.buildProps();
    this.frame();
  }

  // ---- the road, a part at a time ------------------------------------------------------------
  // The road can be laid in as many goes as it takes: a drawing or a piece adds a part at an open
  // end, and any part can be drawn again later. Until its ends are joined it is not a track (no
  // start line, no race): it is shown as a plain road with a ➕ at each end.

  isOpen() { const t = this.circuit && this.circuit.track; return !!(t && t.open && t.pts.length >= 2); }
  // how far (m) a finger's width reaches on the plot where the camera is now
  snapR(e) {
    if (e && e.plot) return 20;
    const a = this.screenOf(this.cam.x, this.cam.z), b = this.screenOf(this.cam.x + 20, this.cam.z), c = this.screenOf(this.cam.x, this.cam.z + 20);
    const px = Math.max(1, Math.min(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1])));
    return clamp((34 * 20) / px, 12, 70);
  }
  // the road's new shape: built if it is a loop; what stood along a loop that was redrawn in part stays put
  applyRoad(pts, open, wasT = null, smooth = null) {
    this.change(['track'], (c) => {
      c.track.pts = pts;
      if (smooth !== null) { delete c.track.smooth; if (smooth) c.track.smooth = smooth; }
      if (open) { c.track.open = true; this.resetAlong(c); } else {
        const fresh = !!c.track.open || !wasT;
        delete c.track.open;
        if (fresh) this.resetAlong(c); else retrack(c, wasT);
      }
    });
    if (!open) this.clearRoadProps();
  }
  // would these points make a loop a car can drive?
  loops(pts) { return pts.length >= 3 && !!build({ ...this.circuit.track, pts, open: false }); }

  // A finished stroke of the pencil. Nothing there yet: a loop drawn in one go is a track at once,
  // anything else is the first part. Otherwise it adds to an end it touches, or, drawn from the
  // road back to the road, takes the place of the part between. It never wipes the road.
  applyStroke(stroke, e) {
    const c = this.circuit, pts = c.track.pts, hint = (k) => this.onHint && this.onHint(k);
    const R = this.snapR(e), d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const s0 = stroke[0], s1 = stroke[stroke.length - 1];
    if (pts.length < 2) {
      // (a loop: the finger came back to where it began)
      const L = polyLength(stroke, false);
      let acc = 0, back = false;
      for (let i = 1; i < stroke.length && !back; i++) { acc += d(stroke[i], stroke[i - 1]); back = acc > L * 0.6 && d(stroke[i], s0) < Math.max(14, R * 0.7); }
      if (back && L > 120) {
        const ctrl = strokeToControls(stroke, false);
        if (ctrl) { this.setTrack(ctrl, this.smooth); this.clearRoadProps(); return true; }
      }
      const part = strokeToPart(stroke);
      if (!part) { hint('hint_draw'); return false; }
      this.applyRoad(part, true, null, this.smooth);
      hint('trackOpen');
      return true;
    }
    const open = this.isOpen();
    // (on the road as it is shown: smoothed, it lies a little off the line through the drawing's points)
    const reach = Math.max((c.track.width || DEFAULT_WIDTH) / 2 + 3, R * 0.8), T = !open && this.world.T;
    const shown = T ? null : { xy: openLine(pts, c.track.smooth) };
    const onRoad = (q) => (T ? nearest(T, q[0], q[1]).d : nearestOnLine(shown, q[0], q[1]).d) < reach;
    if (open) {
      const F = pts[0], Z = pts[pts.length - 1];
      const endAt = (q) => (d(q, Z) < R ? 'last' : d(q, F) < R ? 'first' : null);
      const e0 = endAt(s0), e1 = endAt(s1);
      let end = e0 || e1, st = e0 ? stroke : stroke.slice().reverse();
      // (between a ➕ and the middle of the road: the last stretch drawn again, not road doubling back)
      if (end && !(e0 && e1) && onRoad(e0 ? s1 : s0)) end = null;
      if (end) {
        const part = strokeToPart(st);
        if (!part) { hint('trackOpen'); return false; }
        // (its far end on the road's other end: the loop is closed, if that makes a track)
        const other = end === 'last' ? F : Z;
        let r = d(part[part.length - 1], other) < R ? extendTrack(pts, part, end, true) : null;
        if (r && (r.open || !this.loops(r.pts))) r = null;
        if (!r) r = extendTrack(pts, part, end, false);
        if (!r) { hint('trackOpen'); return false; }
        this.applyRoad(r.pts, r.open);
        hint(r.open ? 'trackOpen' : 'loopClosed');
        return true;
      }
    }
    // from the road to the road: that part again
    if (onRoad(s0) && onRoad(s1)) {
      const part = strokeToPart(stroke), r = part && spliceTrack(pts, open, part);
      if (r && (open || this.loops(r.pts))) { this.applyRoad(r.pts, open, this.world.T); hint('partChanged'); return true; }
    }
    hint(open ? 'drawFromEnd' : 'drawOnRoad');
    return false;
  }

  // a piece of the toy set, laid at the road's open end (the first one where the camera looks)
  addPiece(id) {
    const c = this.circuit, hint = (k) => this.onHint && this.onHint(k);
    if (c.track.pts.length >= 2 && !c.track.open) { hint('trackClosedPieces'); return false; }
    // (a piece is laid as it is, bend for bend: the smoothing of a drawn road is not for it)
    const pts = this.settledPts();
    const from = pts.length >= 2 ? endPose(pts) : { x: clamp(this.cam.x - 60, -HALF + 120, HALF - 200), y: clamp(this.cam.z, -HALF + 120, HALF - 120), dir: 0 };
    const part = piecePart(id, from.x, from.y, from.dir);
    if (!part || !part.every(inRoom)) { hint('noRoom'); return false; }
    if (pts.length < 2) { this.applyRoad(part, true, null, 0); return true; }
    // (its end on the start: the loop is closed)
    let r = Math.hypot(part[part.length - 1][0] - pts[0][0], part[part.length - 1][1] - pts[0][1]) < 30 ? extendTrack(pts, part, 'last', true) : null;
    if (r && (r.open || !this.loops(r.pts))) r = null;
    if (!r) r = extendTrack(pts, part, 'last', false);
    if (!r) { hint('noRoom'); return false; }
    this.applyRoad(r.pts, r.open, null, 0);
    if (!r.open) hint('loopClosed');
    return true;
  }

  // join the ends of the road as it is (true if there is a loop afterwards)
  closeTrack() {
    if (!this.isOpen()) return !!this.world.T;
    const pts = this.circuit.track.pts;
    if (this.readOnly) return false;
    if (!this.loops(pts)) { if (this.onHint) this.onHint('needMoreRoad'); return false; }
    this.applyRoad(pts.map((p) => [p[0], p[1]]), false);
    return true;
  }

  clearTrack() { this.change(['track'], (c) => { c.track.pts = []; delete c.track.open; delete c.track.smooth; c.zones = []; c.szones = []; c.kerbs = []; c.gantries = []; c.track.hills = []; c.pitU = null; c.pitLen = null; c.startU = null; }); }

  // ---- the lap's speeds ------------------------------------------------------------------------
  // The five fastest stretches (green, with the top speed reached on each) and the five slowest
  // corners (orange, with the speed at the apex), for a fresh car on a dry day, numbered from the
  // most extreme. Worked out a moment after the road last changed, not on every move of a drag.
  speedsSoon() {
    clearTimeout(this.speedsT);
    this.speedsT = setTimeout(() => this.refreshSpeeds(), 260);
  }
  setShowSpeeds(on) { this.showSpeeds = on; remember('cm-speeds', on ? '1' : '0'); this.refreshSpeeds(); }
  refreshSpeeds() {
    clearTimeout(this.speedsT);
    const T = this.world.T;
    const g = this.speeds;
    if (T === this._speedsT && this.showSpeeds === this._speedsOn) { g.visible = !!(T && this.showSpeeds && this.circuit); return; }
    this._speedsT = T; this._speedsOn = this.showSpeeds;
    while (g.children.length) {
      const m = g.children[0];
      g.remove(m);
      if (m.geometry) m.geometry.dispose();
      // Only dispose owned SpriteMaterials + CanvasTextures; band meshes use shared cached basic() materials!
      if (m.isSprite && m.material) { if (m.material.map) m.material.map.dispose(); m.material.dispose(); }
    }
    this.speedInfo = null; g.visible = true;
    if (!T || !this.showSpeeds || !this.circuit) return;
    const marks = this.speedInfo = speedMarks(T);
    const label = (rank, v, fast) => {
      const c = document.createElement('canvas'); c.width = 320; c.height = 128;
      const x = c.getContext('2d'), col = fast ? '#15803d' : '#c2410c';
      x.fillStyle = col; x.strokeStyle = '#fff'; x.lineWidth = 8;
      x.beginPath(); x.roundRect(6, 6, 308, 116, 58); x.fill(); x.stroke();
      x.fillStyle = '#fff'; x.beginPath(); x.arc(64, 64, 40, 0, Math.PI * 2); x.fill();
      x.fillStyle = col; x.font = '900 60px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(String(rank), 64, 68);
      x.fillStyle = '#fff'; x.font = '900 68px system-ui, sans-serif';
      x.fillText(String(Math.round(v * 3.6)), 204, 68);
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
      sp.renderOrder = 13; sp.raycast = () => {};
      return sp;
    };
    // the stretch of road each one names, as a band down its middle
    const band = (from, to, color) => {
      const pos = [], idx = [];
      for (let i = from, k = 0; k <= T.n; i = (i + 1) % T.n, k++) {
        // (lying on the road, so a bridge hides the band of the road under it)
        for (const s of [-1.6, 1.6]) pos.push(T.x[i] + T.nx[i] * s, surfaceH(T, i, s) + 0.35, T.y[i] + T.ny[i] * s);
        if (k) { const a = (k - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        if (i === to) break;
      }
      if (!idx.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx);
      const m = new THREE.Mesh(geo, basic(color, { side: THREE.DoubleSide, transparent: true, opacity: 0.8 }));
      m.renderOrder = 9; m.frustumCulled = false; m.raycast = () => {};
      g.add(m);
    };
    for (const [list, fast] of [[marks.fast, true], [marks.slow, false]]) {
      list.forEach((mk, r) => {
        band(mk.from, mk.to, fast ? '#22c55e' : '#fb923c');
        const sp = label(r + 1, mk.v, fast), side = fast ? 1 : -1;
        // A corner's label stands at its apex. A stretch's stands at the middle of its band: the top
        // speed itself is reached where the braking begins, right before the next corner's label.
        // (And beside the road, fast on one side and slow on the other, so two never sit on each other.)
        const at = fast ? (mk.from + Math.round((((mk.to - mk.from) % T.n) + T.n) % T.n / 2)) % T.n : mk.i;
        sp.position.set(T.x[at] + T.nx[at] * side * (T.width / 2 + 6), T.h[at] + 4, T.y[at] + T.ny[at] * side * (T.width / 2 + 6));
        g.add(sp);
      });
    }
    this._lastHandleS = -1;
    this.updateCamera(0);
  }

  // the road while its ends are open: a plain ribbon where the track will be, a ➕ at each end
  refreshOpenRoad() {
    for (const g of [this.openRoad, this.endMarks]) while (g.children.length) { const m = g.children[0]; g.remove(m); if (m.geometry) m.geometry.dispose(); }
    if (!this.isOpen()) return;
    const t = this.circuit.track, line = openLine(t.pts, t.smooth), n = line.length, half = (t.width || DEFAULT_WIDTH) / 2;
    const strip = (from, to, y, color) => {
      const pos = new Float32Array(n * 6), idx = [];
      for (let i = 0; i < n; i++) {
        const a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
        pos.set([line[i][0] + nx * from, y, line[i][1] + ny * from, line[i][0] + nx * to, y, line[i][1] + ny * to], i * 6);
        if (i < n - 1) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
      const m = new THREE.Mesh(g, basic(color, { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      m.frustumCulled = false; m.raycast = () => {};
      this.openRoad.add(m);
    };
    strip(-half, half, 0.3, '#565a63');
    strip(-half, -half + 0.6, 0.34, '#ffffff'); strip(half - 0.6, half, 0.34, '#ffffff');
    for (const p of [t.pts[0], t.pts[t.pts.length - 1]]) {
      const sp = new THREE.Sprite(this.plusMat);
      sp.position.set(p[0], 3, p[1]); sp.renderOrder = 12; sp.raycast = () => {};
      this.endMarks.add(sp);
    }
    this._lastHandleS = -1;
    this.updateCamera(0);
  }

  setTool(t) {
    this.touchActivity();
    // (the dots of a smoothed road would stand beside it, and a small move of one would do nothing:
    // moving points by hand begins from the road as it is)
    const settled = t === 'points' && this.circuit && this.circuit.track.smooth;
    if (t === 'points' && this.circuit) this.settleSmooth();
    this.tool = t;
    this.selected = null; this.hovered = null; this.roadHeld = this.roadHover = false; this.lightRoad();
    this.ring.visible = false;
    this.aimAt(null); this.dropPreview();
    this._lastCursor = null; this.el.style.cursor = '';
    this.refreshGlows && this.circuit && this.refreshGlows();
    if (this.onSelect) this.onSelect(null);
    this.refreshHandles(!!settled);
  }

  // ---- the selected prop ----------------------------------------------------------------

  select(p) {
    this.selected = p;
    this.roadHeld = this.roadHover = false; this.lightRoad();
    if (this.onSelect) this.onSelect(p);
    this.placeRing();
  }
  selectRoad() {
    this.select(null);
    this.roadHeld = true; this.lightRoad();
    if (this.onSelect) this.onSelect(null);
  }
  // the line through the middle of the road as it is shown (null: there is none)
  roadLine() {
    const t = this.circuit?.track, T = this.world.T;
    if (!t || t.pts.length < 2) return null;
    if (this.isOpen()) return openLine(t.pts, t.smooth);
    return T ? Array.from(T.x, (x, i) => [x, T.y[i]]) : null;
  }
  roadAt(p) {
    const t = this.circuit?.track;
    if (!t || t.pts.length < 2) return false;
    const half = (t.width || DEFAULT_WIDTH) / 2 + this.fingers(4);
    if (this.isOpen()) return nearestOnLine({ xy: openLine(t.pts, t.smooth) }, p.x, p.y).d < half;
    return !!this.world.T && nearest(this.world.T, p.x, p.y).d < half;
  }
  // where something drawn on the ground (or on the water) lies there
  above(x, y) { return this.world.propGround({ x, y }) + LIFT; }
  // a ring on the ground round a place, so many pixels wide however far off the camera is
  layRing(m, x, y, r, px, h = -Infinity) {
    const w = clamp(this.fingers(px) / r, 0.04, 0.6);
    if (Math.abs(w - (m.userData.w || 0)) > w * 0.12) { m.geometry.dispose(); m.geometry = new THREE.RingGeometry(1, 1 + w, 56).rotateX(-Math.PI / 2); m.userData.w = w; }
    for (let k = 0; k < 8; k++) h = Math.max(h, this.above(x + Math.cos(k * 0.785) * r, y + Math.sin(k * 0.785) * r));
    m.scale.setScalar(r); m.position.set(x, h, y);
  }
  // so many of the screen's pixels in metres on the plot
  fingers(px) { return (px * 2 * Math.tan((this.world.camera.fov * Math.PI) / 360) * this.cam.dist) / (this.rect().height || 700); }
  lightRoad() {
    const on = this.roadHeld || this.roadHover, m = this.roadLight, line = on ? this.roadLine() : null;
    m.visible = !!line;
    if (!line) { if (on) { this.roadHeld = this.roadHover = false; if (this.onSelect) this.onSelect(this.selected); } return; }
    m.geometry.dispose();
    const T = !this.isOpen() && this.world.T, half = (this.circuit.track.width || DEFAULT_WIDTH) / 2 + 1;
    m.geometry = T ? ribbon(T.n, true, (i, s) => [T.x[i] + T.nx[i] * half * s, surfaceH(T, i, half * s) + LIFT, T.y[i] + T.ny[i] * half * s])
      : ribbon(line.length, false, along(line, half, (x, y) => this.above(x, y)));
    m.material.opacity = this.roadHeld ? 0.55 : 0.28;
  }
  placeRing() {
    const p = this.selected;
    this.ring.visible = !!p;
    this.setGlow('sel', p);
    if (!p) return;
    const r = footprint(p) + 2;
    this.layRing(this.ring, p.t === 'wall' ? (p.x + p.x2) / 2 : p.x, p.t === 'wall' ? (p.y + p.y2) / 2 : p.y, r, 3);
  }
  // (a wall is its two ends: they go round its middle, or away from it)
  turnWall(p, a, k) {
    const mx = (p.x + p.x2) / 2, my = (p.y + p.y2) / 2, c = Math.cos(a) * k, s = Math.sin(a) * k, r1 = (v) => clamp(Math.round(v * 10) / 10, -HALF, HALF);
    const dx = (p.x2 - p.x) / 2, dy = (p.y2 - p.y) / 2, ex = dx * c + dy * s, ey = -dx * s + dy * c;
    if (Math.hypot(ex, ey) < 1.5) return;
    p.x = r1(mx - ex); p.y = r1(my - ey); p.x2 = r1(mx + ex); p.y2 = r1(my + ey);
  }
  rotateSelected(a = Math.PI / 8) { const p = this.selected; if (!p) return; this.change(['props'], () => { if (p.t === 'wall') this.turnWall(p, a, 1); else p.r = Math.round(((p.r || 0) + a) * 1000) / 1000; }); this.placeRing(); }
  scaleSelected(k) { const p = this.selected; if (!p) return; this.change(['props'], () => { if (p.t === 'wall') this.turnWall(p, 0, k); else p.s = clamp(Math.round((p.s || 1) * k * 100) / 100, 0.4, 3); }); this.placeRing(); }
  // one more of the selected thing, beside it (a wall: alongside), and that one is selected
  duplicateSelected() {
    const p = this.selected;
    if (!p || this.readOnly) return;
    const c = this.cam, d = footprint(p) * 2 + 3, q = JSON.parse(JSON.stringify(p));
    let dx = Math.cos(c.yaw) * d, dy = -Math.sin(c.yaw) * d;
    const out = (x, y) => Math.abs(x) > HALF - 2 || Math.abs(y) > HALF - 2;
    if (out(p.x + dx, p.y + dy) || (p.x2 !== undefined && out(p.x2 + dx, p.y2 + dy))) { dx = -dx; dy = -dy; }
    const r1 = (v) => Math.round(v * 10) / 10;
    q.x = clamp(r1(p.x + dx), -HALF + 2, HALF - 2); q.y = clamp(r1(p.y + dy), -HALF + 2, HALF - 2);
    if (p.x2 !== undefined) { q.x2 = r1(p.x2 + dx); q.y2 = r1(p.y2 + dy); }
    this.change(['props'], (cc) => { cc.props.push(q); });
    this.select(q);
  }
  deleteSelected() { const p = this.selected; if (!p && this.roadHeld) { this.select(null); this.clearTrack(); return; } if (!p) return; this.change(['props'], (c) => { c.props = c.props.filter((q) => q !== p); }); this.select(null); }

  // ---- camera ----------------------------------------------------------------------------

  // The whole circuit (with none yet: the whole plot) in the part of the screen that the bars and panels leave free
  // (this.insets: how many pixels they take at each side).
  frame() {
    const c = this.cam, pts = this.circuit?.track.pts, has = pts && pts.length >= 3, { width: W, height: H } = this.rect();
    const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw), P = has ? pts : [[-HALF, -HALF], [HALF, -HALF], [HALF, HALF], [-HALF, HALF]];
    // (across the screen and down it, whichever way the plot is turned)
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of P) { const u = x * cs - y * sn, v = x * sn + y * cs; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const { l, r, t, b } = (this.insets && W ? this.insets() : null) || { l: 0, r: 0, t: 0, b: 0 };
    const half = Math.tan((this.world.camera.fov * Math.PI) / 360) * 2, m = has ? 70 : 0;       // (a metre away: how much of the plot the screen's height holds)
    const fw = Math.max(0.3, (W - l - r) / (W || 1)), fh = Math.max(0.3, (H - t - b) / (H || 1)), aspect = Math.max(0.3, W / (H || 1));
    // (what lies nearer than the middle looks larger: a little more room for that)
    const dist = clamp(Math.max((u1 - u0 + m) / (half * aspect * fw), ((v1 - v0 + m) * Math.sin(this.pitchGoal || c.pitch)) / (half * fh)) * 1.1, 380, 2200);
    const tall = half * dist, u = (u0 + u1) / 2 - ((l - r) / 2 / (H || 1)) * tall, v = (v0 + v1) / 2 - ((t - b) / 2 / (H || 1)) * tall;
    this.camGoal = { x: u * cs + v * sn, z: -u * sn + v * cs, dist };
    this.touchActivity();
  }
  setView(top) { this.pitchGoal = top ? 1.35 : 0.85; this.touchActivity(); }
  // nearer (k < 1) or further, keeping the plot point under a screen position where it is (none: the middle)
  zoomBy(k, at = null) {
    this.touchActivity();
    this.camGoal = null;
    const c = this.cam, was = at && this.plotUnder(at);
    c.dist = clamp(c.dist * k, 60, 2200);
    if (!was) return;
    this.updateCamera(0);
    this.world.camera.updateMatrixWorld();
    const now = this.plotUnder(at);
    if (!now) return;
    c.x = clamp(c.x + was.x - now.x, -HALF, HALF); c.z = clamp(c.z + was.y - now.y, -HALF, HALF + 200);
  }
  plotUnder(e) { const [x, y] = this.ndc(e), p = this.world.pick(x, y, 0); return p && Math.hypot(p.x - this.cam.x, p.y - this.cam.z) < 4000 ? p : null; }
  // (the arrow keys: so many of the screen's heights to the side and down)
  nudge(sx, sy) { this.camGoal = null; this.touchActivity(); const h = this.rect().height; this.panBy({ ...this.cam }, -sx * h, -sy * h); }

  updateCamera(dt) {
    const c = this.cam;
    if (this.camGoal) {
      const k = Math.min(1, dt * 4);
      c.x += (this.camGoal.x - c.x) * k; c.z += (this.camGoal.z - c.z) * k; c.dist += (this.camGoal.dist - c.dist) * k;
      if (Math.abs(this.camGoal.dist - c.dist) < 1) this.camGoal = null;
    }
    if (this.pitchGoal) {
      c.pitch += (this.pitchGoal - c.pitch) * Math.min(1, dt * 6);
      if (Math.abs(this.pitchGoal - c.pitch) < 0.004) { c.pitch = this.pitchGoal; this.pitchGoal = 0; }
    }
    const cam = this.world.camera;
    const h = Math.sin(c.pitch) * c.dist, back = Math.cos(c.pitch) * c.dist;
    cam.position.set(c.x + Math.sin(c.yaw) * back, h, c.z + Math.cos(c.yaw) * back);
    cam.lookAt(c.x, 0, c.z);
    // the near plane follows the distance: only update projection matrix when it actually changes
    const near = clamp(c.dist * 0.04, 0.3, 40);
    if (near !== this._lastCamNear || cam.far !== 6000) {
      this._lastCamNear = near;
      cam.near = near; cam.far = 6000;
      cam.updateProjectionMatrix();
    }
    // handles keep a finger-friendly size on screen (only rescale when distance or overlays changed)
    const s = c.dist / 90;
    if (Math.abs(s - this._lastHandleS) > 1e-4) {
      this._lastHandleS = s;
      if (this.selected) this.placeRing();      // (its ring keeps its width on the screen)
      const ls = s * clamp((cam.aspect || 1) * 1.15, 0.5, 1);
      for (let i = 0; i < this.handles.children.length; i++) this.handles.children[i].scale.setScalar(s);
      for (let i = 0; i < this.endMarks.children.length; i++) this.endMarks.children[i].scale.setScalar(s * 5.5);
      for (let i = 0; i < this.speeds.children.length; i++) { const m = this.speeds.children[i]; if (m.isSprite) m.scale.set(ls * 9.4, ls * 3.76, 1); }
    }
    if (this.selected) GLOW.sel.opacity = 0.42 + 0.14 * Math.sin(performance.now() / 260);
  }

  // ---- overlays ----------------------------------------------------------------------------

  refreshHandles(trackChanged = true) {
    if (trackChanged) {
      this.refreshOpenRoad();
      this.lightRoad();
      this.speedsSoon();
    }
    const g = this.handles;
    while (g.children.length) g.remove(g.children[0]);
    if (!this.circuit || this.tool !== 'points') return;
    const geo = this.handleGeo;
    this.circuit.track.pts.forEach(([x, y], i) => {
      const m = new THREE.Mesh(geo, basic(i === 0 ? '#22c55e' : '#ff3b3b', { depthTest: false }));
      m.renderOrder = 11;
      m.position.set(x, 2, y);
      m.userData.i = i;
      g.add(m);
    });
    this._lastHandleS = -1;
    this.updateCamera(0);
  }

  // (at: how high the band lies at a place. Unsaid: on top of whatever is there, a bridge too)
  showStroke(pts, at = (x, y) => this.world.topAt(x, y) + LIFT) {
    const n = Math.min(pts.length, this._strokeMax);
    const buf = this._strokeBuf, [w, fill, rim] = STROKE[this.tool] || STROKE.draw, half = (w || this.circuit?.track.width || DEFAULT_WIDTH) / 2;
    if (n === 1) { this.strokeLine.material.uniforms.fill.value.set(fill); this.strokeLine.material.uniforms.rim.value.set(rim); }
    // (only the last few points are new or turn with the new ones)
    for (let i = n <= 3 ? 0 : n - 3; i < n; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], k = i * 6;
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * half, ny = (dx / l) * half;
      buf[k] = p[0] - nx; buf[k + 1] = at(p[0] - nx, p[1] - ny); buf[k + 2] = p[1] - ny;
      buf[k + 3] = p[0] + nx; buf[k + 4] = at(p[0] + nx, p[1] + ny); buf[k + 5] = p[1] + ny;
    }
    this.strokeLine.geometry.setDrawRange(0, Math.max(0, n - 1) * 6);
    if (n > 0) {
      const from = Math.max(0, n - 3) * 6;
      this._strokeAttr.addUpdateRange(from, n * 6 - from);
      this._strokeAttr.needsUpdate = true;
    }
    this.strokeLine.visible = n > 1;
  }

  // ---- pointer -------------------------------------------------------------------------------

  ndc(e) {
    const r = this.rect();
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
    const v = this._scrV.set(x, h, y).project(this.world.camera);
    const r = this.rect();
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
      this.touchActivity();
      document.activeElement?.blur?.();         // (a name being typed is done; the phone's keyboard goes)
      this.aimAt(null);
      if (this.onTouch) this.onTouch();
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        // a second finger: cancel what the first started, move the camera
        if (op && op.cancel) op.cancel();
        op = null; this.working = false;
        this.pitchGoal = 0;
        gesture = { ...two(), cam: { ...this.cam } };
        return;
      }
      if (e.button === 2 || e.button === 1) { gesture = { mouse: true, x: e.clientX, y: e.clientY, cam: { ...this.cam }, rotate: e.button === 2 && e.shiftKey }; this.camGoal = null; this.pitchGoal = 0; el.style.cursor = 'grabbing'; return; }
      this.camGoal = null;
      op = this.startOp(e, lastTap);
      this.working = !!op;
      // (nothing to take hold of there, with the hand – or in a room one only watches: the finger moves the map)
      if (!op && (this.readOnly || this.tool === 'move')) {
        const p = !this.readOnly && this.plotAt(e);
        gesture = { mouse: true, x: e.clientX, y: e.clientY, cam: { ...this.cam }, road: !!p && this.roadAt(p) };
        el.style.cursor = 'grabbing';
      }
      if (op && op.tapInfo) lastTap = op.tapInfo;
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.active || !pts.has(e.pointerId)) {
        if (this.active && !pts.size) this.hover(e);
        return;
      }
      // (the button is up and nobody said so: let go outside the window, or while the page stood still)
      if (e.pointerType === 'mouse' && e.buttons === 0) { up(e); return; }
      this.touchActivity();
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gesture && gesture.mouse) {
        const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
        if (Math.hypot(dx, dy) >= 6) gesture.road = false;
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
      if (gesture) {
        if (gesture.road) { this.selectRoad(); this.touchActivity(); }   // (a tap on it, not a drag of the map)
        if (!pts.size) { gesture = null; this._lastCursor = null; }
        return;
      }
      this.working = false;
      if (op && op.end) op.end(e);
      op = null;
    };
    // (on the whole page: a release that lands on a button ends the stroke as well, or undo would wait for it forever)
    addEventListener('pointerup', up);
    addEventListener('pointercancel', (e) => { if (!pts.has(e.pointerId)) return; if (op && op.cancel) op.cancel(); op = null; this.working = false; pts.delete(e.pointerId); gesture = null; });
    el.addEventListener('pointerleave', () => { if (!pts.size) { this.aimAt(null); if (this.roadHover) { this.roadHover = false; this.lightRoad(); } if (this.hovered) { this.hovered = null; this.setGlow('hover', null); } } });
    el.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      // (a pinch on a trackpad comes as a wheel with ctrl; a wheel's own notch may be a hundred and more)
      this.zoomBy(Math.exp(clamp(e.deltaY, -160, 160) * (e.ctrlKey ? 0.01 : 0.0012)), e);
    }, { passive: false });
  }

  panBy(from, dx, dy) {
    const r = this.rect();
    const k = (from.dist / r.height) * 1.1;
    const cy = Math.cos(this.cam.yaw), sy = Math.sin(this.cam.yaw);
    const mx = -dx * k, mz = -dy * k / Math.max(0.5, Math.sin(this.cam.pitch));
    this.cam.x = clamp(from.x + mx * cy + mz * sy, -HALF, HALF);
    this.cam.z = clamp(from.z - mx * sy + mz * cy, -HALF, HALF + 200);
  }

  // What a press at p (on the plot) takes hold of, whichever tool is in hand: the thing there (null: nothing, the
  // tool does its own work). Not under a brush; and on the road the tools for the road come first.
  takes(p) {
    const tool = this.tool;
    if (this.readOnly || tool.startsWith('paint:')) return null;
    if (tool.startsWith('place:') || tool.startsWith('lm:')) {
      // (things are set close to each other, and at the foot of a mountain: only what is right under the hand)
      const q = this.propAt(p, Math.max(1, this.fingers(3)));
      return q && q !== this.selected && footprint(q) > 14 && Math.hypot(q.x - p.x, q.y - p.y) > footprint(q) * 0.5 ? null : q;
    }
    const hit = this.propAt(p);
    if (!hit || tool === 'move' || tool === 'erase' || hit === this.selected || tool === 'draw' || tool === 'wall') return hit;
    return this.roadAt(p) ? null : hit;
  }
  // the thing under the mouse glows, with any tool that can take hold of it; and the road, for the hand and the eraser
  hover(e) {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    const p = this.readOnly ? null : this.plotAt(e), over = p && this.takes(p);
    const road = !!p && !over && (this.tool === 'move' || this.tool === 'erase') && this.roadAt(p);
    if (road !== this.roadHover) { this.roadHover = road; this.lightRoad(); this.touchActivity(); }
    const hit = over === this.selected && this.tool !== 'erase' ? null : over;
    if (hit !== this.hovered) {
      this.hovered = hit;
      this.setGlow('hover', hit);
      this.touchActivity();
    }
    this.aimAt(this.readOnly || over || road ? null : e);
    const cur = over || road ? 'pointer' : this.readOnly || this.tool === 'move' ? 'grab' : this.tool === 'erase' ? 'default' : 'crosshair';
    if (cur !== this._lastCursor) { this._lastCursor = cur; this.el.style.cursor = cur; }
  }

  // What a press would do where the mouse is (e; null: nothing to show): the brush's edge, the thing about to be
  // placed, or the spot on the road that would be tapped.
  aimAt(e) {
    const tool = this.tool, place = tool.startsWith('place:') ? tool.slice(6) : tool.startsWith('lm:') ? tool : '';
    const p = e && this.circuit ? this.plotAt(e) : null;
    let r = 0, x = 0, y = 0, h, col = '#ffffff';
    // (the ground brush: the very cells a press would paint)
    const ground = p ? this.brushAt(p) : -1;
    if (ground >= 0) { paint(this._cells.fill(0), p.x, p.y, BRUSH, 1); this.world.showBrush(this._cells, ground, 0.6); this.touchActivity(); }
    else if (this.world.liveU.live.value && !this.world.brushGoes) { this.world.hideBrush(); this.touchActivity(); }
    if (p) {
      x = p.x; y = p.y;
      if (place) r = footprint({ t: place, s: 1 }) + 2;
      else if (ROAD_TOOLS.has(tool) && this.world.T) {
        // (the tap goes to the road: the ring sits on it, or is red where the road is too far off)
        const T = this.world.T, q = nearest(T, x, y);
        r = T.width / 2 + 2;
        if (Math.abs(q.lat) > T.width / 2 + 20) col = '#ff5a5a'; else { x = T.x[q.i]; y = T.y[q.i]; h = surfaceH(T, q.i, 0) + LIFT; }
      }
    }
    if (this.aim.visible || r) this.touchActivity();
    this.aim.visible = r > 0;
    if (r) { this.layRing(this.aim, x, y, r, 2.5, h); this.aim.material.color.set(col); }
    // the thing itself, where it would stand
    if (!r || !place) { if (this.preview) this.preview.visible = false; return; }
    if (!this.preview || this.preview.userData.t !== place) {
      this.dropPreview();
      const m = this.preview = propModel({ t: place, x: 0, y: 0, r: 0, s: 1 }, cityOf(this.circuit)?.biome);
      m.traverse((o) => {
        if (!o.isMesh) return;
        o.raycast = () => {}; o.castShadow = false;
      });
      m.userData.t = place;
      this.overlay.add(m);
    }
    const at = { t: place, x, y, r: 0, s: 1 };
    this.faceRoad(at);
    this.preview.visible = true;
    this.preview.position.set(x, this.world.propGround(at), y); this.preview.rotation.y = at.r;
  }
  // the ground as the city has it, with its sea or its river
  ownGround() { if (this._own?.city !== this.circuit.city) this._own = { city: this.circuit.city, g: cityGround(cityOf(this.circuit)) }; return this._own.g; }
  // the ground a press there would paint (-1: none): the brush's own, or the city's where the eraser rubs paint out
  brushAt(p) {
    if (this.tool === 'erase') { const own = groundAt(this.ownGround(), p.x, p.y); return groundAt(decodeGround(this.circuit.ground), p.x, p.y) === own ? -1 : own; }
    if (!this.tool.startsWith('paint:')) return -1;
    const k = GROUND[this.tool.slice(6)] ?? 0, own = new THREE.Color((BIOMES[cityOf(this.circuit)?.biome] || BIOMES.temperate).ground).getHSL({}).h;
    return k === GROUND.grass && own < 0.2 ? GROUND.lawn : k;      // (land that is yellow by itself: grass is painted on it)
  }
  // painting the ground: seen at once where the brush has been, built when it is lifted
  // (own: with the eraser, what each cell goes back to)
  paintOp(p, type, own = null) {
    const c = this.circuit, before = this.snapshot(), g = decodeGround(c.ground), was = g.slice(), over = new Uint8Array(GRID * GRID);
    let at = p;
    // (all the way from where it was: a quick hand is seen only now and then)
    const brush = (q) => {
      const n = Math.max(1, Math.ceil(Math.hypot(q.x - at.x, q.y - at.y) / (CELL / 2)));
      for (let k = 1; k <= n; k++) {
        const x = at.x + ((q.x - at.x) * k) / n, y = at.y + ((q.y - at.y) * k) / n;
        paint(over, x, y, BRUSH, 1); if (!own) paint(g, x, y, BRUSH, type);
      }
      if (own) over.forEach((v, i) => { if (v) g[i] = own[i]; });
      at = q;
      this.world.showBrush(over, type);
    };
    brush(p);
    return {
      move: (ev) => { const q = this.plotAt(ev); if (q) brush(q); },
      end: () => {
        this.world.hideBrush(true);
        if (!g.some((v, i) => v !== was[i])) return;      // (it was like that already: nothing to undo)
        c.ground = encodeGround(g);
        this.world.repaintGround(g, true);
        if (g.some((v, i) => (v === GROUND.water) !== (was[i] === GROUND.water))) this.world.buildTrack();
        this.commit(before);
      },
      cancel: () => this.world.hideBrush(),
    };
  }
  dropPreview() {
    if (!this.preview) return;
    this.overlay.remove(this.preview);
    this.preview.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
    this.preview = null;
  }

  setGlow(kind, p) {
    const cur = this.glows[kind];
    const erase = this.tool === 'erase';
    // Fast path: same prop (non-wall) moved or rotated -> transform in place instead of rebuilding propModel!
    if (cur && p && p.t !== 'wall' && cur.userData.prop === p && cur.userData.s === p.s && cur.userData.erase === erase && cur.userData.t === p.t) {
      cur.position.set(p.x, this.world.propGround(p), p.y);
      cur.rotation.y = p.r || 0;
      return;
    }
    const key = p ? `${p.t}|${p.x}|${p.y}|${p.r}|${p.s}|${p.x2}|${p.y2}|${erase}` : '';
    if (cur && cur.userData.prop === p && cur.userData.key === key) return;
    if (cur) {
      this.overlay.remove(cur);
      cur.traverse((o) => { if (o.isInstancedMesh) o.dispose(); if (o.userData.band) o.geometry.dispose(); });
    }
    this.glows[kind] = null;
    if (!p || !this.circuit || !this.circuit.props.includes(p)) return;
    let m = propModel(p, cityOf(this.circuit)?.biome);
    m.position.y += this.world.propGround(p);
    const material = kind === 'sel' ? GLOW.sel : erase ? GLOW.erase : GLOW.hover;
    m.traverse((o) => {
      if (!o.isMesh) return;
      o.raycast = () => {};
      if (o.material && o.material.side === THREE.BackSide) { o.visible = false; return; } // outlines
      o.material = material;
      o.castShadow = o.receiveShadow = false;
    });
    m.scale.multiplyScalar(1.015);
    // (a wall is a thread from high up: the light on it is a band some pixels wide)
    if (p.t === 'wall') {
      const band = new THREE.Mesh(ribbon(2, false, along([[p.x, p.y], [p.x2, p.y2]], Math.max(1.5, this.fingers(4)), (x, y) => this.above(x, y))), kind === 'sel' ? BAND.sel : erase ? BAND.erase : BAND.hover), g = new THREE.Group();
      band.renderOrder = 7; band.raycast = () => {}; band.userData.band = true;
      g.add(m, band); m = g;
    }
    m.userData.prop = p; m.userData.key = key; m.userData.t = p.t; m.userData.s = p.s; m.userData.erase = erase;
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
    const held = tool === 'erase' ? null : this.takes(p);
    // A pen starts on top of things as well, so there only a tap takes hold; a drag draws. What is held already is
    // dragged by any tool.
    if (held && held !== this.selected && PENS.has(tool)) return this.tapOr(e, () => this.select(held), () => { this.select(null); return this.toolOp(e, p, lastTap); });
    if (held) return this.holdOp(e, p, held);
    if (this.roadHeld || (this.selected && tool !== 'move')) this.select(null);
    // (the road: a tap with the hand takes hold of it, a drag moves the map: bindPointer)
    return this.toolOp(e, p, lastTap);
  }
  // a tap does one thing, a drag another (drag(): the operation it starts)
  tapOr(e, tap, drag) {
    let op = null, far = false;
    return {
      move: (ev) => {
        if (!far) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return; far = true; op = drag(); }
        if (op && op.move) op.move(ev);
      },
      end: (ev) => { if (!far) tap(); else if (op && op.end) op.end(ev); },
      cancel: () => { if (op && op.cancel) op.cancel(); },
    };
  }
  // a thing on the plot in hand: selected, and dragged along
  holdOp(e, p, hit) {
    const c = this.circuit;
    this.select(hit);
    const before = this.snapshot();
    const ox = p.x - hit.x, oy = p.y - hit.y;
    let ghost = null, moved = false;
    const disposeGhost = () => {
      if (!ghost) return;
      this.overlay.remove(ghost);
      ghost.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
      ghost = null;
    };
    return {
      move: (ev) => {
        const q = this.plotAt(ev);
        if (!q) return;
        // (a click whose hand shakes a little moves nothing)
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
        if (!moved) { moved = true; this.world.buildProps(hit); ghost = propModel(hit, cityOf(c)?.biome); this.overlay.add(ghost); }
        const dx = q.x - ox - hit.x, dy = q.y - oy - hit.y;
        hit.x = Math.round((hit.x + dx) * 10) / 10; hit.y = Math.round((hit.y + dy) * 10) / 10;
        if (hit.t === 'wall') {
          hit.x2 += dx; hit.y2 += dy;
          disposeGhost();
          ghost = propModel(hit, cityOf(c)?.biome);
          this.overlay.add(ghost);
        } else {
          if (FACE_ROAD.has(hit.t)) this.faceRoad(hit);
          ghost.position.set(hit.x, this.world.propGround(hit), hit.y);
          ghost.rotation.y = hit.r || 0;
        }
        this.placeRing();
      },
      end: () => { disposeGhost(); if (moved) { this.world.buildProps(); this.commit(before); } },
      cancel: () => { disposeGhost(); if (moved) this.restore(before); },
    };
  }
  toolOp(e, p, lastTap) {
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
          this.showStroke(stroke);
        },
        end: () => {
          this.showStroke([]);
          this.applyStroke(stroke, e);
        },
        cancel: () => this.showStroke([]),
      };
    }

    if (tool === 'points') {
      // nearest handle on screen
      const r0 = this.rect();
      const [sx, sy] = [e.clientX - r0.left, e.clientY - r0.top];
      let best = -1, bd = 32;
      if (e.plot) { bd = 20; c.track.pts.forEach(([x, y], i) => { const d = Math.hypot(x - p.x, y - p.y); if (d < bd) { bd = d; best = i; } }); }
      else c.track.pts.forEach(([x, y], i) => { const [hx, hy] = this.screenOf(x, y, 2); const d = Math.hypot(hx - sx, hy - sy); if (d < bd) { bd = d; best = i; } });
      const now = performance.now();
      // a new point on the road where it was tapped, between the two it lies between
      const insert = () => {
        const pts = c.track.pts;
        if (pts.length < 2 || pts.length >= 400) return false;
        const line = centreline(pts, this.isOpen()), q = nearestOnLine(line, p.x, p.y);
        if (q.d > (c.track.width || DEFAULT_WIDTH) + (c.track.smooth ? 20 : 0)) return false;
        const at = Math.min(pts.length, Math.floor(q.k / line.perSeg) + 1);
        this.change(['track'], () => { pts.splice(at, 0, [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]); });
        return true;
      };
      if (best >= 0) {
        if (lastTap.i === best && now - lastTap.t < 380 && c.track.pts.length > (c.track.open ? 2 : 4)) {
          this.change(['track'], () => { c.track.pts.splice(best, 1); });
          return { tapInfo: { t: 0, i: -1 } };
        }
        const before = this.snapshot();
        let moved = false, dragTimer = 0, lastBuild = 0, dirty = false;
        const tapInfo = { t: now, i: best };
        const rebuildNow = () => {
          dragTimer = 0; dirty = false; lastBuild = performance.now();
          if (this.isOpen()) this.refreshOpenRoad();
          else { this.world.buildTrack(); this.refreshOpenRoad(); }
        };
        return {
          tapInfo,
          move: (ev) => {
            // (a finger that only trembles is a tap, not a drag)
            if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
            const q = this.plotAt(ev);
            if (!q) return;
            moved = true; dirty = true;
            c.track.pts[best] = [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10];
            this.handles.children[best]?.position.set(q.x, 2, q.y);
            this.speeds.visible = false;                               // (they belong to the road as it was)
            const tNow = performance.now();
            const gap = this.isOpen() ? 16 : 55;
            if (tNow - lastBuild >= gap) {
              if (dragTimer) { clearTimeout(dragTimer); dragTimer = 0; }
              rebuildNow();
            } else if (!dragTimer) {
              dragTimer = setTimeout(rebuildNow, gap - (tNow - lastBuild));
            }
          },
          end: () => {
            if (dragTimer) { clearTimeout(dragTimer); dragTimer = 0; }
            if (moved) { if (dirty || this.isOpen()) this.world.buildTrack(); this.refreshHandles(true); this.commit(before); }
            // a tap on the road well beside a point (but in reach of it for a drag) adds a point there
            else if (!e.plot && bd > 15 && insert()) tapInfo.t = 0;
          },
          cancel: () => { if (dragTimer) { clearTimeout(dragTimer); dragTimer = 0; } this.restore(before); },
        };
      }
      insert();
      return null;
    }

    if (tool.startsWith('paint:')) return this.paintOp(p, this.brushAt(p));

    if (tool.startsWith('place:') || tool.startsWith('lm:')) {
      const t = tool.startsWith('lm:') ? tool : tool.slice(6);
      const prop = { t, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, r: 0, s: 1 };
      this.faceRoad(prop);
      const before = this.snapshot();
      const ghost = propModel(prop, cityOf(c)?.biome);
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
      this.roadHover = false; this.lightRoad();
      const hit = this.propAt(p);
      if (hit) { this.change(['props'], (cc) => { cc.props = cc.props.filter((q) => q !== hit); }); return null; }
      const T = this.world.T;
      // (what belongs to the road: rubbed out on it, and not from the other end of the plot)
      const q = T && nearest(T, p.x, p.y);
      if (T && q.d < T.width / 2 + Math.max(12, this.fingers(12))) {
        const u = q.i / T.n, near = (a) => a.findIndex((z) => Math.abs(((z.u - u + 1.5) % 1) - 0.5) * T.length < 30);
        for (const key of ['zones', 'gantries', 'kerbs']) {
          const k = near(c[key]);
          if (k >= 0) { this.change(['track'], (cc) => { cc[key].splice(k, 1); }); return null; }
        }
        // (a straight-mode zone: anywhere along it)
        const sk = (c.szones || []).findIndex((z) => (((u - z.u) % 1) + 1) % 1 * T.length <= z.len + 8);
        if (sk >= 0) { this.change(['track'], (cc) => { cc.szones.splice(sk, 1); }); return null; }
        const hk = c.track.hills.findIndex((h) => Math.abs(((h[0] - u + 1.5) % 1) - 0.5) * T.length < 60);
        if (hk >= 0) { this.change(['track'], (cc) => { cc.track.hills.splice(hk, 1); }); return null; }
      }
      // (the road itself: one still being laid goes at once; a finished one is taken hold of first, and its 🗑️ does it)
      if (this.roadAt(p)) { if (this.isOpen()) this.clearTrack(); else this.selectRoad(); return null; }
      // (and painted ground: rubbed out down to the city's own)
      { const own = this.brushAt(p); return own >= 0 ? this.paintOp(p, own, this.ownGround()) : null; }
    }

    if (tool === 'move') { this.select(null); return null; }

    // Drawn along the road with the pen: the pit lane (from where the pen starts to where it stops, on the side
    // of the road it was drawn on) and a straight-mode zone (the stretch of road the pen went along).
    if (tool === 'pitlane' || tool === 'szone') {
      const T = this.world.T;
      if (!T) { hint(this.isOpen() ? 'trackOpen' : 'needTrack'); return null; }
      const reach = T.width / 2 + 40, q0 = nearest(T, p.x, p.y);
      if (q0.d > reach) { hint('hint_' + tool); return null; }
      const stroke = [[p.x, p.y]], lats = [q0.lat];
      // (where along the road the pen is, followed from sample to sample: a road crossing this one does not take it)
      let at = q0.i, run = 0;
      // (on the road it goes along, and not on the bridge over that)
      const high = (x, y) => Math.max(this.above(x, y), surfaceH(T, at, (x - T.x[at]) * T.nx[at] + (y - T.y[at]) * T.ny[at]) + LIFT);
      this.showStroke(stroke, high);
      return {
        move: (ev) => {
          const q = this.plotAt(ev); if (!q) return;
          const l = stroke[stroke.length - 1];
          if (Math.hypot(q.x - l[0], q.y - l[1]) <= 2) return;
          stroke.push([q.x, q.y]);
          const n = nearest(T, q.x, q.y, at);
          if (n.d <= reach) {
            let d = n.i - at; if (d > T.n / 2) d -= T.n; else if (d < -T.n / 2) d += T.n;
            run += d; at = n.i; lats.push(n.lat);
          }
          this.showStroke(stroke, high);
        },
        end: () => {
          this.showStroke([]);
          // (drawn against the way the cars go: the same stretch, from its other end)
          let from = run < 0 ? at : q0.i, len = Math.min(Math.abs(run) * STEP, T.length * 0.44);
          if (tool === 'pitlane') {
            const side = [...lats].sort((a, b) => a - b)[lats.length >> 1] >= 0 ? 1 : -1;
            // (the pits stand on the ground and need room: of the stretch drawn, the longest part that is not a
            // bridge, the way up to one, a hill, under a bridge, or the inside of a corner too tight for the garages)
            const room = T.pit.offset + PITS.front + PITS.depth + 0.5;
            const n = Math.round(len / STEP), ok = (i) => T.h[i] < 0.5 && !(side * T.k[i] > 0 && Math.abs(T.k[i]) * room > 0.8)
              && !T.crossings.some((x) => Math.abs(((i - x.under + T.n * 1.5) % T.n) - T.n / 2) <= x.span + 6);
            let best = 0, bestAt = from, run = 0;
            for (let k = 0; k <= n; k++) { if (ok(wrap(T, from + k))) { run++; if (run > best) { best = run; bestAt = wrap(T, from + k - run + 1); } } else run = 0; }
            from = bestAt; len = Math.max(0, best - 1) * STEP;
            if (len < 30) { hint('hint_pitlane'); return; }
            const u = Math.round((wrap(T, from + Math.round(len / STEP / 2)) / T.n) * 1000) / 1000;
            this.change(['track'], (cc) => { cc.pitU = u; cc.pitLen = Math.round(len); cc.track.pitSide = side === T.insideSide ? 'in' : 'out'; });
            return;
          }
          if (len < 30) {
            // a tap: the stretch the car would have chosen for itself here, or 150 m from the finger
            const own = straightZones(T);
            from = q0.i; len = 150;
            if (own[from] && !own.every((v) => v)) {
              let a = from, b = from;
              while (own[wrap(T, a - 1)]) a = wrap(T, a - 1);
              while (own[wrap(T, b + 1)]) b = wrap(T, b + 1);
              from = a; len = Math.max(40, ((b - a + T.n) % T.n) * STEP);
            }
          }
          const u = Math.round((from / T.n) * 1000) / 1000;
          this.change(['track'], (cc) => {
            cc.szones = cc.szones || [];
            if (cc.szones.length >= 8) cc.szones.shift();
            cc.szones.push({ u, len: Math.round(len) });
            // (the wings that move belong to the cars with Overtake mode)
            if (cc.rules.overtake !== 'overtake') cc.rules.overtake = 'overtake';
          });
        },
        cancel: () => this.showStroke([]),
      };
    }

    if (ROAD_TOOLS.has(tool)) {
      const T = this.world.T;
      if (!T) { hint(this.isOpen() ? 'trackOpen' : 'needTrack'); return null; }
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

  // the prop under a plot point (the smallest that covers it), or so near it (tol, metres) that a finger means it:
  // a wall is a line a few pixels wide from high above
  propAt(p, tol = Math.max(3, this.fingers(9))) {
    let best = null, bd = Infinity;
    for (const q of this.circuit.props) {
      let d;
      if (q.t === 'wall') d = segDist(p.x, p.y, q.x, q.y, q.x2, q.y2) - tol;
      else d = Math.hypot(q.x - p.x, q.y - p.y) - footprint(q) - tol;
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
    const boats = boatsOffRoad(c, T);          // (the boats are moved, not cleared)
    const keep = c.props.filter((p) => {
      if (p.t.startsWith('lm:') || p.t === 'hotel') return true;
      if (p.t === 'wall') return true;
      const q = nearest(T, p.x, p.y);
      return q.d > T.width / 2 + footprint(p) + 2;
    });
    if (keep.length === c.props.length && !boats) return false;
    c.props = keep;
    this.world.buildProps();
    if (this.onChange) this.onChange(c);
    return true;
  }
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

export { PROPS, BIOMES, mat };
