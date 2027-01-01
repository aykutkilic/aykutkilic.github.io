// Racing on the circuit: the cars on screen, the camera behind yours, the
// buttons a child presses (or tilting the phone, a keyboard, a gamepad, the
// headset's controllers), the HUD, the minimap and the results.
import { THREE } from './gfx.js?v=228eb98.01010036';
import { boatsOffRoad } from './circuit.js?v=228eb98.01010036';
import { landOf } from './terrain.js?v=228eb98.01010036';
import { makeRace, step, standings, scSample, attitude, groundUnder, DT, NO_INPUT, tyreMu, ticksDue, shownAt, keepPose, showPose, truePose, followRemote, botDrive, takeBack } from './sim.js?v=228eb98.01010036';
import { RaceStats } from './stats.js?v=228eb98.01010036';
import { whiteOf } from './textures.js?v=228eb98.01010036';
import { carModel, updateCar, setTyreColor, shadowMat, WHEEL_R, Fleet } from './car.js?v=228eb98.01010036';
import { PitCrew } from './pitcrew.js?v=228eb98.01010036';
import { Particles, SkidMarks } from './fx.js?v=228eb98.01010036';
import { Mirrors } from './mirror.js?v=228eb98.01010036';
import { PEAK_SLIP } from './vehicle.js?v=228eb98.01010036';
const WX_ICON = { sun: '☀️', rain: '🌧️', snow: '❄️', fog: '🌫️', storm: '⛈️' };
const SK_UP = new THREE.Vector3(), SK_SIDE = new THREE.Vector3(), SK_P = new THREE.Vector3();
import { COMPOUNDS, aidsOf, tyresOf, pitsOpen, activeAero } from './rules.js?v=228eb98.01010036';
import { racingLine, speedProfile } from './line.js?v=228eb98.01010036';
import { t, applyDom } from './i18n.js?v=228eb98.01010036';
import { unpackCar } from './net.js?v=228eb98.01010036';
// what of a car keepTrack keeps
const TRACKED = ['x', 'y', 'h', 'yaw', 'v', 'vl', 'yr', 'steer', 'prog', 'lap', 'i', 'lat', 'lapStart', 'best', 'spin', 'respawn', 'ghost'];
import { CAR } from './vehicle.js?v=228eb98.01010036';
import { sfx, engineSound, othersSound, tyreSound, silence, unlock, setMuted, isMuted } from './audio.js?v=228eb98.01010036';
import { ahead, pointAt, bankLift, pitRange, surfaceH, nearest, STEP } from './track.js?v=228eb98.01010036';
import { safetyCarModel } from './safetycar.js?v=228eb98.01010036';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// three letters for the tower, as broadcasts write drivers' names
const code = (name) => (String(name || '').normalize('NFD').replace(/[^\p{L}]/gu, '').toUpperCase().slice(0, 3) || '???').replace(/[<>&]/g, '');
const fmt = (s) => { if (!s && s !== 0) return '–'; const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(2)}`; };
const LINE_N = 70; // pieces of racing line shown ahead of the car (4 m each)
const DRIVE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyE', 'KeyQ', 'KeyF', 'ShiftLeft', 'ShiftRight']);
const HELMETS = ['#ffd23b', '#ffffff', '#ff8a00', '#22c55e', '#2f7bff', '#ff5fb7'];
const CAM_MODES = [[-7.2, 2.15, 9, 1.0], [-15, 5, 16, 1.2], [-0.32, 1.16, 30, 0.75]];

export class Racer {
  constructor(world, root) {
    this.world = world;
    this.root = root;
    this.race = null;
    this.models = new Map();
    this.fx = new Particles();
    world.scene.add(this.fx.points);
    this.skid = new SkidMarks();
    world.scene.add(this.skid.mesh);
    this.mirrors = new Mirrors();
    this.scCar = safetyCarModel();
    world.scene.add(this.scCar.group);
    // the racing line painted on the road ahead of the player's car (a driving aid)
    {
      const g = new THREE.BufferGeometry(), n = LINE_N + 1, idx = [];
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 8), 4).setUsage(THREE.DynamicDrawUsage));
      for (let k = 0; k < LINE_N; k++) idx.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 1, 2 * k + 3, 2 * k + 2);
      g.setIndex(idx);
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 4), 2).setUsage(THREE.DynamicDrawUsage));
      // A band a little wider than a car (so it shows either side of the one driving on it), with
      // bright edges and an arrow on every piece pointing the way round. Drawn in its own colours:
      // no fog, no shading, so it reads from the low camera behind the car and far up the road.
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const x = c.getContext('2d');
      x.fillStyle = 'rgba(255,255,255,0.42)'; x.fillRect(0, 0, 128, 128);
      x.fillStyle = '#fff'; x.fillRect(0, 0, 14, 128); x.fillRect(114, 0, 14, 128);
      x.strokeStyle = '#fff'; x.lineWidth = 26; x.lineJoin = 'miter'; x.lineCap = 'butt';
      x.beginPath(); x.moveTo(14, 104); x.lineTo(64, 40); x.lineTo(114, 104); x.stroke();
      const tex = whiteOf(c);
      tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = world.renderer.capabilities.getMaxAnisotropy();
      this.lineMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, transparent: true, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      this.lineMesh.frustumCulled = false; this.lineMesh.renderOrder = 2; this.lineMesh.visible = false;
      world.scene.add(this.lineMesh);
    }
    this.keys = new Set();
    this.touch = { left: false, right: false, gas: false, brake: false, boost: false, ot: false };
    this.tilt = null; this.useTilt = false;
    this.camMode = 0;
    this.clock = { acc: 0 };  // (the race's time owed: sim.js ticksDue)
    this.paused = false;
    this.net = null;          // set by the room: { sendCar(car), isHost }
    this.onExit = null;       // (where) => …
    this.toastT = 0;
    this.camPos = new THREE.Vector3(); this.camLook = new THREE.Vector3();
    this._camTarget = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    this._inputs = new Map();
    this._mirHide = [];
    this._lastLineI = -1; this._lastLineV = -1; this._lastLineP = null;
    this._lastMM = 0;
    this._hudState = {};
    this.buildHud();
    this.bindKeys();
  }

  // players: [{ id, name, color, local }]
  start(circuit, players, opts = {}) {
    this.stop();
    this.circuit = circuit;
    boatsOffRoad(circuit, landOf(circuit).T);          // (boats in a road's way lie clear of it: circuit.js)
    this.race = makeRace(circuit, players, { seed: opts.seed, host: opts.host !== false, aiNames: opts.aiNames });
    if (!this.race) return false;
    this.localId = opts.localId || players.find((p) => p.local)?.id;
    this.world.setCircuit(circuit);
    this.world.setLook('race');
    this.models.clear();
    this.world.clear('cars');
    // (every car of the race drawn together: car.js)
    this.fleet = new Fleet(this.world.layers.cars, { shadows: true });
    this.fx.clear();
    this.kick = null;
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.skid.clear(); this.skid.mesh.visible = true;
    this.towerReset();
    // the timing: checkpoints round the lap, sectors, top speeds (each screen keeps its own)
    this.stats = new RaceStats(this.race.T.length, circuit.rules.laps, this.race.cars.map((c) => ({ id: c.id, name: c.name, color: c.color })));
    this.secShown = '';
    this._secKey = '';
    this._hudState = {};
    this._lastLineI = -1; this._lastLineV = -1; this._lastLineP = null;
    this._lastMM = 0;
    this.gearShown = ''; this.revsShown = -1;
    this.scWas = '';
    this.scCar.group.visible = false;
    this.fx.mat.uniforms.light.value = this.world.air.light;
    this.fuelWarned = this.tyreWarned = false;
    this.race.cars.forEach((car, k) => {
      const m = carModel({ color: car.color, number: car.number, sponsor: circuit.sponsor, helmet: HELMETS[k % HELMETS.length] });
      setTyreColor(m, COMPOUNDS[car.tyre.c].color);
      this.fleet.add(m);
      this.world.layers.cars.add(m.group);
      this.models.set(car.id, m);
      updateCar(m, car, 0);
      car.remote = null;
    });
    this.me = this.race.cars.find((c) => c.id === this.localId) || this.race.cars[0];
    // the pits: each garage in its car's colours, and its crew
    this.world.dressPits(this.race.cars);
    this.crew = new PitCrew(this.world.layers.cars, this.race, { shadows: this.world.quality.shadows >= 1024 });
    this.buildLine();
    this.mirrors.fit(this.models.get(this.me.id));
    this.mirrors.show(false);
    this.camMode = 0;
    this.glance = this.pitView = this.clock.acc = 0;
    this.finishedShown = false;
    this.results.hidden = true;
    this.pauseEl.hidden = true;
    clearInterval(this.netTimer); this.netTimer = 0; this.hud.querySelector('.netbar').hidden = true;
    this.track = []; this.lostSnap = null;
    this.tickAt = 0;
    this.paused = false;
    this.root.hidden = false;
    this.drawMinimapBase();
    this.layoutControls();
    this.snapCamera();
    this.hud.querySelector('.lights').hidden = false;
    this.setLights(0);
    // (which keys do what, on the grid, for whoever has a keyboard and no touch screen)
    this.keysHelp.hidden = matchMedia('(any-pointer: coarse)').matches;
    return true;
  }

  stop() {
    this.keys.clear();
    this.race = null;
    clearInterval(this.netTimer); this.netTimer = 0;
    if (this.lineMesh) this.lineMesh.visible = false;
    this.root.hidden = true;
    silence();
    this.mirrors.unfit();
    this.skid.mesh.visible = false;
    if (this.fleet) { this.fleet.dispose(); this.fleet = null; }
    this.world.clear('cars');
    this.models.clear();
    this.crew = null;
    this.world.dressPits(null);
  }

  // ---- the racing line on the road -------------------------------------------------
  // where its two edges are, all the way round (the road's height there, banking and hills included)
  buildLine() {
    const T = this.race.T, L = racingLine(T), n = T.n, w = 1.05;
    const e = this.lineEdges = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) {
      for (let s = 0; s < 2; s++) {
        const p = pointAt(T, i, L.lat[i] + (s ? w : -w));
        // (just above the road's surface, which is drawn a little above the ground and leans with the camber)
        e[i * 6 + s * 3] = p.x; e[i * 6 + s * 3 + 1] = surfaceH(T, i, L.lat[i] + (s ? w : -w)) + 0.17; e[i * 6 + s * 3 + 2] = p.y;
      }
    }
    this.lineApex = new Uint8Array(n);
    for (const i of L.apex) this.lineApex[i] = 1;
  }
  // Painted from just ahead of the car: green where it can go faster, yellow where it is at the speed
  // the corner ahead allows, red where it must brake. (The colour at each point is for the car's speed
  // now, so the red reaches the car at the moment to brake.) With less help, only the braking is shown.
  updateLine() {
    const race = this.race, me = this.me, show = aidsOf(race.rules).line;
    const on = show > 0 && me.human && !me.finished && !me.pit.state && race.phase !== 'done' && this.camMode !== 3;
    this.lineMesh.visible = on;
    if (!on) return;
    this.lineMesh.material.color.setScalar(1 - 0.42 * (this.world.air ? this.world.air.lamps : 0));      // (it has a light of its own: after dark less will do)
    const T = race.T, n = T.n, e = this.lineEdges, geo = this.lineMesh.geometry.attributes, pos = geo.position, col = geo.color, uv = geo.uv;
    // Coarsely quantize mu (0.05 steps) to prevent mid-frame speedProfile rebuilds as tyres wear slightly
    const dmg = me.damage || 0, rawMu = tyreMu(race, me) * (aidsOf(race.rules).pace || 0.94);
    const qMu = Math.round(rawMu * 20) / 20;
    const P = speedProfile(T, qMu, 1 - 0.3 * dmg, 1 + 0.3 * dmg), v = Math.max(me.v, 8);
    const iChanged = me.i !== this._lastLineI;
    if (!iChanged && P === this._lastLineP && Math.abs(v - this._lastLineV) < 0.25) return;
    this._lastLineI = me.i; this._lastLineP = P; this._lastLineV = v;
    const first = me.i + 1, v0 = ((first % 64) + 64) % 64;
    const posArr = pos.array, colArr = col.array, uvArr = uv.array, lim = P.lim, apex = this.lineApex;
    for (let k = 0; k <= LINE_N; k++) {
      const i = ((first + k) % n + n) % n, r = v / lim[i];
      const hot = clamp((r - 0.9) / 0.16, 0, 1), cool = clamp((r - 0.78) / 0.12, 0, 1);
      let R = cool, G = 1 - hot * 0.9, B = 0.1 * (1 - cool);
      let a = Math.min(1, (k + 1) / 2) * Math.min(1, (LINE_N - k) / 14);
      if (show < 2) a *= clamp((r - 0.86) / 0.08, 0, 1);
      if (apex[i]) { R = G = B = 1; }
      const c0 = k * 8;
      colArr[c0] = R; colArr[c0 + 1] = G; colArr[c0 + 2] = B; colArr[c0 + 3] = a;
      colArr[c0 + 4] = R; colArr[c0 + 5] = G; colArr[c0 + 6] = B; colArr[c0 + 7] = a;
      if (iChanged) {
        const o0 = k * 6, e0 = i * 6, u0 = k * 4;
        posArr[o0] = e[e0]; posArr[o0 + 1] = e[e0 + 1]; posArr[o0 + 2] = e[e0 + 2];
        posArr[o0 + 3] = e[e0 + 3]; posArr[o0 + 4] = e[e0 + 4]; posArr[o0 + 5] = e[e0 + 5];
        uvArr[u0] = 0; uvArr[u0 + 1] = v0 + k;
        uvArr[u0 + 2] = 1; uvArr[u0 + 3] = v0 + k;
      }
    }
    if (iChanged) { pos.needsUpdate = true; uv.needsUpdate = true; }
    col.needsUpdate = true;
  }

  // ---- HUD ------------------------------------------------------------------------

  buildHud() {
    const r = this.root;
    r.innerHTML = `
      <div class="hud">
        <div class="hud-tl plate"><div class="pos"><b class="pos-n"></b><small class="pos-tot"></small></div><div class="lapc"></div></div>
        <div class="tower"><div class="tw-head"><span class="tw-lap"></span><span class="tw-mode"></span></div><div class="tw-rows"></div></div>
        <div class="fl-banner" hidden></div>
        <div class="hud-tc"><div class="flag-banner" hidden></div><div class="toast" hidden></div><div class="netbar" hidden></div></div>
        <div class="hud-tr">
          <div class="tr-info plate"><canvas class="minimap" width="170" height="170"></canvas><div class="times"><span class="time-cur"></span><br><small class="time-best"></small></div><div class="secs"></div></div>
          <div class="hud-top-btns">
            <button class="mini pitb" data-tt="pitBtn" data-key="P">🔧<span data-t="pitBtn"></span></button>
            <button class="mini nextt" data-tt="nextTyres" data-key="T"><span class="tdot"></span></button>
            <button class="mini resetb" data-tt="resetCar" data-key="R">↩️</button>
            <button class="mini camb" data-tt="camera" data-key="C">🎥</button>
            <button class="mini tiltb" data-tt="tiltSteer">📱</button>
            <button class="mini fsb" data-tt="fullscreen">⛶</button>
            <button class="mini pauseb" data-tt="pause" data-key="Esc">⏸</button>
          </div>
        </div>
        <div class="lights"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="speedo dash">
          <svg class="arch" viewBox="0 0 300 190" aria-hidden="true">
            <g class="leg leg-ot"><path class="rim" d="M22 190 L44 70 Q50 24 100 24 L150 24"/><path class="band" id="arch-ot" d="M22 190 L44 70 Q50 24 100 24 L150 24"/><text dy="5"><textPath href="#arch-ot" startOffset="29%"></textPath></text></g>
            <g class="leg leg-sm"><path class="rim" d="M150 24 L200 24 Q250 24 256 70 L278 190"/><path class="band" id="arch-sm" d="M150 24 L200 24 Q250 24 256 70 L278 190"/><text dy="5"><textPath href="#arch-sm" startOffset="71%"></textPath></text></g>
          </svg>
          <div class="dash-in">
            <div class="revs">${'<i></i>'.repeat(10)}</div><b class="gear">N</b><b class="spd">0</b><small data-t="kmh"></small>
            <div class="dash-row"><div class="tyre"><span class="tdot"></span><span class="twear"><i></i></span></div><div class="fuel"><span class="ficon">⛽</span><span class="twear fbar"><i></i></span></div></div>
            <div class="boost-box"><button class="energy dash-boost" data-tt="boost" data-key="Space"><i></i><small data-t="boost"></small></button></div>
          </div>
        </div>
        <p class="keys-help" data-t="controlsHelp" hidden></p>
        <div class="ctrl ctrl-l">
          <button class="pad steer-l" aria-label="left">◀</button>
          <button class="pad steer-r" aria-label="right">▶</button>
        </div>
        <div class="ctrl ctrl-r">
          <button class="pad act boost" data-tt="boost">⚡<small data-t="boost"></small></button>
          <button class="pad act ot" data-tt="overtake">🚀<small data-t="overtake"></small></button>
          <button class="pad act sm" data-tt="smode">💨<small data-t="smode"></small></button>
          <button class="pad brake" aria-label="brake">🛑</button>
          <button class="pad gas" aria-label="gas">⏩</button>
        </div>
      </div>
      <div class="panel pause-menu" hidden>
        <h2 data-t="pause"></h2>
        <button class="big go resume">▶ <span data-t="resume"></span></button>
        <button class="big again">🔁 <span data-t="raceAgain"></span></button>
        <button class="big edit">🛠️ <span data-t="editCircuit"></span></button>
        <button class="big quit">🏠 <span data-t="quitRace"></span></button>
        <button class="big graphics">🎨 <span data-t="graphics"></span></button>
        <button class="big snd" aria-pressed="true"><i>🔊</i> <span data-t="sound"></span></button>
        <p class="help" data-t="controlsHelp"></p>
      </div>
      <div class="panel results" hidden>
        <h2 class="res-title"></h2>
        <div class="podium"></div>
        <table class="standings"></table>
        <details class="timing"></details>
        <div class="row actions"><button class="big go again">🔁 <span data-t="raceAgain"></span></button><button class="big edit">🛠️ <span data-t="editCircuit"></span></button><button class="big quit">🏠 <span data-t="quitRace"></span></button></div>
      </div>`;
    applyDom(r);
    this.hud = r.querySelector('.hud');
    this.results = r.querySelector('.results');
    this.pauseEl = r.querySelector('.pause-menu');
    this.mini = r.querySelector('.minimap');
    this.miniCtx = this.mini.getContext('2d');
    const q = (s) => this.hud.querySelector(s);
    this.ui = {
      posN: q('.pos-n'), posTot: q('.pos-tot'), lapc: q('.lapc'), spd: q('.spd'), gear: q('.gear'),
      revs: [...this.hud.querySelectorAll('.revs i')],
      timeCur: q('.time-cur'), timeBest: q('.time-best'), secs: q('.secs'),
      tdot: q('.tyre .tdot'), twear: q('.twear i'), energy: q('.energy i'),
      otEls: [...this.hud.querySelectorAll('.pad.ot, .leg-ot')],
      smEls: [...this.hud.querySelectorAll('.pad.sm, .leg-sm')],
      boost: q('.boost'), pitb: q('.pitb'), fbar: q('.fbar i'), nextDot: q('.nextt .tdot'),
      twLap: q('.tw-lap'), twMode: q('.tw-mode'), twRows: q('.tw-rows'), twHead: q('.tw-head'),
    };
    const hold = (sel, key) => {
      const b = r.querySelector(sel);
      const on = (e) => { e.preventDefault(); unlock(); this.touch[key] = true; b.classList.add('on'); };
      const off = (e) => { e.preventDefault(); this.touch[key] = false; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
    };
    hold('.steer-l', 'left'); hold('.steer-r', 'right'); hold('.gas', 'gas'); hold('.brake', 'brake'); hold('.boost', 'boost'); hold('.dash-boost', 'boost');
    // Overtake and S mode: a press, on the thumb pad or on its side of the arch
    const press = (sel, key) => r.querySelector(sel).addEventListener('pointerdown', (e) => { e.preventDefault(); unlock(); this.touch[key] = true; setTimeout(() => { this.touch[key] = false; }, 300); });
    press('.pad.ot', 'ot'); press('.leg-ot', 'ot'); press('.pad.sm', 'sm'); press('.leg-sm', 'sm');
    r.querySelector('.pitb').addEventListener('click', () => this.togglePit());
    r.querySelector('.nextt').addEventListener('click', () => this.cycleTyre());
    r.querySelector('.resetb').addEventListener('click', () => this.resetCar());
    r.querySelector('.camb').addEventListener('click', () => { this.camMode = (this.camMode + 1) % 3; });
    r.querySelector('.tiltb').addEventListener('click', () => this.toggleTilt());
    r.querySelector('.pauseb').addEventListener('click', () => this.pause(true));
    this.keysHelp = r.querySelector('.keys-help');
    r.querySelector('.graphics').addEventListener('click', () => this.onGraphics());
    r.querySelector('.snd').addEventListener('click', () => { setMuted(!isMuted()); this.paintSound(); if (this.onSound) this.onSound(); });
    r.querySelectorAll('.resume').forEach((b) => b.addEventListener('click', () => this.pause(false)));
    r.querySelectorAll('.again').forEach((b) => b.addEventListener('click', () => this.onExit && this.onExit('again')));
    r.querySelectorAll('.edit').forEach((b) => b.addEventListener('click', () => this.onExit && this.onExit('edit')));
    r.querySelectorAll('.quit').forEach((b) => b.addEventListener('click', () => this.onExit && this.onExit('home')));
  }

  paintSound() {
    const b = this.pauseEl.querySelector('.snd'), on = !isMuted();
    b.querySelector('i').textContent = on ? '🔊' : '🔇';
    b.setAttribute('aria-pressed', String(on)); b.classList.toggle('off', !on);
  }
  // Driving with keys: the thumb pads step aside, and come back at a touch.
  usingKeys(on) {
    if (this.onKeys === on) return;
    this.onKeys = on;
    this.hud.classList.toggle('keys', on);
  }

  layoutControls() {
    const r = this.race.rules;
    const q = (s) => this.hud.querySelector(s);
    q('.gas').hidden = r.autoThrottle;
    // (with Full or High help the car works Overtake and S mode by itself: the arch shows them, nothing to press)
    const own = !aidsOf(r).modes;
    q('.boost').hidden = !r.boost;
    q('.pad.ot').hidden = r.overtake !== 'overtake' || !own;
    q('.pad.sm').hidden = !activeAero(r) || !own;
    // the arch: Overtake (or DRS) up its left side, S mode down its right
    q('.leg-ot textPath').textContent = r.overtake === 'overtake' ? t('overtake') : r.overtake === 'drs' ? 'DRS' : '';
    q('.leg-sm textPath').textContent = activeAero(r) ? t('smode') : '';
    // (nothing lit or flashing from the race before)
    for (const e of this.hud.querySelectorAll('.leg, .pad.ot, .pad.sm')) e.classList.remove('on', 'ready', 'off');
    q('.leg-ot').classList.toggle('press', r.overtake === 'overtake' && own);
    q('.leg-sm').classList.toggle('press', activeAero(r) && own);
    q('.pitb').hidden = !pitsOpen(r);
    q('.nextt').hidden = q('.pitb').hidden || tyresOf(r).length < 2;
    q('.fuel').hidden = !r.fuel;
    q('.twear:not(.fbar)').hidden = !(r.tyreWear > 0);
    q('.boost-box').hidden = !r.boost;
    q('.ctrl-l').hidden = this.useTilt;
    // the pause stays reachable for a single player only; in a room the race goes on
    q('.pauseb').textContent = this.net ? '☰' : '⏸';
  }

  setLights(n) {
    this.hud.querySelectorAll('.lights i').forEach((el, k) => el.classList.toggle('on', k < n));
    this.world.setStartLights(n);
  }

  // ---- the connection to the room's host (net.js) ---------------------------------------------------------
  // lost: the computer drives this car (as an average driver) and a bar says so until the host is heard again;
  // count: the host says the car is ours again after n seconds (held: the host's computer drives it meanwhile,
  // and this screen follows it); yours: the car as the host's computer left it, driven here from now on.
  netEvent(what, info = {}) {
    const race = this.race, me = this.me;
    if (!race || !me) return;
    const bar = this.hud.querySelector('.netbar');
    const say = (text, cls = '') => { bar.innerHTML = text; bar.className = 'netbar ' + cls; bar.hidden = !text; };
    if (what === 'lost') {
      if (race.phase === 'done' || me.finished) return;
      // (where this car was when the host was last heard of, and half a second on: as far as the others are carried)
      const tr = this.track || [], at = Number.isFinite(info.at) && info.at > 0 ? info.at + 500 : 0;
      let snap = null;
      for (const e of tr) if (e.t <= at) snap = e;
      if (!this.lostSnap) this.lostSnap = snap;
      clearInterval(this.netTimer); this.netTimer = 0;
      // (a car that was following the host's computer is driven here again, from where it is)
      if (!me.local) { me.local = true; me.remote = null; me.netErr = null; me.pose0 = null; me.lastDist = undefined; me.prevI = me.i; }
      botDrive(me, true);
      say(`📡 ${t('netLost')}`, 'lost');
    } else if (what === 'count') {
      if (race.phase === 'done' || me.finished) { say(''); return; }
      if (info.held) { me.local = false; me.remote = null; me.netErr = null; me.bot = true; }
      else if (!me.bot) { say(''); return; }
      clearInterval(this.netTimer);
      let n = info.n || 3;
      const show = () => say(`${t('netBack')}<b>${n}</b>`, 'count');
      show(); sfx.click();
      this.netTimer = setInterval(() => {
        if (this.race !== race) { clearInterval(this.netTimer); this.netTimer = 0; return; }
        n--;
        if (n > 0) { show(); sfx.click(); return; }
        clearInterval(this.netTimer); this.netTimer = 0;
        // (counted down here alone: the car was never the host's, and is the player's again now)
        if (!info.held && me.local) { botDrive(me, false); this.netGo(); }
      }, 1000);
    } else if (what === 'yours') {
      clearInterval(this.netTimer); this.netTimer = 0; this.lostSnap = null;
      if (race.phase === 'done') { say(''); return; }
      // (as the host's computer left it: everything the network says of a car, then carried on to now)
      // (the battery and the damage are this screen's own: the host never knew them. The lap's clock is the
      // host's only if the computer began a new lap meanwhile.)
      const lap = me.lap, energy = me.energy, damage = me.damage;
      me.remote = null; me.local = false;
      if (!unpackCar(me, info.a, info.at)) { me.local = true; botDrive(me, false); this.netGo(); return; }
      takeBack(race, me, me.remote, performance.now());
      if (me.lap !== lap) me.lapStart = race.t - info.lapIn;
      me.energy = energy; me.damage = damage;
      this.netGo();
    } else if (what === 'found') {
      // (heard again: the bar stays until the host gives the word)
      if (!me.bot) say('');
    } else if (what === 'off') { clearInterval(this.netTimer); this.netTimer = 0; say(''); }
  }
  // This screen's own car a few seconds back, ten times a second (in a room). When the host is lost, every other
  // car on this screen stops where the host last said it was, while the computer drives this one on; should this
  // screen then host the race, its car goes back to where it was then, as everyone else's does – no lead for
  // the new host (restoreLost, main.js).
  keepTrack(now) {
    const me = this.me;
    if (!me || !me.local || me.bot || now - (this.trackT || 0) < 100) return;
    this.trackT = now;
    const tr = this.track || (this.track = []);
    tr.push({ t: now, s: TRACKED.map((k) => me[k]), laps: me.lapTimes.length });
    if (tr.length > 40) tr.shift();
  }
  restoreLost() {
    const me = this.me, snap = this.lostSnap, race = this.race;
    this.lostSnap = null;
    if (!snap || !me || !race || !me.local || !me.bot || me.finished || me.pit.state || race.phase !== 'race') return;
    TRACKED.forEach((k, i) => { me[k] = snap.s[i]; });
    me.lapTimes.length = Math.min(me.lapTimes.length, snap.laps);
    me.pose0 = null; me.lastDist = undefined; me.prevI = me.i; me.netErr = null;
  }
  // the room changed hands: "again" is the host's to press
  hostChanged() {
    const host = !this.net || this.net.isHost;
    this.pauseEl.querySelector('.again').hidden = !host;
    this.results.querySelector('.again').hidden = !host;
  }
  netGo() {
    const bar = this.hud.querySelector('.netbar');
    bar.textContent = `🏁 ${t('netYours')}`; bar.className = 'netbar go'; bar.hidden = false;
    sfx.go();
    clearTimeout(this.netGoT);
    this.netGoT = setTimeout(() => { if (bar.classList.contains('go')) bar.hidden = true; }, 1400);
  }

  toast(text, ms = 1600, cls = '') {
    const el = this.hud.querySelector('.toast');
    el.textContent = text;
    el.className = 'toast ' + cls;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  // A message about something to press names its key, for whoever drives with keys and works the modes by hand
  // (S is the brake on a keyboard, and the help on the grid is long gone when the modes are enabled).
  withKey(text, key) { return this.onKeys && !aidsOf(this.race.rules).modes ? `${text} · ${key}` : text; }

  // ---- input -------------------------------------------------------------------------

  bindKeys() {
    addEventListener('keydown', (e) => {
      if (!this.race || e.target.tagName === 'INPUT' || this.blocked?.()) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;     // (the browser's own shortcuts)
      this.keys.add(e.code);
      if (DRIVE_KEYS.has(e.code)) this.usingKeys(true);
      if (e.repeat && !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) return;
      if (e.code === 'KeyP') this.togglePit();
      if (e.code === 'KeyR') this.resetCar();
      if (e.code === 'KeyC') this.camMode = (this.camMode + 1) % 3;
      if (e.code === 'KeyT') this.cycleTyre();
      if (e.code === 'Escape') this.pause(!this.paused);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      unlock();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' || this.paused) this.usingKeys(false); });
    addEventListener('pointermove', (e) => { if (this.onKeys && e.pointerType === 'mouse' && Math.hypot(e.movementX, e.movementY) > 6) this.usingKeys(false); });
    addEventListener('deviceorientation', (e) => {
      if (!this.useTilt) return;
      const landscape = (screen.orientation?.angle ?? window.orientation ?? 0) % 180 !== 0;
      const sign = (screen.orientation?.angle ?? window.orientation ?? 0) === 270 || window.orientation === -90 ? -1 : 1;
      this.tilt = landscape ? (e.beta || 0) * sign : (e.gamma || 0);
    });
  }

  async toggleTilt() {
    if (!this.useTilt && typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
      try { if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') return; } catch { return; }
    }
    this.useTilt = !this.useTilt;
    this.tilt = null;
    if (this.race) this.layoutControls();
  }

  input() {
    const k = this.keys, tc = this.touch;
    let steer = (k.has('ArrowRight') || k.has('KeyD') || tc.right ? 1 : 0) - (k.has('ArrowLeft') || k.has('KeyA') || tc.left ? 1 : 0);
    let thr = k.has('ArrowUp') || k.has('KeyW') || tc.gas ? 1 : 0;
    let brk = k.has('ArrowDown') || k.has('KeyS') || tc.brake ? 1 : 0;
    let boost = k.has('Space') || tc.boost, ot = k.has('ShiftLeft') || k.has('ShiftRight') || tc.ot, sm = k.has('KeyF') || !!tc.sm, modes = false;
    if (this.useTilt && this.tilt != null) steer = clamp(this.tilt / 22, -1, 1);
    // a gamepad, if there is one
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      if (Math.abs(p.axes[0]) > 0.12) steer = clamp(p.axes[0] * 1.2, -1, 1);
      thr = Math.max(thr, p.buttons[7]?.value || 0, p.buttons[0]?.pressed ? 1 : 0);
      brk = Math.max(brk, p.buttons[6]?.value || 0);
      boost = boost || !!p.buttons[2]?.pressed || !!p.buttons[5]?.pressed;
      ot = ot || !!p.buttons[1]?.pressed;
      sm = sm || !!p.buttons[3]?.pressed || !!p.buttons[4]?.pressed;
      break;
    }
    if (this.xrInput) { const x = this.xrInput(); if (x) ({ steer, thr, brk, boost, ot } = { steer: x.steer ?? steer, thr: Math.max(thr, x.thr || 0), brk: Math.max(brk, x.brk || 0), boost: boost || x.boost, ot: ot || x.ot }); modes = !!x; }   // (in the headset the wings work by themselves: no button to spare)
    return { steer, thr, brk, boost, ot, sm, modes };
  }

  togglePit() {
    if (!this.me || this.me.finished) return;
    this.me.pit.want = !this.me.pit.want;
    sfx.click();
    if (this.me.pit.want) this.toast(t('pitThisLap'), 1400);
  }
  cycleTyre() {
    const cs = tyresOf(this.race.rules), cur = this.me.tyre.next;
    this.me.tyre.next = cs[(cs.indexOf(cur) + 1) % cs.length];
    this.me.tyre.own = true;      // (the crew leaves a choice the driver made alone)
    sfx.click();
    this.toast(t('tyre_' + this.me.tyre.next), 900);
  }
  resetCar() { if (this.me && this.me.respawn <= 0 && !this.me.pit.state) { this.me.respawn = 0.5; this.me.ghost = 2.5; } }

  pause(on) {
    if (!this.race) return;
    if (this.race.phase === 'done' && on) return;
    this.paused = on && !this.net;
    this.pauseEl.hidden = !on;
    if (on) { this.paintSound(); this.keys.clear(); this.pauseEl.querySelector('.resume').focus({ preventScroll: true }); } else document.activeElement?.blur?.();
    this.pauseEl.querySelector('.again').hidden = !!this.net && !this.net.isHost;
  }

  // ---- every frame -------------------------------------------------------------------------

  // dt: the time to move the picture on by (the camera, the effects: never more than a tenth of a second);
  // real: the time that has really passed since the last frame, which the race is owed in full
  frame(dt, real = dt) {
    const race = this.race;
    if (!race) return;
    dt = Math.min(dt, 0.1);
    if (!this.paused) {
      const inp = this.input();
      this._inputs.clear();
      this._inputs.set(this.me.id, inp);
      const inputs = this._inputs;
      // The race keeps its own time (sim.js: ticksDue): as many ticks as the frame took, at any frame rate.
      // (should the ticks themselves ever be what is slow, the rest is let go: the race slows, it does not stall)
      // (friends' cars are carried on to each tick's moment from what the network last said: sim.js followRemote.
      // Each tick's moment is the last one's and a tick more, drawn gently towards the clock: a frame's own
      // moment wavers by a few ms, and a few ms is a third of a metre at racing speed.)
      const t0 = performance.now(), due = ticksDue(this.clock, real), end = t0 - this.clock.acc * 1000;
      for (let n = due; n > 0; n--) {
        const want = end - (n - 1) * DT * 1000, next = this.tickAt + DT * 1000;
        this.tickAt = this.tickAt && Math.abs(want - next) < 100 ? next + (want - next) * 0.05 : want;
        for (const car of race.cars) keepPose(car);
        for (const car of race.cars) if (!car.local) followRemote(race, car, this.tickAt);
        step(race, inputs, DT);
        for (const e of race.events) this.event(e);
        if (n > 1 && performance.now() - t0 > 40) { this.clock.acc = 0; break; }
      }
      if (this.net) this.keepTrack(t0);
      this.lastInput = inp;
    }
    // The picture: each of this screen's cars is drawn between its last two ticks, as far along as the time
    // that is owed says, so it moves evenly on a screen of any rate. (The truth is put back at the end.)
    const a = shownAt(this.clock);
    for (const car of race.cars) showPose(car, a);
    try { this.draw(dt); } finally { for (const car of race.cars) truePose(car); }
  }
  // where the player's car is drawn this frame (for a headset's camera, which is moved after the frame)
  shownPose() {
    const me = this.me, p = me.pose0, a = shownAt(this.clock);
    if (!p || a >= 1 || Math.hypot(me.x - p.x, me.y - p.y) > 6) return me;
    const o = this.poseOut || (this.poseOut = {});
    o.x = p.x + (me.x - p.x) * a; o.y = p.y + (me.y - p.y) * a; o.h = p.h + ((me.h || 0) - p.h) * a;
    o.yaw = p.yaw + Math.atan2(Math.sin(me.yaw - p.yaw), Math.cos(me.yaw - p.yaw)) * a;
    return o;
  }

  draw(dt) {
    const race = this.race;
    // (a friend's car in its pit stop: the stop's clock runs on between what the network says)
    if (!this.paused) for (const car of race.cars) if (!car.local && car.remote && car.pit.state) car.pit.t += dt;
    for (const car of race.cars) {
      const m = this.models.get(car.id);
      if (!m) continue;
      if (!car.local) attitude(race, car); // (a friend's car: its pitch and roll from the ground here)
      updateCar(m, car, dt);
      if (m.tyreC !== car.tyre.c) { m.tyreC = car.tyre.c; setTyreColor(m, COMPOUNDS[car.tyre.c]?.color || '#fff'); }
    }
    // the pit crews (after the cars: a car on the jacks is lifted, and its wheels come off)
    if (this.crew) this.crew.update(this.paused ? 0 : dt, this.models, this.world.air ? this.world.air.lamps : 0, (kind, car) => { if (car === this.me) (kind === 'gun' ? sfx.gun : kind === 'drop' ? sfx.drop : () => {})(); }, this.world.renderer.xr.isPresenting ? null : this.world.camera.position);
    this.world.focus = this.me;
    // (the dark under each car: all there is of a shadow when the sun casts none, a little of it when it does)
    shadowMat().opacity = this.world.sun.castShadow ? 0.6 : 0.9;
    for (const car of race.cars) { const m = this.models.get(car.id); if (m) m.shadow.visible = !car.air; }
    if (race.rules.weather === 'changing') { this.world.setAir(race.air); this.fx.mat.uniforms.light.value = this.world.air.light; }
    this.world.update(dt, race);
    this.updateCamera(dt);
    // the mirrors, from the driver's seat (not on the lowest quality, nor in a headset: it is the scene drawn once more)
    const mir = this.camMode === 2 && this.world.quality.shadows > 0 && !this.world.renderer.xr.isPresenting && !this.paused;
    this.mirrors.show(this.camMode === 2 && this.world.quality.shadows > 0);
    if (mir) {
      const hide = this._mirHide; hide.length = 0;
      const myModel = this.models.get(this.me.id);
      if (myModel) hide.push(myModel.group);
      if (this.lineMesh) hide.push(this.lineMesh);
      if (this.world.rainFx) hide.push(this.world.rainFx);
      if (this.world.snowFx) hide.push(this.world.snowFx);
      if (this.fx.points) hide.push(this.fx.points);
      if (this.world.layers.crowd) hide.push(this.world.layers.crowd);
      if (this.crew?.group) hide.push(this.crew.group);
      // (the cars as the mirrors see them: all of them but this one, whose mirrors they are)
      this.fleet.sync(null, myModel);
      this.mirrors.render(this.world.renderer, this.world.scene, this.me, hide);
    }
    // the cars where they are now, those in sight of the camera (a headset's sees all round: all of them)
    this.fleet.night = this.world.air ? this.world.air.lamps : 0;
    this.fleet.sync(this.world.renderer.xr.isPresenting ? null : this.world.camera);
    if (!this.paused) {
      this.emit(dt);
      this.fx.update(dt, this.world.camera, this.world.renderer.domElement.height);
      this.updateHud();
      this.updateLine();
      this.updateTower();
      this.updateSafetyCar(dt);
    }
    // sound
    const me = this.me;
    engineSound(me.rpm || 4500, me.thr || 0, (race.phase !== 'done' || !me.finished) && !this.paused, me.boosting);
    let near2 = 999 * 999, other = null;
    for (let i = 0; i < race.cars.length; i++) {
      const c = race.cars[i];
      if (c === me) continue;
      const dx = c.x - me.x, dy = c.y - me.y, d2 = dx * dx + dy * dy;
      if (d2 < near2) { near2 = d2; other = c; }
    }
    if (other) {
      const near = Math.sqrt(near2);
      // how fast the gap to it is closing, along the line between the two cars
      const invN = near > 1e-4 ? 1 / near : 1;
      const ux = (other.x - me.x) * invN, uy = (other.y - me.y) * invN;
      const closing = (Math.cos(me.yaw) * me.v - Math.cos(other.yaw) * other.v) * ux + (Math.sin(me.yaw) * me.v - Math.sin(other.yaw) * other.v) * uy;
      othersSound(this.paused ? 999 : near, other.rpm || 4500 + Math.abs(other.v) * 90, closing);
    } else othersSound(999, 4500);
    // tyres: sliding sideways, spinning under power, locked under the brakes
    const slide = me.air || me.pit.state || this.paused || Math.abs(me.v) + Math.abs(me.vl) < 6 ? 0 : Math.max((Math.abs(me.slipR) - 0.12) / 0.25, (Math.abs(me.slipF) - 0.16) / 0.3, me.wheelspin || 0, me.locked || 0);
    tyreSound(me.surface === 'road' || me.surface === 'kerb' ? slide : 0, Math.max(race.air.wet, race.air.snow) > 0.4);
    if (race.phase === 'done' && !this.finishedShown) { this.finishedShown = true; setTimeout(() => { if (this.race === race) this.showResults(); }, 1200); }
  }

  // smoke from locked or sliding tyres, dust off the grass, spray in the rain
  emit(dt) {
    const rain = this.race.air.wet > 0.35;
    const cam = this.world.camera.position;
    for (const c of this.race.cars) {
      const m = this.models.get(c.id);
      if (!m || !m.group.visible) continue;
      if ((c.x - cam.x) ** 2 + (c.y - cam.z) ** 2 > 170 * 170) continue;
      const v = Math.hypot(c.v, c.vl || 0);
      if (v < 4) continue;
      const off = c.surface === 'grass' || c.surface === 'sand';
      // (tyres smoke when they slide: sideways past their grip, spinning under power, locked under the brakes)
      const slide = Math.abs(c.vl || 0) > 1.5 + v * 0.13 || c.spin > 0 || (c.wheelspin || 0) > 0.35 || (c.locked || 0) > 0.35;
      // and leave rubber on the road: the rear tyres when they slide or spin, the fronts when they slide or lock
      {
        const P = PEAK_SLIP, side = Math.abs(c.vl || 0) > 1.5 + v * 0.13 ? 0.5 : 0, lock = ((c.locked || 0) - 0.25) / 0.5, wet = rain ? 0.45 : 1;
        const rear = off || c.air ? 0 : clamp(Math.max((Math.abs(c.slipR || 0) - P) / (P * 1.2), ((c.wheelspin || 0) - 0.25) / 0.5, lock, side, c.spin > 0 ? 0.8 : 0), 0, 1) * 0.62 * wet;
        const front = off || c.air ? 0 : clamp(Math.max((Math.abs(c.slipF || 0) - P) / (P * 1.2), lock, c.spin > 0 ? 0.8 : 0), 0, 1) * 0.55 * wet;
        if (rear > 0.02 || front > 0.02 || c.skidding) {
          c.skidding = rear > 0.02 || front > 0.02;
          m.group.updateMatrixWorld(true);
          const up = SK_UP.setFromMatrixColumn(m.body.matrixWorld, 1), sd = SK_SIDE.setFromMatrixColumn(m.body.matrixWorld, 2);
          const keys = c._skidKeys || (c._skidKeys = [c.id + ':0', c.id + ':1', c.id + ':2', c.id + ':3']);
          for (let k = 0; k < m.wheels.length; k++) {
            const w = m.wheels[k];
            const p = w.pivot.getWorldPosition(SK_P).addScaledVector(up, -WHEEL_R + 0.035);
            this.skid.mark(keys[k], p.x, p.y, p.z, sd.x, sd.z, w.front ? 0.15 : 0.2, w.front ? front : rear);
          }
        }
      }
      const kind = off ? 'dust' : slide ? 'smoke' : rain && v > 14 ? 'spray' : null;
      if (!kind) continue;
      const plume = kind === 'spray' && this.world.quality.ultra ? this.race.air.wet * Math.min(1, v / 65) : 0;
      c.fxAcc = (c.fxAcc || 0) + dt * (kind === 'spray' ? 55 + 65*plume : kind === 'dust' ? 10 : 34) * Math.min(1, v / 30);
      const fx = Math.cos(c.yaw), fy = Math.sin(c.yaw), nx = -fy, ny = fx;
      while (c.fxAcc >= 1) {
        c.fxAcc--;
        const side = Math.random() < 0.5 ? -1 : 1;
        const px = c.x - fx * 1.8 + nx * side * 0.78, py = c.y - fy * 1.8 + ny * side * 0.78;
        if (kind === 'dust') this.fx.spawn(px, c.h + 0.2, py, -fx * v * 0.1 + (Math.random() - 0.5) * 1.5, 0.4 + Math.random() * 0.6, -fy * v * 0.1 + (Math.random() - 0.5) * 1.5, 0.7, 1.8, 1.0, c.surface === 'sand' ? '#b9a479' : '#7d7357', 0.16);
        else if (kind === 'smoke') this.fx.spawn(px, c.h + 0.3, py, -fx * v * 0.08 + (Math.random() - 0.5), 0.4 + Math.random() * 0.5, -fy * v * 0.08 + (Math.random() - 0.5), 0.9, 3.4, 1.7, '#dcdcdc', 0.42);
        else if (plume) {
          const lift = Math.random(), spread = side * (.6 + 2.4*plume) * Math.random();
          const trail = v * (.36 + .28*lift);
          this.fx.spawn(px - fx*.45, c.h+.16, py - fy*.45, fx*trail+nx*spread,
            .55+lift*plume*2.5, fy*trail+ny*spread, .55+lift, 2.2+4.5*plume,
            .42+.63*plume, '#dce6ed', .12+.17*plume);
        }
        else this.fx.spawn(c.x - fx * 2.6 + (Math.random() - 0.5) * 1.2, c.h + 0.5, c.y - fy * 2.6 + (Math.random() - 0.5) * 1.2, fx * v * 0.55, 0.5, fy * v * 0.55, 1.5, 4.5, 0.75, '#e8edf3', 0.22);
      }
    }
  }

  event(e) {
    const mine = e.car === this.me.id;
    switch (e.type) {
      case 'light': this.setLights(e.n); sfx.light(); break;
      case 'go': this.setLights(0); sfx.go(); this.toast(t('go'), 900, 'go'); setTimeout(() => { this.hud.querySelector('.lights').hidden = true; }, 900); setTimeout(() => { this.keysHelp.hidden = true; }, 3500); break;
      case 'splash': if (mine) { sfx.splash(); this.toast(t('splash') + ' 💦', 1200); } break;
      case 'bonk': case 'bump': {
        if (mine || e.other === this.me.id) {
          sfx.bump(e.power);
          if (!this.reduceMotion && e.power > 7 && Number.isFinite(e.x) && Number.isFinite(e.y)) {
            const dx = e.x - this.me.x, dz = e.y - this.me.y;
            const scale = Math.min(.16, (e.power - 7) * .005) / Math.max(.8, Math.hypot(dx, dz));
            this.kick = { x: dx * scale, z: dz * scale, t: 0 };
          }
        }
        // a hard hit: sparks, and bits of bodywork
        const car = this.race.cars.find((c) => c.id === e.car);
        if (car && e.power > 9 && Number.isFinite(e.x)) {
          const n = Math.min(26, Math.round(e.power * .7)), r = () => Math.random() - .5;
          const vx = Math.cos(car.yaw) * car.v - Math.sin(car.yaw) * car.vl;
          const vy = Math.sin(car.yaw) * car.v + Math.cos(car.yaw) * car.vl;
          for (let k = 0; k < n; k++) {
            const bit = k % 4 === 0;
            const color = bit ? (car.color || '#222') : k % 2 ? '#ffd23f' : '#ff8a2a';
            this.fx.spawn(e.x + r(), car.h + .35 + Math.random() * .3, e.y + r(),
              vx * .5 + r() * 14, 1.5 + Math.random() * 2.5, vy * .5 + r() * 14,
              bit ? .35 : .16, bit ? 0 : -.1, bit ? .75 : .38, color, bit ? .95 : 1, 9.81);
          }
        }
        break;
      }
      case 'pitIn': if (mine) { this.toast(t('boxBox'), 1400); } break;
      // the pit wall: why to come in (with full or high help the car comes in by itself)
      case 'crew': if (mine && e.why) { sfx.ready(); this.toast(t('crew_' + e.why), 2600, 'crew'); } break;
      case 'fuelOut': if (mine) this.toast(t('fuelOut'), 2600, 'crew'); break;
      case 'weather': if (e.kind !== e.was) this.toast(WX_ICON[e.kind] + ' ' + t('wx_' + e.kind), 2400); break;
      // (race control, after the first lap: Overtake mode, and S mode with it)
      case 'otEnabled':
        sfx.ready(); this.toast(this.race.rules.overtake === 'drs' ? t('drsEnabled') : this.withKey(t('otEnabled'), 'Shift'), 2200, 'ot');
        if (activeAero(this.race.rules)) { clearTimeout(this.smTimer); this.smTimer = setTimeout(() => { if (this.race && this.race.otOn) { sfx.ready(); this.toast(this.withKey(t('smEnabled'), 'F'), 2200, 'sm'); } }, 2300); }
        break;
      case 'otReady': if (mine) { sfx.ready(); this.toast(this.withKey(t('overtakeReady'), 'Shift'), 1400, 'ot'); } break;
      case 'drs': if (mine) { sfx.ready(); this.toast(t('drsOpen'), 1200, 'drs'); } break;
      case 'lap':
        if (mine) {
          sfx.lap();
          const left = this.race.rules.laps - e.lap;
          if (left === 1) this.toast(t('finalLap'), 1800, 'final');
          else if (e.time && e.time === this.me.best && e.lap > 1) this.toast(t('bestLap') + ' ' + fmt(e.time), 1600);
        }
        break;
      case 'finish': if (mine) { sfx.cheer(); if (e.place === 1) sfx.win(); this.toast(t('finished') + ' 🏁', 2500, 'final'); if (this.race.rules.pitRequired && this.me.pit.stops === 0) setTimeout(() => this.toast(t('noPitPenalty'), 2500), 2600); } break;
      case 'flag': if (mine && e.flag) this.flag(e.flag); break;
      default:
    }
    if (this.net && this.net.event) this.net.event(e);
  }

  flag(f) {
    const el = this.hud.querySelector('.flag-banner');
    const txt = { yellow: t('flag_yellow'), blue: t('flag_blue'), chequered: t('flag_chequered'), wrong: t('wrongWay') }[f];
    if (!txt) return;
    el.className = 'flag-banner ' + f;
    el.textContent = txt;
    el.hidden = false;
    clearTimeout(this.flagTimer);
    this.flagTimer = setTimeout(() => { el.hidden = true; }, f === 'chequered' ? 6000 : 2500);
  }

  // ---- the timing tower, as on a race broadcast --------------------------------------------------
  // Gaps in seconds: the leader's time is stamped at points round the lap, and
  // a car's gap is how long ago the leader passed where it is now. Every screen
  // works it out from the cars' progress, so friends in a room see it too.
  towerReset() {
    this.tw = { seg: 4, stamps: [], next: 0, places: new Map(), flash: new Map(), fastest: 0, rows: new Map(), lastLap: '', lastMode: '', lastH: -1 };
    const box = this.ui.twRows;
    box.innerHTML = '';
    for (const c of this.race.cars) {
      const el = document.createElement('div');
      el.className = 'tw-row' + (c === this.me ? ' me' : '');
      el.style.setProperty('--tc', c.color);
      el.innerHTML = `<b class="tw-p"></b><i class="tw-bar"></i><span class="tw-name">${code(c.name)}</span><span class="tw-tyre"></span><span class="tw-gap"></span>`;
      box.appendChild(el);
      this.tw.rows.set(c.id, { el, p: el.querySelector('.tw-p'), ty: el.querySelector('.tw-tyre'), gap: el.querySelector('.tw-gap'), comp: '', y: -1, h: -1, txt: '' });
    }
    this.hud.querySelector('.tower').onclick = (e) => {
      // the header switches between the gap to the leader and to the car ahead; the rows, all cars or a few
      if (e.target.closest('.tw-head')) this.towerInterval = !this.towerInterval;
      else this.towerFull = !this.towerFull;
      this.tw.next = 0;
    };
  }

  gapOf(c, leader) {
    const T = this.race.T, tw = this.tw;
    if (c === leader) return 0;
    if (c.finished && leader.finished) return c.finishT - leader.finishT;
    const behind = leader.prog - c.prog;
    if (behind >= T.length) return { laps: Math.floor(behind / T.length) };
    // (between two stamps, in proportion)
    const f = Math.max(0, c.prog) / tw.seg, k = Math.floor(f);
    const a = tw.stamps[k], b = tw.stamps[k + 1] ?? this.race.t;
    return a != null ? Math.max(0, this.race.t - (a + (b - a) * (f - k))) : behind / Math.max(10, Math.abs(c.v));
  }

  updateTower() {
    const race = this.race, tw = this.tw;
    if (!tw) return;
    // Fast O(C) leader & fastest-lap check on every frame (no array allocation / sort!)
    const cars = race.cars;
    let leader = cars[0] || null, fl = null;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.place === 1) leader = c;
      if (c.best && (!fl || c.best < fl.best)) fl = c;
    }
    // the leader's stamps, as it goes past each point
    if (race.phase === 'race' && leader) for (let k = Math.floor(Math.max(0, leader.prog) / tw.seg); tw.stamps.length <= k;) tw.stamps.push(race.t);
    // the fastest lap: a purple banner when it falls
    if (fl && fl.best !== tw.fastest) {
      if (tw.fastest || cars.length > 1) this.banner(`⏱ ${t('fastestLap')} · ${esc(fl.name)} ${fmt(fl.best)}`);
      tw.fastest = fl.best; tw.flId = fl.id;
    }
    // (four times a second, as a broadcast's tower ticks)
    if (race.t < tw.next) return;
    tw.next = race.t + 0.25;
    const list = standings(race);
    leader = list[0];
    const lapTxt = `${t('tw_lap')} ${Math.min(race.rules.laps, (leader?.lap || 0) + 1)}/${race.rules.laps}`;
    if (lapTxt !== tw.lastLap) { tw.lastLap = lapTxt; this.ui.twLap.textContent = lapTxt; }
    const modeTxt = this.towerInterval ? t('tw_int') : t('tw_gap');
    if (modeTxt !== tw.lastMode) { tw.lastMode = modeTxt; this.ui.twMode.textContent = modeTxt; }
    // a phone shows the leader and the cars round the player, unless tapped open
    const vh = innerHeight;
    const compact = !this.towerFull && vh < 620 && list.length > 5;
    const mi = list.indexOf(this.me);
    const shown = compact ? list.filter((c, i) => i === 0 || Math.abs(i - mi) <= 1 || (mi <= 1 && i <= 3)) : list;
    const rowH = compact || vh < 620 ? 20 : 24;
    let prevGap = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i], row = tw.rows.get(c.id);
      if (!row) continue;
      const el = row.el;
      const gap = this.gapOf(c, leader);
      // places won and lost flash for a few seconds
      const was = tw.places.get(c.id);
      if (was && was !== c.place && race.phase === 'race') tw.flash.set(c.id, { up: c.place < was, until: race.t + 3 });
      tw.places.set(c.id, c.place);
      const f = tw.flash.get(c.id), live = f && f.until > race.t;
      el.classList.toggle('up', !!(live && f.up));
      el.classList.toggle('down', !!(live && !f.up));
      el.classList.toggle('fl', c.id === tw.flId);
      el.classList.toggle('pit', !!c.pit?.state);
      el.classList.toggle('bot', !!c.bot);       // (a friend's car the computer drives while they are away)
      const k = compact ? shown.indexOf(c) : i;
      el.hidden = k < 0;
      const y = Math.max(0, k) * rowH;
      if (y !== row.y) { row.y = y; el.style.transform = `translateY(${y}px)`; }
      if (rowH !== row.h) { row.h = rowH; el.style.height = `${rowH}px`; }
      if (row.place !== c.place) { row.place = c.place; row.p.textContent = c.place; }
      const comp = COMPOUNDS[c.tyre?.c] ? c.tyre.c : 'medium';
      if (row.comp !== comp) {
        row.comp = comp;
        row.ty.style.setProperty('--c', COMPOUNDS[comp].color);
        row.ty.textContent = [...t('tyre_' + comp)][0];
      }
      let txt;
      if (c.finished) txt = '🏁';
      else if (c.pit?.state) txt = t('tw_pit');
      else if (i === 0) txt = t('tw_leader');
      else if (gap.laps) txt = t('tw_lapped', { n: gap.laps });
      else txt = '+' + (this.towerInterval && typeof prevGap === 'number' ? Math.max(0, gap - prevGap) : gap).toFixed(gap < 60 ? 3 : 1);
      if (c.finished && i > 0 && typeof gap === 'number') txt = '+' + gap.toFixed(3);
      if (txt !== row.txt) { row.txt = txt; row.gap.textContent = txt; }
      prevGap = gap;
    }
    const totH = shown.length * rowH;
    if (totH !== tw.lastH) { tw.lastH = totH; this.ui.twRows.style.height = `${totH}px`; }
  }

  // the safety car on the road, and what the race director says
  updateSafetyCar(dt) {
    const race = this.race, sc = race.sc, T = race.T, car = this.scCar;
    if (sc.state !== this.scWas) {
      const say = { vsc: ['🟨 ' + t('vsc_banner'), 'yellow'], sc: ['🚨 ' + t('sc_banner'), 'yellow'], in: ['🚨 ' + t('scIn'), 'yellow'], '': ['🟩 ' + t('greenFlag'), 'green'] }[sc.state];
      if (say && (sc.state || this.scWas)) { this.banner(say[0], say[1], sc.state === 'sc' || sc.state === 'vsc' ? 5000 : 3500); sfx.click?.(); }
      this.hud.querySelector('.tw-head').classList.toggle('sc', !!sc.state);
      this.scWas = sc.state;
    }
    const on = sc.state === 'sc' || sc.state === 'in';
    car.group.visible = on;
    if (!on) return;
    // (drawn between its last two ticks, as the cars are, where this screen moves it)
    const f = scSample(race, race.host && !this.paused ? (1 - shownAt(this.clock)) * DT * (sc.v || 0) : 0);
    // coming in: it moves over to the pit side before the pit entry
    let lat = 0;
    if (sc.state === 'in') {
      const i = Math.floor(f) % T.n, d = ahead(T, i, pitRange(T).entry);
      if (d < 90) lat = T.pit.side * (T.width / 2) * (1 - d / 90) * 1.2;
    }
    const q = pointAt(T, f, lat);
    const i = Math.floor(f) % T.n;
    car.group.position.set(q.x, q.h + bankLift(T, i, lat) + 0.12, q.y);
    // heading, then the hill's pitch and the banking's roll under it
    car.group.rotation.order = 'YZX';
    car.group.rotation.y = -Math.atan2(q.ty, q.tx);
    const ahead2 = pointAt(T, f + 2, lat), back2 = pointAt(T, f - 2 + T.n, lat);
    car.group.rotation.z = Math.atan2(ahead2.h - back2.h, Math.hypot(ahead2.x - back2.x, ahead2.y - back2.y) || 1);
    car.group.rotation.x = Math.atan2(bankLift(T, i, lat - 1) - bankLift(T, i, lat + 1), 2);
    car.update(dt, sc.v);
  }

  banner(html, kind = '', ms = 3500) {
    const b = this.hud.querySelector('.fl-banner');
    b.className = 'fl-banner ' + kind;
    b.innerHTML = html; b.hidden = false;
    b.classList.remove('in'); void b.offsetWidth; b.classList.add('in');
    clearTimeout(this.bannerT);
    this.bannerT = setTimeout(() => { b.hidden = true; }, ms);
  }

  updateHud() {
    const race = this.race, me = this.me, ui = this.ui, S = this._hudState;
    const n = race.cars.length;
    if (S.place !== me.place) { S.place = me.place; ui.posN.textContent = String(me.place); }
    if (S.tot !== n) { S.tot = n; ui.posTot.textContent = `/${n}`; }
    const lapNow = clamp(me.lap + 1, 1, race.rules.laps);
    if (S.lap !== lapNow || S.laps !== race.rules.laps) { S.lap = lapNow; S.laps = race.rules.laps; ui.lapc.textContent = t('lap', { n: lapNow, total: race.rules.laps }); }
    const spd = Math.round(Math.sqrt(me.v * me.v + (me.vl || 0) * (me.vl || 0)) * 3.6);
    if (S.spd !== spd) { S.spd = spd; ui.spd.textContent = String(spd); }
    // the gear, and the shift lights: they fill as the engine nears its change-up point
    const gear = me.gear === -1 ? 'R' : race.phase !== 'race' && !me.finished && Math.abs(me.v) < 0.5 ? 'N' : String(me.gear || 1);
    if (gear !== this.gearShown) { this.gearShown = gear; ui.gear.textContent = gear; }
    const lit = Math.round(clamp(((me.rpm || 0) - 6500) / (CAR.shiftUp - 6500), 0, 1) * 10);
    if (lit !== this.revsShown) { this.revsShown = lit; for (let k = 0; k < ui.revs.length; k++) ui.revs[k].classList.toggle('on', k < lit); }
    const cur = race.raceT0 && race.phase === 'race' ? race.t - me.lapStart : 0;
    const curStr = fmt(cur);
    if (S.curStr !== curStr) { S.curStr = curStr; ui.timeCur.textContent = curStr; }
    if (S.best !== me.best) { S.best = me.best; ui.timeBest.textContent = `⭐ ${fmt(me.best || null)}`; }
    // the three sectors of this lap (only recompute when checkpoints/events change!)
    const st = this.stats;
    if (st && race.raceT0) {
      const cars = race.cars;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (!c.finished || st.cars.get(c.id).t.length <= st.laps * st.N) st.sample(c.id, race.t - race.raceT0, c.prog, Math.abs(c.v));
      }
      const meSt = st.cars.get(me.id);
      const secKey = `${meSt.t.length}|${st.events.length}|${me.finished ? 1 : 0}`;
      if (secKey !== this._secKey) {
        this._secKey = secKey;
        const ln = st.lapNow(me.id), now = [0, 1, 2].map((s) => [st.sector(me.id, ln, s), st.colour(me.id, ln, s)]), k = now.findIndex((x) => !x[0]), d = me.finished ? null : st.delta(me.id);
        const html = now.map(([v, c], s) => `<i class="${c || (s === k ? 'now' : '')}">${v ? v.toFixed(1) : 'S' + (s + 1)}</i>`).join('') + (d !== null ? `<b class="${d < 0 ? 'up' : 'down'}">${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}</b>` : '');
        if (html !== this.secShown) { this.secShown = html; ui.secs.innerHTML = html; }
      }
    }
    const comp = COMPOUNDS[me.tyre.c];
    if (S.tyreC !== comp.color) { S.tyreC = comp.color; ui.tdot.style.background = comp.color; }
    const wearPct = Math.round((1 - me.tyre.wear) * 100);
    if (S.wearPct !== wearPct) { S.wearPct = wearPct; ui.twear.style.transform = `scaleX(${wearPct / 100})`; }
    const wearCol = me.tyre.wear > 0.7 ? '#ff3b3b' : '#22c55e';
    if (S.wearCol !== wearCol) { S.wearCol = wearCol; ui.twear.style.background = wearCol; }
    const energyPct = Math.round(me.energy * 100);
    if (S.energyPct !== energyPct) { S.energyPct = energyPct; ui.energy.style.transform = `scaleX(${energyPct / 100})`; }
    // Overtake & S mode
    const drs = race.rules.overtake === 'drs';
    if (race.rules.overtake !== 'none') {
      const otReady = !drs && me.ot.ready, otOff = !race.otOn, otOn = drs ? !!me.drs : me.ot.active;
      const otBits = (otReady ? 1 : 0) | (otOff ? 2 : 0) | (otOn ? 4 : 0);
      if (S.otBits !== otBits) {
        S.otBits = otBits;
        for (let i = 0; i < ui.otEls.length; i++) {
          const cl = ui.otEls[i].classList;
          cl.toggle('ready', otReady); cl.toggle('off', otOff); cl.toggle('on', otOn);
        }
      }
    }
    if (activeAero(race.rules)) {
      const flat = (me.aero || 0) > 0.5, smReady = !flat && !!me.smReady, smOff = !race.otOn;
      const smBits = (flat ? 1 : 0) | (smReady ? 2 : 0) | (smOff ? 4 : 0);
      if (S.smBits !== smBits) {
        S.smBits = smBits;
        for (let i = 0; i < ui.smEls.length; i++) {
          const cl = ui.smEls[i].classList;
          cl.toggle('on', flat); cl.toggle('ready', smReady); cl.toggle('off', smOff);
        }
      }
    }
    const empty = me.energy < 0.05;
    if (S.empty !== empty) { S.empty = empty; ui.boost.classList.toggle('empty', empty); }
    const pitOn = !!me.pit.want, pitCall = !!me.crew && !me.pit.want && !me.pit.state;
    if (S.pitOn !== pitOn) { S.pitOn = pitOn; ui.pitb.classList.toggle('on', pitOn); }
    if (S.pitCall !== pitCall) { S.pitCall = pitCall; ui.pitb.classList.toggle('call', pitCall); }
    if (race.rules.fuel) {
      const fuelPct = Math.round(Math.min(1, me.fuel) * 100);
      if (S.fuelPct !== fuelPct) { S.fuelPct = fuelPct; ui.fbar.style.transform = `scaleX(${fuelPct / 100})`; }
      const fuelCol = me.fuel < 0.12 ? '#ff3b3b' : me.fuel < 0.25 ? '#ffb020' : '#22c55e';
      if (S.fuelCol !== fuelCol) { S.fuelCol = fuelCol; ui.fbar.style.background = fuelCol; }
    }
    const nextCol = COMPOUNDS[me.tyre.next]?.color || '';
    if (S.nextCol !== nextCol) { S.nextCol = nextCol; ui.nextDot.style.background = nextCol; }
    if (!this.tyreWarned && race.rules.tyreWear && me.tyre.wear > 0.72 && !me.crew) { this.tyreWarned = true; this.toast(t('tyresWorn'), 2000); }
    if (me.tyre.wear < 0.2) this.tyreWarned = false;
    const nowMs = performance.now();
    if (nowMs - this._lastMM >= 50) { this._lastMM = nowMs; this.drawMinimap(); }
  }

  drawMinimapBase() {
    const T = this.race.T, S = 170, pad = 12;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < T.n; i++) { minX = Math.min(minX, T.x[i]); maxX = Math.max(maxX, T.x[i]); minY = Math.min(minY, T.y[i]); maxY = Math.max(maxY, T.y[i]); }
    const k = (S - pad * 2) / Math.max(maxX - minX, maxY - minY);
    const ox = pad + ((S - pad * 2) - (maxX - minX) * k) / 2 - minX * k, oy = pad + ((S - pad * 2) - (maxY - minY) * k) / 2 - minY * k;
    this.mm = { k, ox, oy };
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.lineJoin = 'round';
    for (const [w, col] of [[9, '#1b1b2f'], [5, '#ffffff']]) {
      g.beginPath();
      for (let i = 0; i <= T.n; i++) { const j = i % T.n; const x = T.x[j] * k + ox, y = T.y[j] * k + oy; i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.strokeStyle = col; g.lineWidth = w; g.stroke();
    }
    const s = T.start;
    g.fillStyle = '#ff3b3b'; g.fillRect(T.x[s] * k + ox - 3, T.y[s] * k + oy - 3, 6, 6);
    this.mmBase = c;
  }
  drawMinimap() {
    const g = this.miniCtx, { k, ox, oy } = this.mm;
    g.clearRect(0, 0, 170, 170);
    g.drawImage(this.mmBase, 0, 0);
    const cars = this.race.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i], big = c === this.me;
      g.beginPath(); g.arc(c.x * k + ox, c.y * k + oy, big ? 6 : 4, 0, 7);
      g.fillStyle = c.color; g.fill();
      g.lineWidth = big ? 2.5 : 1.2; g.strokeStyle = big ? '#000' : '#1b1b2f'; g.stroke();
    }
  }

  // ---- the camera -----------------------------------------------------------------------------

  camTarget() {
    const c = this.me, fx = Math.cos(c.yaw), fy = Math.sin(c.yaw);
    // chase, high chase, onboard (the driver's eyes, the halo in view)
    const m = CAM_MODES[this.camMode];
    let back = m[0], up = m[1], lookAhead = m[2], lookUp = m[3], across = 0;
    // (at its pit stop the camera comes round and up over the fast lane, to watch the crew at work)
    const p = this.camMode === 2 ? 0 : this.pitView || 0;
    if (p > 0) {
      const e = p * p * (3 - 2 * p);
      back += (-6.2 - back) * e; up += (4.3 - up) * e; lookAhead += (0.4 - lookAhead) * e; lookUp += (0.5 - lookUp) * e; across = -this.race.T.pit.side * 5.2 * e;
    }
    this._camTarget.pos.set(c.x + fx * back - fy * across, c.h + up, c.y + fy * back + fx * across);
    this._camTarget.look.set(c.x + fx * lookAhead, c.h + lookUp, c.y + fy * lookAhead);
    return this._camTarget;
  }
  snapCamera() { const { pos, look } = this.camTarget(); this.camPos.copy(pos); this.camLook.copy(look); }
  updateCamera(dt) {
    const st = this.me.pit, watch = st.state === 'stop' || (st.state === 'in' && this.me.v < 14) || (st.state === 'out' && st.t < 0.35);
    this.pitView = clamp((this.pitView || 0) + (watch ? dt / 0.9 : -dt / 1.2), 0, 1);
    const { pos, look } = this.camTarget();
    const k = this.camMode === 2 ? 1 : Math.min(1, dt * 6);
    this.camPos.lerp(pos, k);
    this.camLook.lerp(look, Math.min(1, dt * 10));
    const cam = this.world.camera;
    // Keep the normal chase path running underneath a glance. Orbit
    // around the driver in chase, turn in place in the cockpit.
    const side = this.paused || this.world.renderer.xr.isPresenting ? 0
      : Number(this.keys.has('KeyE')) - Number(this.keys.has('KeyQ'));
    const step = this.reduceMotion ? 2 : dt * 7;
    this.glance += clamp(side - this.glance, -step, step);
    const near = this.camMode === 2 ? 0.08 : 0.3;
    if (cam.near !== near || cam.far !== 5000) { cam.near = near; cam.far = 5000; cam.updateProjectionMatrix(); }
    cam.position.copy(this.camPos);
    const angle = this.glance * (this.camMode === 2 ? 1.48 : 1.31);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    if (this.camMode !== 2) {
      const x = this.camPos.x - this.me.x, z = this.camPos.z - this.me.y;
      // At speed the chase spring trails by several more metres.
      // Keep that extra distance from swinging out into the stands.
      const scale = 1 - Math.abs(this.glance) * (1 - Math.min(1, 7 / Math.max(1, Math.hypot(x, z))));
      cam.position.x = this.me.x + (cos * x - sin * z) * scale;
      cam.position.z = this.me.y + (sin * x + cos * z) * scale;
      // never inside the ground: above the car, and above the bank or hill behind it
      const g = groundUnder(this.race, cam.position.x, cam.position.z, this.me.i, cam.position.y);
      cam.position.y = Math.max(cam.position.y, this.me.h + 0.8, g + 0.9);
    }
    const dx = this.camLook.x - this.camPos.x, dz = this.camLook.z - this.camPos.z;
    cam.lookAt(cam.position.x + cos * dx - sin * dz, this.camLook.y, cam.position.z + sin * dx + cos * dz);
    const fov = (this.camMode === 2 ? 66 : 60) + clamp((Math.abs(this.me.v) - 40) * 0.2, 0, 10) + (this.me.boosting ? 4 : 0);
    if (Math.abs(cam.fov - fov) > 0.2) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix(); }
    const shake = this.me.surface === 'grass' || this.me.surface === 'sand' || this.me.surface === 'kerb' ? Math.min(0.15, Math.abs(this.me.v) / 300) : 0;
    if (shake && !this.reduceMotion) cam.position.y += (Math.random() - 0.5) * shake;
    if (this.kick && !this.paused) {
      const k = this.kick;
      k.t += dt;
      if (k.t >= .32) this.kick = null;
      else if (this.camMode !== 2 && !this.world.renderer.xr.isPresenting) {
        // Short, damped displacement toward the contact. Never rotate the horizon.
        const pulse = Math.cos(32 * k.t) * Math.exp(-10 * k.t);
        cam.position.x += k.x * pulse;
        cam.position.z += k.z * pulse;
      }
    }
  }

  // ---- timing: every car's best sectors and top speed, and how the gaps went ---------------------
  timingHtml(list, me) {
    const st = this.stats;
    if (!st) return '';
    const s1 = (v) => (v ? v.toFixed(2) : '–');
    const bs = [0, 1, 2].map((s) => Math.min(...list.map((c) => st.bestSector(c.id, s) || Infinity)));
    const top = Math.max(...list.map((c) => st.cars.get(c.id).top));
    const rows = list.map((c) => {
      const q = st.cars.get(c.id);
      return `<tr class="${c === me ? 'me' : ''}"><td><span class="dot" style="background:${c.color}"></span>${code(c.name)}</td>${[0, 1, 2].map((s) => { const v = st.bestSector(c.id, s); return `<td class="${v && v <= bs[s] + 1e-9 ? 'pur' : ''}">${s1(v)}</td>`; }).join('')}<td class="${q.top >= top - 1e-9 ? 'pur' : ''}">${Math.round(q.top * 3.6)}</td></tr>`;
    }).join('');
    // the gaps to whoever led, checkpoint by checkpoint
    const g = st.gaps();
    let chart = '';
    if (g.length > 2) {
      const W = 520, H = 190, L = 34, R = 40, T = 12, B = 22;
      let max = 1;
      for (const r of g) for (const c of list) if (r[c.id] !== undefined) max = Math.max(max, r[c.id]);
      max = Math.min(max, 60);
      const step = [0.5, 1, 2, 5, 10, 20].find((s) => max / s <= 4) || 20, hi = Math.ceil(max / step) * step;
      const X = (lap) => L + (lap / st.laps) * (W - L - R), Y = (v) => T + (Math.min(v, hi) / hi) * (H - T - B);
      let grid = '';
      for (let v = 0; v <= hi + 1e-9; v += step) grid += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="gr"/><text x="${L - 5}" y="${Y(v) + 4}" class="ax" text-anchor="end">${v ? '+' + +v.toFixed(1) : '0'}</text>`;
      for (let n = 0; n < st.laps; n++) grid += `<line x1="${X(n)}" x2="${X(n)}" y1="${T}" y2="${H - B}" class="gr"/><text x="${(X(n) + X(n + 1)) / 2}" y="${H - 6}" class="ax" text-anchor="middle">${n + 1}</text>`;
      const lines = [...list].sort((a, b) => (a === me) - (b === me)).map((c) => {
        let d = '', pen = false, end = null;
        for (const r of g) { const v = r[c.id]; if (v === undefined) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${X(r.lap).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true; end = [X(r.lap), Y(v)]; }
        return `<path d="${d}" fill="none" stroke="${c.color}" stroke-width="${c === me ? 4 : 2.2}" stroke-linejoin="round" stroke-linecap="round"/>` + (end ? `<text x="${end[0] + 4}" y="${end[1] + 4}" class="ax nm${c === me ? ' me' : ''}">${code(c.name)}</text>` : '');
      }).join('');
      chart = `<svg class="gapchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('gapChart'))}">${grid}${lines}</svg><small>${esc(t('gapChart'))}</small>`;
    }
    return `<summary>⏱ ${esc(t('timing'))}</summary><table class="standings sect"><tr><th></th><th>S1</th><th>S2</th><th>S3</th><th>${esc(t('topSpeed'))}</th></tr>${rows}</table>${chart}`;
  }

  // ---- results -----------------------------------------------------------------------------------

  showResults() {
    const list = standings(this.race);
    const me = this.me;
    this.results.querySelector('.res-title').textContent = me.place === 1 ? t('youWon') + ' 🏆' : t('wellDone') + ' 🏁';
    const pod = this.results.querySelector('.podium');
    const top = [list[1], list[0], list[2]].filter(Boolean);
    pod.innerHTML = top.map((c) => `<div class="step p${c.place}"><div class="car-dot" style="background:${c.color}">${c.number}</div><div class="nm">${esc(c.name)}${c === me ? ' ⭐' : ''}</div><div class="blk">${c.place}</div></div>`).join('');
    const leader = list[0];
    this.results.querySelector('.standings').innerHTML = `<tr><th>#</th><th></th><th data-t="time">${t('time')}</th><th>${t('best')}</th></tr>` + list.map((c) => {
      const gap = c.finished ? (c === leader ? fmt(c.finishT) : '+' + (c.finishT - leader.finishT).toFixed(2)) : (c.lap < leader.lap ? `+${leader.lap - c.lap} 🔁` : '…');
      return `<tr class="${c === me ? 'me' : ''}"><td>${c.place}</td><td><span class="dot" style="background:${c.color}"></span>${esc(c.name)}${c.team ? ` <small class="team">${esc(c.team)}</small>` : ''}</td><td>${gap}</td><td>${fmt(c.best || null)}</td></tr>`;
    }).join('');
    this.results.querySelector('.timing').innerHTML = this.timingHtml(list, me);
    this.results.querySelector('.again').hidden = !!this.net && !this.net.isHost;
    this.results.hidden = false;
    this.results.scrollTop = 0;
    { const b = [...this.results.querySelectorAll('.actions .big')].find((x) => !x.hidden); if (b) b.focus({ preventScroll: true }); }
    confetti(this.root);
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function confetti(root) {
  const box = document.createElement('div');
  box.className = 'confetti';
  for (let i = 0; i < 80; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + '%';
    p.style.background = ['#ff3b3b', '#ffd23b', '#2f7bff', '#22c55e', '#ff5fb7'][i % 5];
    p.style.animationDelay = Math.random() * 1.5 + 's';
    p.style.animationDuration = 2 + Math.random() * 2 + 's';
    box.appendChild(p);
  }
  root.appendChild(box);
  setTimeout(() => box.remove(), 5000);
}

export { NO_INPUT, ahead };
