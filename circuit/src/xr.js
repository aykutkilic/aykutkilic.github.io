// Headsets (WebXR immersive-vr), in two ways:
//
//  * Racing: you sit in your car. Right trigger is the gas, left trigger the
//    brake; hold both controllers like a steering wheel and turn them (or use
//    a thumbstick). A / X: boost, B / Y: overtake, thumbstick click: pit.
//    A board on the dashboard shows the place, the lap and the flags.
//  * Building: the circuit is a model on a table in front of you. Point with
//    the right controller and pull the trigger to use the tool; the board on
//    the left controller picks the tool. Left thumbstick turns and zooms the
//    table. No smooth turning of you yourself – that makes people sick.
import { THREE, canvasTex } from './gfx.js?v=9542c19.12221759';
import { t } from './i18n.js?v=9542c19.12221759';

const TABLE_SCALE = 1 / 450;   // 900 m plot → 2 m table
const TOOLS = [
  ['draw', '✏️'], ['points', '🔴'], ['erase', '🧽'], ['move', '✋'],
  ['place:tree', '🌳'], ['place:house', '🏠'], ['place:grandstand', '🏟️'], ['place:hotel', '🏨'],
  ['paint:water', '💧'], ['paint:sand', '🏖️'], ['undo', '↩️'], ['race', '🏁'],
];

export class XR {
  constructor(renderer, world) {
    this.r = renderer;
    this.world = world;
    renderer.xr.enabled = true;
    this.rig = new THREE.Group();
    this.cam = new THREE.PerspectiveCamera(70, 1, 0.05, 5000);
    this.rig.add(this.cam);
    world.scene.add(this.rig);
    this.mode = null;          // 'race' | 'edit'
    this.session = null;
    this.ctrls = [0, 1].map((i) => this.makeController(i));
    this.board = this.makeBoard(0.7, 0.26, 512, 190);
    this.board.mesh.position.set(0, -0.32, -0.75);
    this.board.mesh.rotation.x = -0.35;
    this.rig.add(this.board.mesh);
    this.board.mesh.visible = false;
    this.table = new THREE.Group();
    this.palette = this.makePalette();
    this.onRaceFromEdit = null;
    this.editTool = 'draw';
    renderer.xr.addEventListener('sessionend', () => this.ended());
  }

  get on() { return this.r.xr.isPresenting; }

  async supported() {
    if (!navigator.xr?.isSessionSupported) return false;
    try { return await navigator.xr.isSessionSupported('immersive-vr'); } catch { return false; }
  }

  async start(mode) {
    if (this.session) return;
    this.mode = mode;
    this.r.xr.setReferenceSpaceType(mode === 'race' ? 'local' : 'local-floor');
    const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    if (this.r.xr.setFoveation) this.r.xr.setFoveation(1);
    await this.r.xr.setSession(s);
    this.session = s;
    this.enter(mode);
  }
  stop() { if (this.session) this.session.end(); }

  enter(mode) {
    this.mode = mode;
    this.board.mesh.visible = mode === 'race';
    this.palette.mesh.visible = mode === 'edit';
    if (mode === 'edit') this.toTable(true);
    else this.toTable(false);
  }

  ended() {
    this.toTable(false);
    this.session = null;
    this.mode = null;
    this.board.mesh.visible = false;
    if (this.onEnd) this.onEnd();
  }

