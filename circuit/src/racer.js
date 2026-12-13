// Racing on the circuit: the cars on screen, the camera behind yours, the
// buttons a child presses (or tilting the phone, a keyboard, a gamepad, the
// headset's controllers), the HUD, the minimap and the results.
import { THREE } from './gfx.js?v=aaffd55.12131754';
import { makeRace, step, startLights, standings, scSample, attitude, groundUnder, DT, NO_INPUT } from './sim.js?v=aaffd55.12131754';
import { carModel, updateCar, setTyreColor } from './car.js?v=aaffd55.12131754';
import { Particles } from './fx.js?v=aaffd55.12131754';
import { COMPOUNDS } from './rules.js?v=aaffd55.12131754';
import { t, applyDom } from './i18n.js?v=aaffd55.12131754';
import { sfx, engineSound, othersSound, silence, unlock } from './audio.js?v=aaffd55.12131754';
import { ahead, pointAt, bankLift, pitRange, STEP } from './track.js?v=aaffd55.12131754';
import { safetyCarModel } from './safetycar.js?v=aaffd55.12131754';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// three letters for the tower, as broadcasts write drivers' names
const code = (name) => (String(name || '').normalize('NFD').replace(/[^\p{L}]/gu, '').toUpperCase().slice(0, 3) || '???').replace(/[<>&]/g, '');
const fmt = (s) => { if (!s && s !== 0) return '–'; const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(2)}`; };
const HELMETS = ['#ffd23b', '#ffffff', '#ff8a00', '#22c55e', '#2f7bff', '#ff5fb7'];

export class Racer {
  constructor(world, root) {
    this.world = world;
    this.root = root;
    this.race = null;
    this.models = new Map();
    this.fx = new Particles();
    world.scene.add(this.fx.points);
    this.scCar = safetyCarModel();
    world.scene.add(this.scCar.group);
    this.keys = new Set();
    this.touch = { left: false, right: false, gas: false, brake: false, boost: false, ot: false };
    this.tilt = null; this.useTilt = false;
    this.camMode = 0;
    this.acc = 0;
    this.paused = false;
    this.net = null;          // set by the room: { sendCar(car), isHost }
    this.onExit = null;       // (where) => …
    this.toastT = 0;
    this.camPos = new THREE.Vector3(); this.camLook = new THREE.Vector3();
    this.buildHud();
    this.bindKeys();
  }

  // players: [{ id, name, color, local }]
  start(circuit, players, opts = {}) {
    this.stop();
    this.circuit = circuit;
    this.race = makeRace(circuit, players, { seed: opts.seed, host: opts.host !== false, aiNames: opts.aiNames });
    if (!this.race) return false;
    this.localId = opts.localId || players.find((p) => p.local)?.id;
    this.world.setCircuit(circuit);
    this.world.setLook('race');
    this.models.clear();
    this.world.clear('cars');
    this.fx.clear();
    this.towerReset();
    this.scWas = '';
    this.scCar.group.visible = false;
    this.fx.mat.uniforms.light.value = { night: 0.3, rain: 0.75, snow: 0.9 }[circuit.rules.weather] || 1;
    this.race.cars.forEach((car, k) => {
      const m = carModel({ color: car.color, number: car.number, sponsor: circuit.sponsor, helmet: HELMETS[k % HELMETS.length] });
      setTyreColor(m, COMPOUNDS[car.tyre.c].color);
      this.world.layers.cars.add(m.group);
      this.models.set(car.id, m);
      updateCar(m, car, 0);
      car.remote = null;
    });
    this.me = this.race.cars.find((c) => c.id === this.localId) || this.race.cars[0];
    this.camMode = 0;
    this.finishedShown = false;
    this.results.hidden = true;
    this.pauseEl.hidden = true;
    this.paused = false;
    this.root.hidden = false;
    this.drawMinimapBase();
    this.layoutControls();
    this.snapCamera();
    this.hud.querySelector('.lights').hidden = false;
    this.setLights(0);
    // solo: the lights start by themselves; in a room the host says when
    if (opts.autoLights !== false) setTimeout(() => this.race && startLights(this.race), 1500);
    return true;
  }

  stop() {
    this.race = null;
    this.root.hidden = true;
    silence();
    this.world.clear('cars');
    this.models.clear();
  }

  // ---- HUD ------------------------------------------------------------------------

  buildHud() {
    const r = this.root;
    r.innerHTML = `
      <div class="hud">
        <div class="hud-tl"><div class="pos"></div><div class="lapc"></div></div>
        <div class="tower"><div class="tw-head"><span class="tw-lap"></span><span class="tw-mode"></span></div><div class="tw-rows"></div></div>
        <div class="fl-banner" hidden></div>
        <div class="hud-tc"><div class="flag-banner" hidden></div><div class="toast" hidden></div></div>
        <div class="hud-tr">
          <div class="tr-info"><canvas class="minimap" width="170" height="170"></canvas><div class="times"></div></div>
          <div class="hud-top-btns">
            <button class="mini pitb" data-tt="pitBtn">🔧<span data-t="pitBtn"></span></button>
            <button class="mini nextt" data-tt="nextTyres"></button>
            <button class="mini resetb" data-tt="resetCar">↩️</button>
            <button class="mini camb" data-tt="camera">🎥</button>
            <button class="mini tiltb" data-tt="tiltSteer">📱</button>
            <button class="mini fsb" data-tt="fullscreen">⛶</button>
            <button class="mini pauseb" data-tt="pause">⏸</button>
          </div>
        </div>
        <div class="lights"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="speedo"><b class="spd">0</b><small data-t="kmh"></small><div class="tyre"><span class="tdot"></span><span class="twear"><i></i></span></div><div class="energy"><i></i></div></div>
        <div class="ctrl ctrl-l">
          <button class="pad steer-l" aria-label="left">◀</button>
          <button class="pad steer-r" aria-label="right">▶</button>
        </div>
        <div class="ctrl ctrl-r">
          <button class="pad act boost" data-tt="boost">⚡<small data-t="boost"></small></button>
          <button class="pad act ot" data-tt="overtake">🚀<small data-t="overtake"></small></button>
          <button class="pad brake" aria-label="brake">🛑</button>
          <button class="pad gas" aria-label="gas">⏩</button>
        </div>
      </div>
      <div class="panel pause-menu" hidden>
        <h2 data-t="pause"></h2>
        <button class="big resume" data-t="resume"></button>
        <button class="big again" data-t="raceAgain"></button>
        <button class="big edit" data-t="editCircuit"></button>
        <button class="big quit" data-t="quitRace"></button>
        <p class="help" data-t="controlsHelp"></p>
      </div>
      <div class="panel results" hidden>
        <h2 class="res-title"></h2>
        <div class="podium"></div>
        <table class="standings"></table>
        <div class="row"><button class="big again" data-t="raceAgain"></button><button class="big edit" data-t="editCircuit"></button><button class="big quit" data-t="quitRace"></button></div>
      </div>`;
    applyDom(r);
    this.hud = r.querySelector('.hud');
    this.results = r.querySelector('.results');
    this.pauseEl = r.querySelector('.pause-menu');
    this.mini = r.querySelector('.minimap');
    const hold = (sel, key) => {
      const b = r.querySelector(sel);
      const on = (e) => { e.preventDefault(); unlock(); this.touch[key] = true; b.classList.add('on'); };
      const off = (e) => { e.preventDefault(); this.touch[key] = false; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
    };
    hold('.steer-l', 'left'); hold('.steer-r', 'right'); hold('.gas', 'gas'); hold('.brake', 'brake'); hold('.boost', 'boost');
    r.querySelector('.ot').addEventListener('pointerdown', (e) => { e.preventDefault(); this.touch.ot = true; setTimeout(() => { this.touch.ot = false; }, 300); });
    r.querySelector('.pitb').addEventListener('click', () => this.togglePit());
    r.querySelector('.nextt').addEventListener('click', () => this.cycleTyre());
    r.querySelector('.resetb').addEventListener('click', () => this.resetCar());
    r.querySelector('.camb').addEventListener('click', () => { this.camMode = (this.camMode + 1) % 3; });
    r.querySelector('.tiltb').addEventListener('click', () => this.toggleTilt());
    r.querySelector('.pauseb').addEventListener('click', () => this.pause(true));
    r.querySelectorAll('.resume').forEach((b) => b.addEventListener('click', () => this.pause(false)));
    r.querySelectorAll('.again').forEach((b) => b.addEventListener('click', () => this.onExit && this.onExit('again')));
    r.querySelectorAll('.edit').forEach((b) => b.addEventListener('click', () => this.onExit && this.onExit('edit')));
    r.querySelectorAll('.quit').forEach((b) => b.addEventListener('click', () => this.onExit && this.onExit('home')));
  }

  layoutControls() {
    const r = this.race.rules;
    const q = (s) => this.hud.querySelector(s);
    q('.gas').hidden = r.autoThrottle;
    q('.boost').hidden = !r.boost;
    q('.ot').hidden = r.overtake !== 'overtake';
    q('.pitb').hidden = !(r.tyreWear > 0 || r.pitRequired || r.damage);
    q('.nextt').hidden = q('.pitb').hidden || r.compounds.length < 2;
    q('.energy').hidden = !r.boost;
    q('.ctrl-l').hidden = this.useTilt;
    // the pause stays reachable for a single player only; in a room the race goes on
    q('.pauseb').textContent = this.net ? '☰' : '⏸';
  }

  setLights(n) {
    this.hud.querySelectorAll('.lights i').forEach((el, k) => el.classList.toggle('on', k < n));
    this.world.setStartLights(n);
  }

  toast(text, ms = 1600, cls = '') {
    const el = this.hud.querySelector('.toast');
    el.textContent = text;
    el.className = 'toast ' + cls;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  // ---- input -------------------------------------------------------------------------

  bindKeys() {
    addEventListener('keydown', (e) => {
      if (!this.race || e.target.tagName === 'INPUT') return;
      this.keys.add(e.code);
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
    let boost = k.has('Space') || tc.boost, ot = k.has('KeyE') || k.has('ShiftLeft') || tc.ot;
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
      break;
    }
    if (this.xrInput) { const x = this.xrInput(); if (x) ({ steer, thr, brk, boost, ot } = { steer: x.steer ?? steer, thr: Math.max(thr, x.thr || 0), brk: Math.max(brk, x.brk || 0), boost: boost || x.boost, ot: ot || x.ot }); }
    return { steer, thr, brk, boost, ot };
  }

  togglePit() {
    if (!this.me || this.me.finished) return;
    this.me.pit.want = !this.me.pit.want;
    sfx.click();
    if (this.me.pit.want) this.toast(t('pitThisLap'), 1400);
  }
  cycleTyre() {
    const cs = this.race.rules.compounds, cur = this.me.tyre.next;
    this.me.tyre.next = cs[(cs.indexOf(cur) + 1) % cs.length];
    sfx.click();
  }
  resetCar() { if (this.me && this.me.respawn <= 0 && !this.me.pit.state) { this.me.respawn = 0.5; this.me.ghost = 2.5; } }

  pause(on) {
    if (!this.race) return;
    if (this.race.phase === 'done' && on) return;
    this.paused = on && !this.net;
    this.pauseEl.hidden = !on;
    this.pauseEl.querySelector('.again').hidden = !!this.net && !this.net.isHost;
  }

  // ---- every frame -------------------------------------------------------------------------

  frame(dt) {
    const race = this.race;
    if (!race) return;
    dt = Math.min(dt, 0.1);
    if (!this.paused) {
      const inp = this.input();
      const inputs = new Map([[this.me.id, inp]]);
      this.acc += dt;
      let n = 0;
      while (this.acc >= DT && n < 6) {
        step(race, inputs, DT);
        this.acc -= DT; n++;
        for (const e of race.events) this.event(e);
      }
      if (n === 6) this.acc = 0;
      this.lastInput = inp;
    }
    // remote cars: glide towards what the network last said
    for (const car of race.cars) {
      if (car.local || !car.remote) continue;
      const r = car.remote, k = Math.min(1, dt * 12);
      // extrapolate a little from the last report
      const age = Math.min(0.25, (performance.now() - r.at) / 1000);
      const tx = r.x + Math.cos(r.yaw) * r.v * age, ty = r.y + Math.sin(r.yaw) * r.v * age;
      if (Math.hypot(tx - car.x, ty - car.y) > 25) { car.x = tx; car.y = ty; }
      car.x += (tx - car.x) * k; car.y += (ty - car.y) * k;
      let dy = r.yaw - car.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
      car.yaw += dy * k;
      car.h += (r.h - car.h) * k;
    }
    for (const car of race.cars) {
      const m = this.models.get(car.id);
      if (!m) continue;
      if (!car.local) attitude(race, car); // (a friend's car: its pitch and roll from the ground here)
      updateCar(m, car, dt);
      if (m.tyreC !== car.tyre.c) { m.tyreC = car.tyre.c; setTyreColor(m, COMPOUNDS[car.tyre.c]?.color || '#fff'); }
    }
    this.world.focus = this.me;
    const blob = !this.world.sun.castShadow;
    for (const m of this.models.values()) m.shadow.visible = blob;
    this.world.update(dt, race);
    this.updateCamera(dt);
    if (!this.paused) this.emit(dt);
    this.fx.update(dt, this.world.camera, this.world.renderer.domElement.height);
    this.updateHud();
    this.updateTower();
    this.updateSafetyCar(dt);
    // sound
    const me = this.me;
    engineSound(Math.abs(me.v), this.lastInput?.thr || (race.rules.autoThrottle ? 1 : 0), race.phase !== 'done' || !me.finished, me.boosting);
    let near = 999, nv = 0;
    for (const c of race.cars) if (c !== me) { const d = Math.hypot(c.x - me.x, c.y - me.y); if (d < near) { near = d; nv = c.v; } }
    othersSound(near, nv);
    if (race.phase === 'done' && !this.finishedShown) { this.finishedShown = true; setTimeout(() => this.showResults(), 1200); }
  }

  // smoke from locked or sliding tyres, dust off the grass, spray in the rain
  emit(dt) {
    const rain = this.race.rules.weather === 'rain';
    const cam = this.world.camera.position;
    for (const c of this.race.cars) {
      const m = this.models.get(c.id);
      if (!m || !m.group.visible) continue;
      if ((c.x - cam.x) ** 2 + (c.y - cam.z) ** 2 > 170 * 170) continue;
      const v = Math.abs(c.v);
      if (v < 4) continue;
      const off = c.surface === 'grass' || c.surface === 'sand';
      const slide = Math.abs(c.vl || 0) > 3.2 || c.spin > 0 || (c.brk > 0.7 && v > 25);
      const kind = off ? 'dust' : slide ? 'smoke' : rain && v > 14 ? 'spray' : null;
      if (!kind) continue;
      c.fxAcc = (c.fxAcc || 0) + dt * (kind === 'spray' ? 55 : kind === 'dust' ? 10 : 34) * Math.min(1, v / 30);
      const fx = Math.cos(c.yaw), fy = Math.sin(c.yaw), nx = -fy, ny = fx;
      while (c.fxAcc >= 1) {
        c.fxAcc--;
        const side = Math.random() < 0.5 ? -1 : 1, r = () => Math.random() - 0.5;
        const px = c.x - fx * 1.8 + nx * side * 0.78, py = c.y - fy * 1.8 + ny * side * 0.78;
        if (kind === 'dust') this.fx.spawn(px, c.h + 0.2, py, -fx * v * 0.1 + r() * 1.5, 0.4 + Math.random() * 0.6, -fy * v * 0.1 + r() * 1.5, 0.7, 1.8, 1.0, c.surface === 'sand' ? '#b9a479' : '#7d7357', 0.16);
        else if (kind === 'smoke') this.fx.spawn(px, c.h + 0.3, py, -fx * v * 0.08 + r(), 0.4 + Math.random() * 0.5, -fy * v * 0.08 + r(), 0.9, 3.4, 1.7, '#dcdcdc', 0.42);
        else this.fx.spawn(c.x - fx * 2.6 + r() * 1.2, c.h + 0.5, c.y - fy * 2.6 + r() * 1.2, fx * v * 0.55, 0.5, fy * v * 0.55, 1.5, 4.5, 0.75, '#e8edf3', 0.22);
      }
    }
  }

  event(e) {
    const mine = e.car === this.me.id;
    switch (e.type) {
      case 'light': this.setLights(e.n); sfx.light(); break;
      case 'go': this.setLights(0); sfx.go(); this.toast(t('go'), 900, 'go'); setTimeout(() => { this.hud.querySelector('.lights').hidden = true; }, 900); break;
      case 'splash': if (mine) { sfx.splash(); this.toast(t('splash') + ' 💦', 1200); } break;
      case 'bonk': case 'bump': if (mine || e.other === this.me.id) sfx.bump(e.power); break;
      case 'pitIn': if (mine) { this.toast(t('boxBox'), 1400); } break;
      case 'pitStop': if (mine) sfx.pit(); break;
      case 'otReady': if (mine) { sfx.ready(); this.toast(t('overtakeReady'), 1400, 'ot'); } break;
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
    const T = this.race.T;
    this.tw = { seg: 4, stamps: [], next: 0, places: new Map(), flash: new Map(), fastest: 0, rows: new Map() };
    const box = this.hud.querySelector('.tw-rows');
    box.innerHTML = '';
    for (const c of this.race.cars) {
      const el = document.createElement('div');
      el.className = 'tw-row' + (c === this.me ? ' me' : '');
      el.style.setProperty('--tc', c.color);
      el.innerHTML = `<b class="tw-p"></b><i class="tw-bar"></i><span class="tw-name">${code(c.name)}</span><span class="tw-tyre"></span><span class="tw-gap"></span>`;
      box.appendChild(el);
      this.tw.rows.set(c.id, el);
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
    const list = standings(race), leader = list[0];
    // the leader's stamps, as it goes past each point
    if (race.phase === 'race' && leader) for (let k = Math.floor(Math.max(0, leader.prog) / tw.seg); tw.stamps.length <= k;) tw.stamps.push(race.t);
    // the fastest lap: a purple banner when it falls
    let fl = null;
    for (const c of race.cars) if (c.best && (!fl || c.best < fl.best)) fl = c;
    if (fl && fl.best !== tw.fastest) {
      if (tw.fastest || race.cars.length > 1) this.banner(`⏱ ${t('fastestLap')} · ${esc(fl.name)} ${fmt(fl.best)}`);
      tw.fastest = fl.best; tw.flId = fl.id;
    }
    // (four times a second, as a broadcast's tower ticks)
    if (race.t < tw.next) return;
    tw.next = race.t + 0.25;
    const q = (s) => this.hud.querySelector(s);
    q('.tw-lap').textContent = `${t('tw_lap')} ${Math.min(race.rules.laps, (leader?.lap || 0) + 1)}/${race.rules.laps}`;
    q('.tw-mode').textContent = this.towerInterval ? t('tw_int') : t('tw_gap');
    // a phone shows the leader and the cars round the player, unless tapped open
    const compact = !this.towerFull && innerHeight < 620 && list.length > 5;
    const mi = list.indexOf(this.me);
    const shown = compact ? list.filter((c, i) => i === 0 || Math.abs(i - mi) <= 1 || (mi <= 1 && i <= 3)) : list;
    const rowH = compact || innerHeight < 620 ? 20 : 24;
    let prevGap = 0;
    list.forEach((c, i) => {
      const el = tw.rows.get(c.id);
      if (!el) return;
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
      const k = shown.indexOf(c);
      el.hidden = k < 0;
      el.style.top = `${Math.max(0, k) * rowH}px`;
      el.style.height = `${rowH}px`;
      el.querySelector('.tw-p').textContent = c.place;
      const comp = COMPOUNDS[c.tyre?.c] ? c.tyre.c : 'medium';
      const ty = el.querySelector('.tw-tyre');
      ty.style.setProperty('--c', COMPOUNDS[comp].color);
      ty.textContent = [...t('tyre_' + comp)][0];
      let txt;
      if (c.finished) txt = '🏁';
      else if (c.pit?.state) txt = t('tw_pit');
      else if (i === 0) txt = t('tw_leader');
      else if (gap.laps) txt = t('tw_lapped', { n: gap.laps });
      else txt = '+' + (this.towerInterval && typeof prevGap === 'number' ? Math.max(0, gap - prevGap) : gap).toFixed(gap < 60 ? 3 : 1);
      if (c.finished && i > 0 && typeof gap === 'number') txt = '+' + gap.toFixed(3);
      el.querySelector('.tw-gap').textContent = txt;
      prevGap = gap;
    });
    q('.tw-rows').style.height = `${shown.length * rowH}px`;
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
    const f = scSample(race);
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
    const race = this.race, me = this.me, q = (s) => this.hud.querySelector(s);
    const n = race.cars.length;
    q('.pos').innerHTML = `<b>${me.place}</b><small>/${n}</small>`;
    q('.lapc').textContent = t('lap', { n: clamp(me.lap + 1, 1, race.rules.laps), total: race.rules.laps });
    q('.spd').textContent = Math.round(Math.abs(me.v) * 3.6);
    const cur = race.raceT0 ? race.t - me.lapStart : 0;
    q('.times').innerHTML = `${fmt(race.phase === 'race' ? cur : 0)}<br><small>⭐ ${fmt(me.best)}</small>`;
    const comp = COMPOUNDS[me.tyre.c];
    q('.tdot').style.background = comp.color;
    q('.twear i').style.width = `${Math.round((1 - me.tyre.wear) * 100)}%`;
    q('.twear i').style.background = me.tyre.wear > 0.7 ? '#ff3b3b' : '#22c55e';
    q('.energy i').style.width = `${Math.round(me.energy * 100)}%`;
    q('.ot').classList.toggle('ready', me.ot.ready);
    q('.ot').classList.toggle('on', me.ot.active);
    q('.boost').classList.toggle('empty', me.energy < 0.05);
    q('.pitb').classList.toggle('on', me.pit.want);
    q('.nextt').innerHTML = `<span class="tdot" style="background:${COMPOUNDS[me.tyre.next]?.color}"></span>`;
    if (!this.tyreWarned && race.rules.tyreWear && me.tyre.wear > 0.72) { this.tyreWarned = true; this.toast(t('tyresWorn'), 2000); }
    if (me.tyre.wear < 0.2) this.tyreWarned = false;
    this.drawMinimap();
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
    const g = this.mini.getContext('2d'), { k, ox, oy } = this.mm;
    g.clearRect(0, 0, 170, 170);
    g.drawImage(this.mmBase, 0, 0);
    for (const c of this.race.cars) {
      const big = c === this.me;
      g.beginPath(); g.arc(c.x * k + ox, c.y * k + oy, big ? 6 : 4, 0, 7);
      g.fillStyle = c.color; g.fill();
      g.lineWidth = big ? 2.5 : 1.2; g.strokeStyle = big ? '#000' : '#1b1b2f'; g.stroke();
    }
  }

  // ---- the camera -----------------------------------------------------------------------------

  camTarget() {
    const c = this.me, fx = Math.cos(c.yaw), fy = Math.sin(c.yaw);
    // chase, high chase, onboard (the driver's eyes, the halo in view)
    const modes = [[-7.2, 2.15, 9, 1.0], [-15, 5, 16, 1.2], [-0.32, 1.16, 30, 0.75]];
    const [back, up, lookAhead, lookUp] = modes[this.camMode];
    return {
      pos: new THREE.Vector3(c.x + fx * back, c.h + up, c.y + fy * back),
      look: new THREE.Vector3(c.x + fx * lookAhead, c.h + lookUp, c.y + fy * lookAhead),
    };
  }
  snapCamera() { const { pos, look } = this.camTarget(); this.camPos.copy(pos); this.camLook.copy(look); }
  updateCamera(dt) {
    const { pos, look } = this.camTarget();
    const k = this.camMode === 2 ? 1 : Math.min(1, dt * 6);
    this.camPos.lerp(pos, k);
    this.camLook.lerp(look, Math.min(1, dt * 10));
    const cam = this.world.camera;
    const near = this.camMode === 2 ? 0.08 : 0.3;
    if (cam.near !== near || cam.far !== 5000) { cam.near = near; cam.far = 5000; cam.updateProjectionMatrix(); }
    cam.position.copy(this.camPos);
    if (this.camMode !== 2) {
      // never inside the ground: above the car, and above the bank or hill behind it
      const g = groundUnder(this.race, cam.position.x, cam.position.z, this.me.i, cam.position.y);
      cam.position.y = Math.max(cam.position.y, this.me.h + 0.8, g + 0.9);
    }
    cam.lookAt(this.camLook);
    const fov = (this.camMode === 2 ? 66 : 60) + clamp((Math.abs(this.me.v) - 40) * 0.2, 0, 10) + (this.me.boosting ? 4 : 0);
    if (Math.abs(cam.fov - fov) > 0.2) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix(); }
    const shake = this.me.surface === 'grass' || this.me.surface === 'sand' || this.me.surface === 'kerb' ? Math.min(0.15, Math.abs(this.me.v) / 300) : 0;
    if (shake) cam.position.y += (Math.random() - 0.5) * shake;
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
      return `<tr class="${c === me ? 'me' : ''}"><td>${c.place}</td><td><span class="dot" style="background:${c.color}"></span>${esc(c.name)}${c.team ? ` <small class="team">${esc(c.team)}</small>` : ''}</td><td>${gap}</td><td>${fmt(c.best)}</td></tr>`;
    }).join('');
    this.results.querySelector('.again').hidden = !!this.net && !this.net.isHost;
    this.results.hidden = false;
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