  // the world's layers go onto the table (and back)
  toTable(on) {
    const L = this.world.layers;
    const keys = ['ground', 'road', 'props', 'live', 'editor', 'cars'];
    // (the table is the plot made small: the sun's shadows, which are the plot's size, are not for it)
    this.world.onTable = on;
    this.world.applyShadows();
    if (on && !this.table.parent) {
      this.world.scene.add(this.table);
      for (const k of keys) this.table.add(L[k]);
      this.table.scale.setScalar(TABLE_SCALE);
      this.table.position.set(0, 0.8, -1.0);
      this.table.rotation.set(0, 0, 0);
      this.rig.position.set(0, 0, 0); this.rig.rotation.set(0, 0, 0);
      this.world.layers.sky.scale.setScalar(0.02);
      if (!this.tableTop) {
        this.tableTop = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.2, 0.78, 40).translate(0, 0.39, 0), new THREE.MeshLambertMaterial({ color: '#8b5a3c' }));
        this.tableTop.position.set(0, 0, -1.0);
      }
      this.world.scene.add(this.tableTop);
    } else if (!on && this.table.parent) {
      for (const k of keys) this.world.scene.add(L[k]);
      this.world.scene.remove(this.table);
      this.world.scene.remove(this.tableTop);
      this.world.layers.sky.scale.setScalar(1);
    }
  }

  makeController(i) {
    const ray = this.r.xr.getController(i), grip = this.r.xr.getControllerGrip(i);
    const c = { i, ray, grip, src: null, side: '', pressed: {}, };
    ray.addEventListener('connected', (e) => { c.src = e.data; c.side = e.data.handedness; });
    ray.addEventListener('disconnected', () => { c.src = null; });
    // a pointer line and a little controller model
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: '#ffd23b' }));
    line.scale.z = 3;
    ray.add(line);
    c.line = line;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.12), new THREE.MeshLambertMaterial({ color: '#333' }));
    grip.add(body);
    this.rig.add(ray, grip);
    return c;
  }

  makeBoard(w, h, pw, ph) {
    const can = document.createElement('canvas');
    can.width = pw; can.height = ph;
    const tex = new THREE.CanvasTexture(can);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    return { can, tex, mesh, g: can.getContext('2d') };
  }

  makePalette() {
    const b = this.makeBoard(0.3, 0.24, 400, 320);
    b.mesh.position.set(0, 0.08, -0.05);
    b.mesh.rotation.x = -0.6;
    this.drawPalette(b);
    return b;
  }
  drawPalette(b = this.palette) {
    const g = b.g;
    g.clearRect(0, 0, 400, 320);
    g.fillStyle = 'rgba(27,27,47,0.9)'; g.beginPath(); g.roundRect(0, 0, 400, 320, 24); g.fill();
    TOOLS.forEach(([id, icon], k) => {
      const x = 10 + (k % 4) * 96, y = 10 + Math.floor(k / 4) * 100;
      g.fillStyle = id === this.editTool ? '#ffd23b' : '#ffffff';
      g.beginPath(); g.roundRect(x, y, 88, 92, 16); g.fill();
      g.font = '56px system-ui, "Apple Color Emoji", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(icon, x + 44, y + 50);
    });
    b.tex.needsUpdate = true;
  }

  pad(c) { return c.src?.gamepad || null; }
  btn(c, k) { const p = this.pad(c); return !!p?.buttons[k]?.pressed; }
  val(c, k) { const p = this.pad(c); return p?.buttons[k]?.value || 0; }
  edge(c, k) { const now = this.btn(c, k), was = c.pressed[k]; c.pressed[k] = now; return now && !was; }
  hand(side) { return this.ctrls.find((c) => c.side === side) || null; }

  // ---- racing --------------------------------------------------------------------

  // what the controllers ask of the car (racer.xrInput)
  raceInput() {
    if (this.mode !== 'race') return null;
    const L = this.hand('left'), R = this.hand('right');
    const out = { thr: R ? this.val(R, 0) : 0, brk: L ? this.val(L, 0) : 0, boost: (R && this.btn(R, 4)) || (L && this.btn(L, 4)), ot: (R && this.btn(R, 5)) || (L && this.btn(L, 5)) };
    // the wheel: the tilt of the line between both hands
    if (L && R && L.src && R.src) {
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      L.grip.getWorldPosition(a); R.grip.getWorldPosition(b);
      const d = b.sub(a);
      const roll = Math.atan2(-d.y, Math.hypot(d.x, d.z));
      out.steer = Math.max(-1, Math.min(1, roll / 0.9));
    }
    for (const c of [R, L]) {
      const p = c && this.pad(c);
      if (p && Math.abs(p.axes[2] || 0) > 0.15) out.steer = p.axes[2];
      if (c && this.edge(c, 3) && this.onPit) this.onPit();
    }
    return out;
  }

  // sit in the car
  followCar(car) {
    if (this.mode !== 'race' || !car) return;
    this.rig.position.set(car.x, (car.h || 0) + 1.1, car.y);
    this.rig.rotation.set(0, -car.yaw - Math.PI / 2, 0);
  }

  drawBoard(lines, flag = '') {
    const { g, can, tex } = this.board;
    g.clearRect(0, 0, can.width, can.height);
    g.fillStyle = flag === 'yellow' ? 'rgba(255,210,59,0.95)' : flag === 'blue' ? 'rgba(47,123,255,0.95)' : 'rgba(27,27,47,0.85)';
    g.beginPath(); g.roundRect(0, 0, can.width, can.height, 30); g.fill();
    g.fillStyle = flag === 'yellow' ? '#1b1b2f' : '#ffffff';
    g.textAlign = 'center';
    g.font = '900 64px system-ui, sans-serif';
    g.fillText(lines[0] || '', can.width / 2, 78);
    g.font = '700 40px system-ui, sans-serif';
    g.fillText(lines[1] || '', can.width / 2, 140);
    tex.needsUpdate = true;
  }

  // ---- building ------------------------------------------------------------------------

  // every frame while building: point, pull, move the table
  editFrame(editor, dt) {
    if (this.mode !== 'edit') return;
    const L = this.hand('left'), R = this.hand('right') || this.ctrls[0];
    if (L) {
      // the palette rides on the left hand
      L.grip.add(this.palette.mesh);
      const p = this.pad(L);
      if (p) {
        const x = p.axes[2] || 0, y = p.axes[3] || 0;
        if (Math.abs(x) > 0.2) this.table.rotation.y -= x * dt * 1.2;
        if (Math.abs(y) > 0.2) this.table.scale.setScalar(Math.max(TABLE_SCALE * 0.5, Math.min(TABLE_SCALE * 6, this.table.scale.x * (1 - y * dt))));
      }
    }
    if (!R) return;
    const ray = new THREE.Raycaster();
    const m = new THREE.Matrix4().extractRotation(R.ray.matrixWorld);
    ray.ray.origin.setFromMatrixPosition(R.ray.matrixWorld);
    ray.ray.direction.set(0, 0, -1).applyMatrix4(m);
    // the palette first
    const ph = ray.intersectObject(this.palette.mesh, false)[0];
    if (ph && ph.uv) {
      R.line.scale.z = ph.distance;
      if (this.edge(R, 0)) {
        const col = Math.floor(ph.uv.x * 4), row = Math.floor((1 - ph.uv.y) * 3);
        const tool = TOOLS[row * 4 + col];
        if (tool) this.pickTool(editor, tool[0]);
      }
      return;
    }
    // then the table: where on the plot is it pointing?
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.table.position.y);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return;
    R.line.scale.z = ray.ray.origin.distanceTo(hit);
    const local = this.table.worldToLocal(hit.clone());
    const plot = { x: local.x, y: local.z };
    const fake = { plot, clientX: 0, clientY: 0, button: 0 };
    const pressed = this.btn(R, 0);
    if (pressed && !this.op && !R.pressed.t) this.op = editor.startOp(fake, { t: 0, i: -1 }) || { none: true };
    else if (pressed && this.op?.move) this.op.move(fake);
    else if (!pressed && this.op) { if (this.op.end) this.op.end(fake); this.op = null; }
    R.pressed.t = pressed && !this.op;
  }

  pickTool(editor, id) {
    if (id === 'undo') { editor.undo(); return; }
    if (id === 'race') { if (this.onRaceFromEdit) this.onRaceFromEdit(); return; }
    this.editTool = id;
    editor.setTool(id);
    this.drawPalette();
  }

  hint(mode) { return mode === 'race' ? t('vrRaceHint') : t('vrEditHint'); }
}
