// The 3D world of one circuit: sky, the painted plot, the road with its
// kerbs, bridges and pit lane, the start lights, and everything standing on
// the plot. The editor and the race both look at it; the editor asks for
// partial rebuilds (just the road, just the ground, just the props) as the
// child builds.
import { THREE, mat, basic, box, cyl, sphere, group, canvasTex, textTex, logoTex, bannerTex, mergeByMaterial, setOutlines, setWindowGlow } from './gfx.js?v=228eb98.01010036';
import { skyOf, lookOf, nightOf, flashed } from './atmosphere.js?v=228eb98.01010036';
import { airOf } from './weather.js?v=228eb98.01010036';
import { WATER_FILM } from './ultra.js?v=228eb98.01010036';
import { makeSky, setSky } from './sky.js?v=228eb98.01010036';
import { crowdSpots, crowdMeshes } from './crowd.js?v=228eb98.01010036';
import { asphalt, concrete, groundDetail, waterNormal, barrier, fence, puff, streak } from './textures.js?v=228eb98.01010036';
import { pointAt, wrap, gridSlot, pitRange, pitBays, PITS, ahead, nearest, bankLift, surfaceH, isSpan, PLOT, HALF, STEP, SHOULDER, RAIL, PARAPET } from './track.js?v=228eb98.01010036';
import { landOf, groundH, waterAt, overLake, deckOf, CELL as LAND, WATER_DROP } from './terrain.js?v=228eb98.01010036';
import { decodeGround, GRID, GROUND, groundAt, footprint } from './circuit.js?v=228eb98.01010036';
import { BIOMES } from './cities.js?v=228eb98.01010036';
import { setLamps, lightScene, buildMasts, hazeOn, lampFrom, MAST } from './night.js?v=228eb98.01010036';
import { cityOf } from './places.js?v=228eb98.01010036';
import { propModel } from './props.js?v=228eb98.01010036';
import { zonesOf, barrierRuns, standsOf, STAND, groundUnder } from './sim.js?v=228eb98.01010036';
import { racingLine, speedProfile } from './line.js?v=228eb98.01010036';

const MERGE = new Set(['tree', 'palm', 'pine', 'cypress', 'acacia', 'bush', 'house', 'block', 'skyscraper', 'tyres', 'wall', 'fountain', 'statue']);
const ROAD_Y = 0.12;

// the painted ground types, in natural colours (1 water: its bed, 2 sand, 3 gravel, 4 plaza, 5 flowers, 6 lawn)
const GROUND_COL = { 1: '#1d4552', 2: '#cdbb8e', 3: '#8f8a82', 4: '#b8b3aa', 5: '#5f8f45', 6: '#5f8f45' };
// What the ground brush has been over, shown before anything is built: on the ground itself, in the colour it will
// have and with a bright rim, so it follows the land and stands behind what is in front of it. (x: covered, y: rim)
const LIVE = `uniform sampler2D liveMap; uniform vec3 liveCol; uniform float live, liveDry;
  vec2 brushed(vec2 uv) {
    // (only on the plot: the sea goes on beyond it)
    float c = uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ? 0.0 : texture2D(liveMap, uv).r;
    return vec2(smoothstep(0.35, 0.65, c), 1.0 - smoothstep(0.0, 0.36, abs(c - 0.5))) * vec2(live, min(1.0, live * 1.5));
  }
`;
// a cartoon colour, calmed down to something that could be real
function natural(hex, ds = -0.2, dl = -0.1) { return '#' + new THREE.Color(hex).offsetHSL(0, ds, dl).getHexString(); }

// What the road and the ground were made from (all of the circuit but its name, what stands on it and its
// rules; of the rules only the overtaking, whose lines are painted on the road), and what the props were.
const trackSig = (c) => { const { name, props, rules, ground, ...rest } = c; return JSON.stringify([rest, rules && rules.overtake]); };
const groundSig = (c) => `${c.city}|${c.ground}`;
const propsSig = (c) => JSON.stringify([c.city, c.props]);
const weatherSig = (c) => `${c.rules.weather}|${c.rules.time}`;

// The ground's grain (uv: 0..1 over the plot): the blades close by, and patches in two sizes, each turned its own
// way, so that from high above no tile of the picture is seen to come again.
const GRAIN = `uniform sampler2D detailMap;
  vec3 grain(vec2 uv) {
    // (sheets laid over each other at an angle, two fine and two broad, of sizes that never meet again: one alone
    // shows its tiles, as a weave from near by and as a quilt from above)
    float a = texture2D(detailMap, mat2(0.92, 0.39, -0.39, 0.92) * uv * 287.0).r;
    float b = texture2D(detailMap, mat2(0.53, -0.85, 0.85, 0.53) * uv * 101.0 + 0.21).r;
    float wide = texture2D(detailMap, mat2(0.28, 0.96, -0.96, 0.28) * uv * 9.7 + 0.37).g + texture2D(detailMap, mat2(0.80, -0.60, 0.60, 0.80) * uv * 4.3 + 0.11).g - 1.0;
    return vec3((0.5 + (a - 0.5) * 0.75 + (b - 0.5) * 0.6) * (0.5 + wide * 0.3) * 4.0);
  }
`;
const SUN_BUILD = 1400;   // m: how far off the sun stands while building (its shadows then cover the whole plot)

// Module-level cached static materials/textures & PMREM environments
const ENV_CACHE = new Map();
const SIGN_MATS = new Map();
let _kerbMat = null, _chkMat = null, _chevTex = null, _flagY = null, _flagG = null;
function staticKerbMat() {
  if (!_kerbMat) {
    const tex = canvasTex(64, 64, (g) => { g.fillStyle = '#c8202a'; g.fillRect(0, 0, 64, 32); g.fillStyle = '#ececec'; g.fillRect(0, 32, 64, 32); g.fillStyle = 'rgba(0,0,0,0.12)'; for (let k = 0; k < 140; k++) g.fillRect(Math.random() * 64, Math.random() * 64, 1, 1); }, [1, 1]);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.userData.shared = true;
    _kerbMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, side: THREE.DoubleSide });
  }
  return _kerbMat;
}
function staticChkMat() {
  if (!_chkMat) {
    const chk = canvasTex(128, 32, (g) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(i * 8, j * 8, 8, 8); } });
    chk.userData.shared = true;
    _chkMat = new THREE.MeshStandardMaterial({ map: chk, roughness: 0.6 });
  }
  return _chkMat;
}
function staticSignMat(text, bg, fg) {
  const key = `${text}|${bg}|${fg}`;
  let m = SIGN_MATS.get(key);
  if (!m) { const t = textTex(text, { bg, fg }); t.userData.shared = true; m = new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide }); SIGN_MATS.set(key, m); }
  return m;
}
// the braking boards' faces: 150, 100 and 50 m to the corner, and their plain backs and posts
let _brakeTex = null;
function brakeTex() {
  if (!_brakeTex) {
    _brakeTex = canvasTex(512, 128, (c) => {
      ['150', '100', '50'].forEach((t, k) => {
        const x = k * 128;
        c.fillStyle = '#1b1b2f'; c.fillRect(x, 0, 128, 128);
        c.fillStyle = '#ffffff'; c.fillRect(x + 7, 7, 114, 114);
        c.fillStyle = '#14161a'; c.font = '900 62px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(t, x + 64, 68, 104);
      });
      c.fillStyle = '#5b6068'; c.fillRect(384, 0, 128, 128);
    });
    _brakeTex.userData.shared = true;
  }
  return _brakeTex;
}
function staticChevTex() {
  if (!_chevTex) {
    _chevTex = canvasTex(256, 84, (c) => {
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, 256, 84); c.fillStyle = '#e0242a';
      for (let k = 0; k < 4; k++) { const x = 14 + k * 62; c.beginPath(); c.moveTo(x, 8); c.lineTo(x + 26, 8); c.lineTo(x + 52, 42); c.lineTo(x + 26, 76); c.lineTo(x, 76); c.lineTo(x + 26, 42); c.closePath(); c.fill(); }
      c.strokeStyle = '#1b1b2f'; c.lineWidth = 6; c.strokeRect(0, 0, 256, 84);
    });
    _chevTex.userData.shared = true;
  }
  return _chevTex;
}
const PRECIP_VS = `
  uniform float uTime, uFall, uWind, uSway, uSize, uScale;
  void main() {
    vec3 p = position;
    p.y = mod(p.y - uFall * uTime, 60.0);
    if (uWind > 0.001) p.x = mod(p.x + uWind * uTime + 80.0, 160.0) - 80.0;
    if (uSway > 0.001) p.x += sin(uTime + p.z * 0.7 + p.y * 0.13) * uSway;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = min(uSize * uScale / max(-mv.z, 1.0), 64.0);
    gl_Position = projectionMatrix * mv;
  }`;
const PRECIP_FS = `
  uniform sampler2D uMap; uniform vec3 uCol; uniform float uOpacity;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    float a = t.a * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uCol * t.rgb, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
const TILE_DIV = 5; // 225 / 5 = 45 quads per tile (exact divisor of N - 1 = 225)

export class World {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    lightScene(this.scene);
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.3, 5000);
    this.camera.position.set(0, 500, 500);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(this.camera);
    this.hemi = new THREE.HemisphereLight('#dbe8ff', '#5f6b4a', 0.35);
    this.sun = new THREE.DirectionalLight('#fff1dc', 2.7);
    this.sunDir = new THREE.Vector3(0.5, 0.62, 0.35).normalize();
    this.sun.position.copy(this.sunDir).multiplyScalar(600);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.look = 'build';
    this.quality = { shadows: 2048, crowd: 600 };
    this.focus = null;
    this.pmrem = null;
    this.groundU = { time: { value: 0 } };
    this.waterU = { ripples: { value: null }, time: { value: 0 }, cloud: { value: 0 }, rough: { value: 1 }, toy: { value: 1 } };   // (toy: 1 while building, 0 in a race)
    // (two points to a cell, so its corners are only a little round)
    const live = new THREE.DataTexture(new Uint8Array(GRID * GRID * 4), GRID * 2, GRID * 2, THREE.RedFormat);
    live.magFilter = live.minFilter = THREE.LinearFilter; live.needsUpdate = true;
    this.liveU = { liveMap: { value: live }, liveCol: { value: new THREE.Color() }, live: { value: 0 }, liveDry: { value: 0 } };
    this.brushGoes = 0;
    this.layers = {};
    for (const k of ['sky', 'ground', 'road', 'props', 'live', 'stands', 'crowd', 'cars', 'fx', 'editor']) {
      this.layers[k] = new THREE.Group();
      this.scene.add(this.layers[k]);
    }
    this.animated = [];
    this.flagMeshes = [];
    this.lightsOn = 0;
    this.t = 0;
    this.circuit = null;
    this.T = null;
    this.sig = { city: null, ground: null, track: null, props: null, weather: null, lampsTrack: null };
    this._lastAir = null;
    this._ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._hit = new THREE.Vector3();
    this._signMats = null;
    this._gantryBannerMat = null;
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  clear(layer) {
    const g = this.layers[layer];
    const disposedMats = new Set();
    while (g.children.length) {
      const c = g.children.pop();
      c.traverse((o) => {
        if (o.isInstancedMesh && !o.userData.dispose) o.dispose();
        if (o.geometry && o.userData.own) o.geometry.dispose();
        const m = o.material;
        if (m && (o.userData.ownMat || m.userData?.ownMat) && !disposedMats.has(m)) {
          disposedMats.add(m);
          if (m.map && !m.map.userData?.shared) m.map.dispose();
          m.dispose();
        }
      });
    }
  }

  // everything, for a circuit
  // A circuit that comes again as it was last built (the race after the editor, the editor after a race,
  // the race again) is not built again: each part remembers what it was made from (trackSig, propsSig).
  setCircuit(c) {
    this.circuit = c;
    this.city = cityOf(c);
    this.biome = BIOMES[this.city?.biome] || BIOMES.temperate;
    const S = this.sig;
    if (S.city !== c.city) { this.buildSky(); S.city = c.city; S.ground = S.track = S.props = S.weather = S.lampsTrack = null; }
    const gSig = groundSig(c), tSig = trackSig(c), pSig = propsSig(c), wSig = weatherSig(c);
    const groundChanged = S.ground !== gSig;
    const trackChanged = S.track !== tSig || groundChanged;
    if (groundChanged) {
      this.terrain = null;
      this.buildGround();
      S.ground = gSig;
    }
    if (trackChanged) {
      this.terrain = null;
      this.buildTrack();
    }
    if (S.props !== pSig) this.buildProps();
    const needLamps = skyOf(c.rules.weather, c.rules.time, {}).lamps > 0;
    if (S.weather !== wSig || (needLamps && (S.lampsTrack !== S.track || S.lampsStands !== this.standSig))) {
      this.setWeather(c.rules.weather, c.rules.time);
    }
  }

  // ---- sky -----------------------------------------------------------------------

  buildSky() {
    this.clear('sky');
    // one dome for every weather at every hour (sky.js); drawn after everything solid, so only where the sky shows
    this.sky = makeSky(1);
    this.sky.scale.setScalar(4500);
    this.sky.renderOrder = 1000;
    this.sky.userData.own = true;
    this.layers.sky.add(this.sky);
    this.scene.fog = new THREE.Fog('#c9dcef', 500, 3200);
  }

  // The look (atmosphere.js: lookOf) onto the lights, the haze, the sky's picture, the road and what falls.
  // Only numbers are set and nothing is built, so the weather can turn while a race is on. f: lightning, 0..1.
  applyLook(f = 0) {
    const W = this.air;
    this.sunDir.set(W.lightDir[0], W.lightDir[1], W.lightDir[2]);
    if (this.look !== 'race') {
      this.sunOverPlot();
    }
    this.sun.intensity = W.sun; this.sun.color.setRGB(W.sunCol[0], W.sunCol[1], W.sunCol[2]);
    this.hemi.intensity = W.hemi + f * 3.2;
    setSky(this.sky.material.uniforms, W, f);
    // the fog takes the colour of the sky at the horizon
    flashed(W.horizon, f, HAZE);
    this.scene.fog.color.setRGB(HAZE[0], HAZE[1], HAZE[2]);
    this.fogRange = W.fog;
    this.applyFog();
    this.waterU.cloud.value = THREE.MathUtils.smoothstep(W.cloud, 0.3, 0.85) * (1 - W.dark);
    this.waterU.rough.value = 1 + 1.2 * W.rain;
    // a wet road: darker and shiny
    if (this.roadMat) {
      this.roadMat.roughness = 1 - 0.62 * W.wet;
      this.roadMat.color.setScalar(1 - 0.36 * W.wet);
      if (this.roadU) this.roadU.roadWet.value = W.wet;
    }
    // what falls: as many drops and flakes as it rains and snows (animated on the GPU)
    const dim = 1 - 0.4 * W.dark;
    if (this.rainFx) {
      const n = this.rainFx.geometry.attributes.position.count;
      const cnt = Math.round(n * Math.min(1, W.rain * (0.45 + 0.55 * W.rain)));
      this.rainFx.geometry.setDrawRange(0, cnt);
      this.rainFx.visible = cnt > 0;
      const u = this.rainFx.material.uniforms, heavy = Math.max(0, (W.rain - 0.6) / 0.4);
      u.uOpacity.value = 0.5 * dim;
      u.uSize.value = 0.9 + 0.25 * heavy;
      u.uFall.value = 40 + 18 * heavy;
      u.uWind.value = 14 * heavy;
    }
    if (this.snowFx) {
      const n = this.snowFx.geometry.attributes.position.count;
      const cnt = Math.round(n * Math.min(1, W.snowing));
      this.snowFx.geometry.setDrawRange(0, cnt);
      this.snowFx.visible = cnt > 0;
      this.snowFx.material.uniforms.uOpacity.value = 0.95 * dim;
    }
    // reflections: the sky prefiltered once for a clear sky and once for a closed one; the nearer of the two
    if (this.envs) {
      const lid = this.envs.length > 1 && W.cloud > (this.envLid ? 0.42 : 0.58) ? 1 : 0;
      if (lid !== this.envLid || this.scene.environment !== this.envs[lid].texture) { this.envLid = lid; this.scene.environment = this.envs[lid].texture; }
    }
    this.scene.environmentIntensity = W.env;
    if (this.masts) hazeOn(this.masts, W.lamps, W.mist, W.rain, W.wet);
  }
  // the sky (without the sun's disc, the moon and the stars) as reflections, for a look (cached)
  skyEnv(look, cacheKey = null) {
    if (cacheKey && ENV_CACHE.has(cacheKey)) return ENV_CACHE.get(cacheKey);
    if (!this.pmrem) this.pmrem = new THREE.PMREMGenerator(this.renderer);
    if (!this.envSky) { this.envSky = makeSky(0); this.envSky.scale.setScalar(80); this.envScene = new THREE.Scene(); this.envScene.add(this.envSky); }
    setSky(this.envSky.material.uniforms, look, 0);
    const env = this.pmrem.fromScene(this.envScene, 0.03, 0.1, 200);
    if (cacheKey) ENV_CACHE.set(cacheKey, env);
    return env;
  }
  // the weather as it is at this moment of a race (weather.js: weatherAt): the look follows it
  setAir(A) {
    const L = this._lastAir;
    if (L && Math.abs(L.cloud - A.cloud) < 1e-4 && Math.abs(L.fog - A.fog) < 1e-4 && Math.abs(L.rain - A.rain) < 1e-4
      && Math.abs(L.snowing - A.snowing) < 1e-4 && Math.abs(L.wet - A.wet) < 1e-4 && Math.abs(L.snow - A.snow) < 1e-4
      && Math.abs(L.flash - A.flash) < 1e-4 && L.time === this.time) return;
    this._lastAir = { cloud: A.cloud, fog: A.fog, rain: A.rain, snowing: A.snowing, wet: A.wet, snow: A.snow, flash: A.flash, time: this.time };
    lookOf(A, nightOf(this.time), this.air);
    this.applyLook(this.flash || 0);
  }

  // ---- the plot ----------------------------------------------------------------------

  groundCanvas(decoded = null) {
    const g = decoded || decodeGround(this.circuit.ground);
    this.ground = g;
    const S = 2048, cell = S / GRID;
    if (!this.gcan) { this.gcan = document.createElement('canvas'); this.gcan.width = this.gcan.height = S; }
    const ctx = this.gcan.getContext('2d');
    // Cache the biome's base grass + 260 radial gradients + mown stripes once per biome
    const bKey = this.biome.ground + '|' + this.biome.ground2;
    if (this._baseKey !== bKey) {
      if (!this._baseCan) { this._baseCan = document.createElement('canvas'); this._baseCan.width = this._baseCan.height = S; }
      const bctx = this._baseCan.getContext('2d');
      const base = natural(this.biome.ground), base2 = natural(this.biome.ground2, -0.22, -0.13);
      const baseLight = '#' + new THREE.Color(base).offsetHSL(0.01, 0.03, 0.05).getHexString();
      bctx.fillStyle = base; bctx.fillRect(0, 0, S, S);
      let seed = 7;
      const rnd0 = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let k = 0; k < 260; k++) {
        const x = rnd0() * S, y = rnd0() * S, r = 30 + rnd0() * 140;
        const gr = bctx.createRadialGradient(x, y, 0, x, y, r);
        const c = rnd0() < 0.5 ? base2 : baseLight;
        gr.addColorStop(0, c + '66'); gr.addColorStop(1, c + '00');
        bctx.fillStyle = gr; bctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      bctx.fillStyle = 'rgba(255,255,255,0.045)';
      for (let i = 0; i < S; i += 92) bctx.fillRect(i, 0, 46, S);
      this._baseKey = bKey;
    }
    ctx.filter = 'none';
    ctx.drawImage(this._baseCan, 0, 0);
    // Paint the 60×60 cells onto a small 120×120 canvas, then composite once smoothly (1 upscale instead of 3,600 blur passes!)
    if (!this._cellCan) { this._cellCan = document.createElement('canvas'); this._cellCan.width = this._cellCan.height = GRID * 2; }
    const cctx = this._cellCan.getContext('2d');
    cctx.clearRect(0, 0, GRID * 2, GRID * 2);
    let hasPainted = false;
    for (let j = 0; j < GRID; j++) {
      const row = j * GRID;
      for (let i = 0; i < GRID; i++) {
        const v = g[row + i];
        if (!v || v === GROUND.water) continue;
        hasPainted = true;
        cctx.fillStyle = GROUND_COL[v];
        cctx.fillRect(i * 2, j * 2, 2, 2);
      }
    }
    if (hasPainted) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this._cellCan, 0, 0, S, S);
    }
    // detail on top: flowers, paving, stones
    let seed = 131;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const flCols = ['#d94f7c', '#e8c43a', '#f2f2f2', '#9a5bd6'];
    const step6 = cell / 6;
    for (let j = 0; j < GRID; j++) {
      const row = j * GRID, y = j * cell;
      for (let i = 0; i < GRID; i++) {
        const v = g[row + i];
        if (v < 2) continue;
        const x = i * cell;
        if (v === GROUND.flowers) {
          for (let k = 0; k < 40; k++) { ctx.fillStyle = flCols[(k + i + j) & 3]; ctx.fillRect(x + rnd() * cell, y + rnd() * cell, 2, 2); }
        } else if (v === GROUND.plaza) {
          ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1;
          ctx.beginPath();
          for (let k = 0; k <= 6; k++) {
            const o = k * step6;
            ctx.moveTo(x + o, y); ctx.lineTo(x + o, y + cell);
            ctx.moveTo(x, y + o); ctx.lineTo(x + cell, y + o);
          }
          ctx.stroke();
        } else if (v === GROUND.gravel || v === GROUND.sand) {
          ctx.fillStyle = 'rgba(0,0,0,0.13)';
          for (let k = 0; k < 45; k++) ctx.fillRect(x + rnd() * cell, y + rnd() * cell, 1.5, 1.5);
          ctx.fillStyle = 'rgba(255,255,255,0.12)';
          for (let k = 0; k < 45; k++) ctx.fillRect(x + rnd() * cell, y + rnd() * cell, 1.5, 1.5);
        }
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
    const gm = this.groundMat = new THREE.MeshStandardMaterial({ map: this.groundTex, roughness: 0.95, metalness: 0, side: THREE.FrontSide });
    gm.userData.ownMat = true;
    gm.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { detailMap: { value: groundDetail() }, bedCol: { value: new THREE.Color(GROUND_COL[GROUND.water]) } }, this.liveU);
      // (bed: how far under water each point of the ground is, 0 on land)
      sh.vertexShader = 'attribute float bed;\nvarying float vBed;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vBed = bed;');
      sh.fragmentShader = GRAIN + LIVE + 'uniform vec3 bedCol;\nvarying float vBed;\n' + sh.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 det = grain(vMapUv);
          diffuseColor.rgb = mix(diffuseColor.rgb, bedCol, clamp(vBed, 0.0, 1.0));
          vec2 br = live > 0.0 ? brushed(vec2(vMapUv.x, 1.0 - vMapUv.y)) : vec2(0.0);
          diffuseColor.rgb = mix(mix(diffuseColor.rgb, liveCol, br.x) * det, vec3(1.0), br.y * 0.75);`);
    };
    // the plot: 5×5 frustum-cullable tiles of height points (225 / 5 = 45 quads per tile)
    {
      const N = Math.round(PLOT / LAND) + 1, quads = N - 1, tq = quads / TILE_DIV, tv = tq + 1;
      const baseInd = new Uint16Array(tq * tq * 6);
      for (let j = 0, k = 0; j < tq; j++) for (let i = 0; i < tq; i++) {
        const a = j * tv + i, b = a + 1, c = a + tv, d = c + 1;
        baseInd[k++] = a; baseInd[k++] = c; baseInd[k++] = b; baseInd[k++] = b; baseInd[k++] = c; baseInd[k++] = d;
      }
      const indAttr = new THREE.BufferAttribute(baseInd, 1);
      this.plotTiles = [];
      for (let tj = 0; tj < TILE_DIV; tj++) for (let ti = 0; ti < TILE_DIV; ti++) {
        const i0 = ti * tq, j0 = tj * tq;
        const pos = new Float32Array(tv * tv * 3), nor = new Float32Array(tv * tv * 3), uv = new Float32Array(tv * tv * 2), bed = new Float32Array(tv * tv);
        for (let j = 0, v = 0; j < tv; j++) for (let i = 0; i < tv; i++, v++) {
          const x = (i0 + i) * LAND - HALF, z = (j0 + j) * LAND - HALF;
          pos[v * 3] = x; pos[v * 3 + 2] = z;
          nor[v * 3 + 1] = 1;
          uv[v * 2] = (x + HALF) / PLOT; uv[v * 2 + 1] = (HALF - z) / PLOT;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setAttribute('bed', new THREE.BufferAttribute(bed, 1));
        geo.setIndex(indAttr);
        const mesh = new THREE.Mesh(geo, gm);
        mesh.userData.own = true;
        mesh.userData.ownMat = (ti === 0 && tj === 0); // dispose shared groundMat once
        mesh.receiveShadow = true;
        this.layers.ground.add(mesh);
        this.plotTiles.push({ mesh, geo, i0, j0, tv });
      }
      this.plot = this.plotTiles[0].mesh;
      this.waterMesh = null;
    }
    // the land beyond the plot, and the sea where the city has one
    // (the plot's own grass, mirrored at its edge, so that no line shows where the plot ends)
    const small = document.createElement('canvas'); small.width = small.height = 512;
    { const x = small.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(this._baseCan, 0, 0, 512, 512); }
    const beyondTex = new THREE.CanvasTexture(small);
    beyondTex.colorSpace = THREE.SRGBColorSpace; beyondTex.wrapS = beyondTex.wrapT = THREE.MirroredRepeatWrapping; beyondTex.anisotropy = 8;
    const beyondMat = new THREE.MeshStandardMaterial({ map: beyondTex, roughness: 0.95, metalness: 0 });
    beyondMat.onBeforeCompile = (sh) => {
      sh.uniforms.detailMap = { value: groundDetail() };
      sh.fragmentShader = GRAIN + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= grain(vMapUv);');
    };
    const beyondGeo = new THREE.RingGeometry(PLOT * 0.7, 2600, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2);
    { const P = beyondGeo.attributes.position, U = beyondGeo.attributes.uv; for (let i = 0; i < P.count; i++) U.setXY(i, (P.getX(i) + HALF) / PLOT, (HALF - P.getZ(i)) / PLOT); }
    const beyond = new THREE.Mesh(beyondGeo, beyondMat);
    beyond.receiveShadow = true;
    beyond.position.y = -WATER_DROP - 0.2;
    beyond.userData.own = true; beyond.userData.ownMat = true;
    this.layers.ground.add(beyond);
    const w = this.city?.water;
    const sea = this.seaMat = this.seaMat || this.waterMat(false);
    // (the sea lies a finger under a lake's level, so where the two overlap at the shore only one shows)
    const seaRect = (x, z, sx, sz) => {
      const geo = new THREE.PlaneGeometry(sx, sz).rotateX(-Math.PI / 2);
      geo.setAttribute('depth', new THREE.Float32BufferAttribute([6, 6, 6, 6], 1));
      const m = new THREE.Mesh(geo, sea); m.position.set(x, -WATER_DROP - 0.06, z); m.userData.own = true; this.layers.ground.add(m);
    };
    const far = 2600, band = 7 * (PLOT / GRID);
    if (w === 'N') seaRect(0, -HALF - far / 2 + band, far * 2, far);
    if (w === 'S') seaRect(0, HALF + far / 2 - band, far * 2, far);
    if (w === 'W') seaRect(-HALF - far / 2 + band, 0, far, far * 2);
    if (w === 'E') seaRect(HALF + far / 2 - band, 0, far, far * 2);
    if (w === 'river') {
      // (from where the river leaves the plot at each side: newCircuit in circuit.js draws it)
      const at = (i) => (Math.round(GRID * 0.88 + Math.sin(i * 0.12) * 3) + 0.5) * (PLOT / GRID) - HALF, wide = 5 * (PLOT / GRID);
      seaRect(-HALF - far / 2, at(0), far, wide); seaRect(HALF + far / 2, at(GRID - 1), far, wide);
    }
    if (w === 'bay') seaRect(HALF + far / 2 - 150, HALF + far / 2 - 150, far, far);
    this.shapeGround();
  }

  // Give the plot its heights (this.terrain: the track's banks and cuttings, the lakes' beds) and lay
  // the water: each body of painted water a flat sheet at its own level.
  shapeGround() {
    const tiles = this.plotTiles, Tr = this.terrain;
    if (!tiles || !tiles.length) return;
    const N = Math.round(PLOT / LAND) + 1, H = Tr ? Tr.h : null, WL = Tr ? Tr.wl : null;
    for (let t = 0; t < tiles.length; t++) {
      const tile = tiles[t], { geo, i0, j0, tv } = tile;
      const pos = geo.attributes.position, nor = geo.attributes.normal, bed = geo.attributes.bed;
      const P = pos.array, Q = nor.array, B = bed.array;
      let minY = Infinity, maxY = -Infinity;
      for (let lj = 0, lv = 0; lj < tv; lj++) {
        const j = j0 + lj, rowN = j * N;
        const jMul = j > 0 && j < N - 1 ? 2 * LAND : LAND;
        for (let li = 0; li < tv; li++, lv++) {
          if (!H) { P[lv * 3 + 1] = 0; Q[lv * 3] = 0; Q[lv * 3 + 1] = 1; Q[lv * 3 + 2] = 0; B[lv] = 0; minY = 0; maxY = 0; continue; }
          const i = i0 + li, v = rowN + i, hv = H[v];
          P[lv * 3 + 1] = hv;
          if (hv < minY) minY = hv; if (hv > maxY) maxY = hv;
          B[lv] = WL[v] > -1e8 ? Math.min(1, Math.max(0, (WL[v] - hv + 0.35) / 1.1)) : 0;
          const dx = (H[i < N - 1 ? v + 1 : v] - H[i > 0 ? v - 1 : v]) / ((i > 0 && i < N - 1 ? 2 : 1) * LAND);
          const dz = (H[j < N - 1 ? v + N : v] - H[j > 0 ? v - N : v]) / jMul;
          const l = 1 / Math.sqrt(dx * dx + dz * dz + 1);
          Q[lv * 3] = -dx * l; Q[lv * 3 + 1] = l; Q[lv * 3 + 2] = -dz * l;
        }
      }
      pos.needsUpdate = true; nor.needsUpdate = true; bed.needsUpdate = true;
      const x0 = i0 * LAND - HALF, x1 = (i0 + tv - 1) * LAND - HALF;
      const z0 = j0 * LAND - HALF, z1 = (j0 + tv - 1) * LAND - HALF;
      const cx = (x0 + x1) * 0.5, cy = (minY + maxY) * 0.5, cz = (z0 + z1) * 0.5;
      const rad = Math.hypot((x1 - x0) * 0.5, (maxY - minY) * 0.5 + 1, (z1 - z0) * 0.5);
      if (!geo.boundingSphere) geo.boundingSphere = new THREE.Sphere();
      geo.boundingSphere.center.set(cx, cy, cz);
      geo.boundingSphere.radius = rad;
    }
    if (this.waterMesh) { this.layers.ground.remove(this.waterMesh); this.waterMesh.geometry.dispose(); this.waterMesh = null; }
    if (!Tr || !Tr.lakes.length) return;
    const wpos = [], wdeep = [], wind = [], at = new Map();
    // (each point of the sheet knows how deep the water under it is: the shallows are paler and clearer)
    const vert = (i, j, y) => {
      const key = j * N + i;
      let k = at.get(key);
      if (k === undefined) { k = wpos.length / 3; at.set(key, k); const x = i * LAND - HALF, z = j * LAND - HALF; wpos.push(x, y, z); wdeep.push(Math.max(0, y - Tr.h[key])); }
      return k;
    };
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const a = j * N + i, y = Math.max(Tr.wl[a], Tr.wl[a + 1], Tr.wl[a + N], Tr.wl[a + N + 1]);
      if (y < -1e8) continue;
      // (dry at all four corners: the shore's ground covers it anyway)
      if (Tr.h[a] > y && Tr.h[a + 1] > y && Tr.h[a + N] > y && Tr.h[a + N + 1] > y) continue;
      const p = vert(i, j, y), q = vert(i + 1, j, y), r = vert(i, j + 1, y), t = vert(i + 1, j + 1, y);
      wind.push(p, r, q, q, r, t);
    }
    if (!wind.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(wpos, 3));
    geo.setAttribute('depth', new THREE.Float32BufferAttribute(wdeep, 1));
    geo.setIndex(wind);
    geo.computeVertexNormals();
    if (!this.lakeMat) this.lakeMat = this.waterMat(true);
    const m = this.waterMesh = new THREE.Mesh(geo, this.lakeMat);
    m.receiveShadow = true; m.userData.own = true;
    this.layers.ground.add(m);
  }

  // Water, for the sea and for the lakes: flat, and alive. Its colour goes from pale and clear in the
  // shallows to deep blue; two sets of ripples cross each other, so no pattern is seen to slide by;
  // broad patches of lighter and darker water; a line of foam that comes and goes at the shore; and
  // under a lid of cloud it turns slate grey. (The recipe after nanoprix's sea, without its swell,
  // wakes and river mouths: this water only has to lie beside a race track.)
  waterMat(clear) {
    if (!this.waterU.ripples.value) this.waterU.ripples.value = waterNormal();
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.05, metalness: 0, transparent: clear });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.waterU, this.liveU);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float depth;\nvarying float vDeep;\nvarying vec3 vWat;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDeep = depth; vWat = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D ripples; uniform float time, cloud, rough, toy;
          varying float vDeep; varying vec3 vWat;
          ${LIVE}`)
        .replace('#include <map_fragment>', `
          float deep = smoothstep(0.0, 2.4, vDeep);
          vec3 wc = mix(vec3(0.075, 0.30, 0.33), vec3(0.012, 0.085, 0.17), deep);
          // (from high above, while building, it is seen straight down and mirrors no sky: a blue of its own)
          wc = mix(wc, mix(vec3(0.16, 0.56, 0.60), vec3(0.030, 0.26, 0.46), deep), toy);
          wc = mix(wc, vec3(0.085, 0.125, 0.145), (0.35 + 0.65 * deep) * cloud * (1.0 - 0.5 * toy));
          vec3 broad = texture2D(ripples, vWat.xz * 0.0031 + time * 0.0007).rgb;
          wc *= 0.78 + broad.r * 0.44;
          // the shore: foam in a broken line that breathes in and out
          vec3 fine = texture2D(ripples, vWat.xz * 0.19 + vec2(time * 0.011, -time * 0.008)).rgb;
          float lap = sin(vDeep * 13.0 - time * 1.1 + broad.g * 14.0);
          float foam = (1.0 - smoothstep(0.02, 0.5, vDeep)) * smoothstep(0.55, 0.95, fine.r * 0.75 + lap * 0.22 + (1.0 - smoothstep(0.0, 0.16, vDeep)) * 0.4);
          diffuseColor.rgb = mix(wc, vec3(0.9, 0.94, 0.95), foam * 0.85);
          ${clear ? 'diffuseColor.a = mix(mix(0.5, 0.94, smoothstep(0.0, 1.5, vDeep)), 1.0, foam);' : ''}
          if (live > 0.0) {
            // (land painted over water: the water is gone there at once. Water over water: its rim is seen)
            vec2 br = brushed(vWat.xz / ${PLOT.toFixed(1)} + 0.5);
            if (liveDry > 0.5 && br.x > 0.3) discard;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), br.y * 0.75);
          }`)
        .replace('#include <normal_fragment_maps>', `
          // (flat water: the ripples tilt its upward normal, two sets crossing)
          vec2 r1 = texture2D(ripples, vWat.xz * 0.023 + time * vec2(0.0042, 0.0026)).xy - 0.5;
          vec2 r2 = texture2D(ripples, vWat.xz * 0.061 - time * vec2(0.0061, -0.0038)).xy - 0.5;
          vec2 tilt = (r1 + r2 * 0.6) * 0.7 * rough;
          normal = normalize((viewMatrix * vec4(normalize(vec3(tilt.x, 1.0, tilt.y)), 0.0)).xyz);`);
    };
    return m;
  }

  // the ground's height at a plot point (what stands on the plot stands on this)
  heightAt(x, y) { return groundH(this.terrain, x, y); }

  // the brush over these cells of the ground (1: covered) with this type; strength: under 1 for what a press would do
  showBrush(cells, type, strength = 1) {
    const U = this.liveU, px = U.liveMap.value.image.data, n = GRID * 2;
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const v = cells[j * GRID + i] ? 255 : 0, k = (j * n + i) * 2;
      px[k] = px[k + 1] = px[k + n] = px[k + n + 1] = v;
    }
    U.liveMap.value.needsUpdate = true;
    U.liveCol.value.set(type === GROUND.water ? '#2a86ad' : type === GROUND.grass ? natural(this.biome.ground) : GROUND_COL[type]);
    U.liveDry.value = type === GROUND.water ? 0 : 1;
    U.live.value = strength; this.brushGoes = 0;
  }
  // (fade: the ground is painted now, and the light on it goes out)
  hideBrush(fade = false) { if (fade) this.brushGoes = this.liveU.live.value / 0.35; else { this.liveU.live.value = 0; this.brushGoes = 0; } }

  // repaint after the brush (cheap: the canvas only)
  repaintGround(decoded = null, sync = false) {
    if (!this.groundTex) return this.buildGround();
    this.groundCanvas(decoded);
    this.groundTex.needsUpdate = true;
    this.sig.ground = (sync && this.circuit) ? groundSig(this.circuit) : '';
  }

  // ---- the road --------------------------------------------------------------------------

  buildTrack() {
    this.clear('road');
    this.flagMeshes = this.flagMeshes.filter((f) => f.userData.prop);
    this.startLights = null;
    this._signMats = null;
    this._gantryBannerMat = null;
    const c = this.circuit;
    // the track and the ground it shapes, made together (the race makes them the same way)
    const land = landOf(c);
    const T = this.T = land.T;
    this.terrain = land.terrain;
    this.sig.track = trackSig(c);
    this.shadeAgain(true);
    this.shapeGround();
    this.settleProps();
    if (!T) { this.runs = []; this.standSig = null; this.buildStands(); this.buildCrowd(); return; }   // (no road: no tribunes, nobody watching)
    const L = this.layers.road;
    const ground = land.ground;
    const half = T.width / 2;

    // the ribbon: asphalt with its grain and edge lines (reuse roadMat across rebuilds), and worn into it
    // the rubber of the cars going round on the racing line (wearRoad)
    if (!this.roadMat) {
      const A = asphalt();
      this.roadMat = new THREE.MeshStandardMaterial({ map: A.map, normalMap: A.normalMap, roughnessMap: A.roughnessMap, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.7, 0.7), side: THREE.DoubleSide });
      this.roadU = { richRoad: { value: false }, roadW: { value: 14 }, roadWet: { value: 0 } };
      this.roadMat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, this.roadU);
        sh.vertexShader = 'varying vec2 vGround; attribute vec3 wear;\nvarying vec3 vWear;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWear = wear; vGround = position.xz;');
        sh.fragmentShader = WATER_FILM + 'varying vec2 vGround; uniform bool richRoad; uniform float roadW, roadWet;\nvarying vec3 vWear;\n' + sh.fragmentShader
          .replace('#include <map_fragment>', `#include <map_fragment>
            // vWear: where the line is across the road (0..1), how worn it is, how hard the cars brake there
            float rl = (vMapUv.x - vWear.x) * roadW, along = vMapUv.y * roadW;
            float fw = max(fwidth(rl), 0.01);
            // (not every car on the very same line: the band wanders a little, wider where it is worn more)
            float wob = (sin(along * 0.043) * 0.22 + sin(along * 0.117 + 1.3) * 0.1) * vWear.y;
            float band = 1.0 - smoothstep(0.35, 1.75 + fw, abs(rl + wob));
            float tk = abs(abs(rl + wob * 0.6) - 0.78);
            float tracks = (1.0 - smoothstep(0.12, 0.34 + fw, tk)) * (0.6 + 0.4 * sin(along * 0.21 + vMapUv.x * 9.0));
            // where they brake: black streaks of locked wheels along the two tracks, in patches
            float sw = 0.07 + fw;
            float skid = (1.0 - smoothstep(sw * 0.5, sw, abs(abs(rl + 0.3 * sin(along * 0.061)) - 0.8)))
                       + (1.0 - smoothstep(sw * 0.5, sw, abs(abs(rl - 0.22 * sin(along * 0.083 + 2.0)) - 0.66))) * 0.7;
            skid *= vWear.z * smoothstep(0.15, 0.55, sin(along * 0.029 + 0.9 * sin(along * 0.011))) * min(1.0, 0.12 / fw);
            float puddle = 0., grit = 0.;
            if (richRoad) {
              puddle = film(vGround,roadWet);
              grit = (texture2D(roughnessMap, vec2(.1+.8*fract(vMapUv.x*5.),vMapUv.y*5.)).g-.86)*.32 + .21*(filmNoise(vGround*.8)-.5);
              diffuseColor.rgb *= (1.+grit)*(1.-.36*puddle);
              skid *= 1.35;
            }
            float rub = vWear.y * (0.62 * band + 0.38 * tracks * band);
            diffuseColor.rgb *= max(0.2, 1.0 - 0.62 * clamp(rub, 0.0, 1.0) - 0.65 * clamp(skid, 0.0, 1.0));`)
          .replace('#include <normal_fragment_maps>', `vec3 smoothRoad = normal;
            #include <normal_fragment_maps>
            if (richRoad) normal = normalize(mix(normal, smoothRoad, .55 + roadWet*(.31+.13*puddle)));`)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor *= 1.0 - 0.35 * roadWet * clamp(rub, 0.0, 1.0); if (richRoad) roughnessFactor = mix(clamp(roughnessFactor+grit,.14,1.),.065,puddle);');   // (in the rain the line is the slippery, shiny part)
      };
    }
    this.roadU.roadW.value = T.width;
    {
      const road = this.roadMesh = ribbon(T, -half, half, ROAD_Y, this.roadMat, 1 / T.width);
      road.geometry.setAttribute('wear', new THREE.BufferAttribute(new Float32Array(road.geometry.attributes.position.count * 3), 3));
      L.add(road);
      // (the line takes a moment to work out: in the editor not on every rebuild of a drag, only once it stops)
      clearTimeout(this.wearT);
      if (T.line) this.wearRoad(); else this.wearT = setTimeout(() => this.wearRoad(), 700);
    }
    this.buildSlopes(L, T);
    // (a bridge's deck: a span over a crossing, or road over water)
    const deck = deckOf(this.terrain, T);
    // kerbs on corners (inside always, outside on the sharp ones) and the child's own — merged into 1 draw call
    const kerbMat = staticKerbMat();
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
    const kerbGrp = new THREE.Group();
    for (const side of [0, 1]) {
      let run = [];
      const flush = () => { if (run.length > 2) kerbGrp.add(ribbon(T, side ? half : -half - 1.8, side ? half + 1.8 : -half, ROAD_Y + 0.03, kerbMat, 1 / 3, run)); run = []; };
      for (let i = 0; i <= T.n; i++) { if (kerbOn[(i % T.n) * 2 + side] && (T.h[i % T.n] < 1 || deck[i % T.n])) run.push(i % T.n); else flush(); }
      flush();
    }
    if (kerbGrp.children.length) {
      const km = mergeByMaterial(kerbGrp);
      km.traverse((o) => { if (o.isMesh) { o.userData.own = true; o.userData.flat = true; } });
      kerbGrp.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      L.add(km);
    }
    // the start line, the grid boxes (1 InstancedMesh for all 12 grid slots)
    {
      const s = T.start;
      const line = new THREE.Mesh(new THREE.PlaneGeometry(T.width, 3).rotateX(-Math.PI / 2), staticChkMat());
      line.receiveShadow = true; line.userData.own = true; line.userData.flat = true;
      line.position.set(T.x[s], T.h[s] + ROAD_Y + 0.05, T.y[s]);
      line.rotation.y = -Math.atan2(T.ty[s], T.tx[s]) + Math.PI / 2;
      L.add(line);
      const gridGeo = new THREE.PlaneGeometry(0.4, 3.4).rotateX(-Math.PI / 2);
      const gridIm = new THREE.InstancedMesh(gridGeo, mat('#eeeeee', { roughness: 0.6 }), 12);
      gridIm.receiveShadow = true; gridIm.userData.own = true; gridIm.userData.flat = true;
      const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos3 = new THREE.Vector3(), one3 = new THREE.Vector3(1, 1, 1);
      for (let k = 0; k < 12; k++) {
        const g = gridSlot(T, k), p = pointAt(T, g.f, g.lat);
        pos3.set(p.x + p.tx * 2.4, p.h + ROAD_Y + 0.05, p.y + p.ty * 2.4);
        q4.setFromAxisAngle(up, -Math.atan2(p.ty, p.tx) + Math.PI / 2);
        gridIm.setMatrixAt(k, m4.compose(pos3, q4, one3));
      }
      gridIm.instanceMatrix.needsUpdate = true; gridIm.computeBoundingSphere();
      L.add(gridIm);
      this.buildStartGantry(L, T, s);
    }
    // bridges: pillars instanced into 1 draw call
    {
      const pillarList = [];
      for (let i = 0; i < T.n; i += 5) {
        const water = overLake(this.terrain, T.x[i], T.y[i]);
        if ((T.h[i] < 1.5 || !isSpan(T, i)) && !water) continue;
        for (const s of [-1, 1]) {
          const px = T.x[i] + T.nx[i] * s * (half - 0.5), pz = T.y[i] + T.ny[i] * s * (half - 0.5);
          // fast nearest check for road underneath
          const qn = nearest(T, px, pz);
          let onRoad = false;
          if (qn.d < half + 2 && T.h[qn.i] < T.h[i] - 3) onRoad = true;
          else if (T.crossings.length) {
            for (let j = 0; j < T.n && !onRoad; j++) onRoad = T.h[j] < T.h[i] - 3 && (T.x[j] - px) ** 2 + (T.y[j] - pz) ** 2 < (half + 2) ** 2;
          }
          if (onRoad) continue;
          const hh = T.h[i] + ROAD_Y - 0.45, foot = this.heightAt(px, pz) - 1;
          if (hh - foot < 0.3) continue;
          pillarList.push(px, foot, pz, hh - foot);
        }
      }
      if (pillarList.length) {
        const cnt = pillarList.length / 4;
        const pillarGeo = new THREE.CylinderGeometry(1.2, 1.4, 1, 8).translate(0, 0.5, 0);
        const pim = new THREE.InstancedMesh(pillarGeo, mat('#c9c9c9'), cnt);
        const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), pos3 = new THREE.Vector3(), scl3 = new THREE.Vector3();
        for (let k = 0; k < cnt; k++) {
          pos3.set(pillarList[k * 4], pillarList[k * 4 + 1], pillarList[k * 4 + 2]);
          scl3.set(1, pillarList[k * 4 + 3], 1);
          pim.setMatrixAt(k, m4.compose(pos3, q4, scl3));
        }
        pim.instanceMatrix.needsUpdate = true; pim.computeBoundingSphere();
        pim.userData.own = true;
        L.add(pim);
      }
    }
    const railIdx = [];
    for (let i = 0; i < T.n; i++) if (deck[i]) railIdx.push(i);
    if (railIdx.length) {
      const concrete = mat('#b9bcc0', { side: THREE.DoubleSide, roughness: 0.9 }), railMat = mat('#e0e0e0', { side: THREE.DoubleSide });
      for (const s of [-1, 1]) {
        const a = s * half, b = s * (half + RAIL), c = s * (half + RAIL - PARAPET);
        L.add(ribbon(T, Math.min(a, b), Math.max(a, b), ROAD_Y - 0.01, concrete, 1, railIdx));
        L.add(ribbon(T, Math.min(a, b), Math.max(a, b), ROAD_Y - 0.02, concrete, 1, railIdx, true));
        L.add(ribbon(T, Math.min(b, c), Math.max(b, c), ROAD_Y + 1.0, railMat, 1, railIdx, true));
      }
    }
    // the pit lane, its wall and the garages
    this.buildPits(L, T);
    // barriers and catch fences on the outside of the corners, arrow boards on the sharp ones
    this.runs = this.buildBarriers(L, T, ground);
    this.buildChevrons(L, T, this.runs);
    this.standSig = null; this.buildStands(ground);
    this.buildCrowd();
    // Overtake / DRS activation lines
    if (c.rules.overtake !== 'none') {
      const isDrs = c.rules.overtake === 'drs';
      const zCol = isDrs ? '#22c55e' : '#ff5fd8';
      const zSignMat = staticSignMat(isDrs ? 'DRS' : '⚡ OVERTAKE', zCol, '#ffffff');
      for (const zi of zonesOf(c, T)) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(T.width, 1.2).rotateX(-Math.PI / 2), basic(zCol));
        m.userData.own = true; m.userData.flat = true;
        m.position.set(T.x[zi], T.h[zi] + ROAD_Y + 0.06, T.y[zi]);
        m.rotation.y = -Math.atan2(T.ty[zi], T.tx[zi]) + Math.PI / 2;
        L.add(m);
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, 2.4), zSignMat);
        sign.userData.own = true;
        const out = -Math.sign(T.k[zi] || 1);
        sign.position.set(T.x[zi] + T.nx[zi] * out * (half + 5), T.h[zi] + 3.5, T.y[zi] + T.ny[zi] * out * (half + 5));
        sign.rotation.y = -Math.atan2(T.ty[zi], T.tx[zi]) + Math.PI / 2;
        L.add(sign, box(0.3, 2.3, 0.3, '#666', sign.position.x, T.h[zi], sign.position.z));
      }
    }
    // the child's own straight-mode zones
    if (c.rules.overtake === 'overtake') {
      const green = basic('#22d3ee', { side: THREE.DoubleSide });
      const sSignMat = staticSignMat('S MODE', '#22d3ee', '#062a30');
      for (const z of c.szones || []) {
        const a = wrap(T, Math.round(z.u * T.n)), len = Math.min(T.n - 1, Math.round((z.len || 150) / STEP));
        const idx = Array.from({ length: len + 1 }, (_, k) => wrap(T, a + k));
        for (const s of [-1, 1]) L.add(ribbon(T, s * (half - 1.3) - 0.25, s * (half - 1.3) + 0.25, ROAD_Y + 0.05, green, 1, idx));
        for (const [zi, w] of [[a, 1.2], [idx[len], 0.5]]) {
          const m = new THREE.Mesh(new THREE.PlaneGeometry(T.width, w).rotateX(-Math.PI / 2), green);
          m.userData.own = true; m.userData.flat = true;
          m.position.set(T.x[zi], T.h[zi] + ROAD_Y + 0.06, T.y[zi]);
          m.rotation.y = -Math.atan2(T.ty[zi], T.tx[zi]) + Math.PI / 2;
          L.add(m);
        }
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, 2.4), sSignMat);
        sign.userData.own = true;
        const out = Math.sign(T.k[a] || 1);
        sign.position.set(T.x[a] + T.nx[a] * out * (half + 5), T.h[a] + 3.5, T.y[a] + T.ny[a] * out * (half + 5));
        sign.rotation.y = -Math.atan2(T.ty[a], T.tx[a]) + Math.PI / 2;
        L.add(sign, box(0.3, 2.3, 0.3, '#666', sign.position.x, T.h[a], sign.position.z));
      }
    }
    // the child's bridges over the track, with the sponsor's banner (1 shared material)
    if (c.gantries.length) {
      const bannerMat = new THREE.MeshBasicMaterial({ map: bannerTex(c.sponsor, c.name), side: THREE.DoubleSide });
      this._gantryBannerMat = bannerMat;
      c.gantries.forEach((gt, gi) => {
        const i = wrap(T, Math.round(gt.u * T.n));
        const g = new THREE.Group();
        g.add(box(2, 9, 2, '#c9c9c9', 0, 0, half + 2), box(2, 9, 2, '#c9c9c9', 0, 0, -half - 2));
        g.add(box(3, 3, T.width + 6, '#d9dde3', 0, 9, 0));
        for (const [si, sx] of [-1.55, 1.55].entries()) {
          const b = new THREE.Mesh(new THREE.PlaneGeometry(T.width + 6, 2.6), bannerMat);
          b.userData.own = true; b.userData.ownMat = (gi === 0 && si === 0);
          b.position.set(sx, 10.5, 0); b.rotation.y = Math.PI / 2;
          g.add(b);
        }
        g.position.set(T.x[i], T.h[i], T.y[i]);
        g.rotation.y = -Math.atan2(T.ty[i], T.tx[i]);
        L.add(g);
      });
    }
    // marshal posts along the outside, every ~300 m
    for (let d = 150; d < T.length - 100; d += 300) {
      const i = wrap(T, T.start + Math.round(d / STEP));
      if (T.h[i] > 1) continue;
      const out = T.k[i] > 0 ? -1 : 1;
      const x = T.x[i] + T.nx[i] * out * (half + 9), y = T.y[i] + T.ny[i] * out * (half + 9);
      if (groundAt(ground, x, y) === GROUND.water) continue;
      const m = propModel({ t: 'marshal', x, y, r: -Math.atan2(T.ty[i], T.tx[i]) + (out > 0 ? Math.PI : 0), s: 1 }, this.city?.biome);
      m.position.y += this.heightAt(x, y);
      m.userData.trackI = i;
      L.add(m);
      m.traverse((o) => { if (o.userData.flag) { o.userData.trackI = i; this.flagMeshes.push(o); } });
    }
    // the circuit's name on a big sign near the start
    {
      const s = wrap(T, T.start + 12);
      const side = -T.pit.side;
      const sign = new THREE.Group();
      const boardMat = new THREE.MeshBasicMaterial({ map: textTex((c.name || '').toUpperCase() || '🏁', { w: 1024, h: 256, bg: '#1b1b2f', fg: '#ffffff', font: '900 150px system-ui, sans-serif' }), side: THREE.DoubleSide });
      const board = new THREE.Mesh(new THREE.PlaneGeometry(26, 6.5), boardMat);
      board.userData.own = true; board.userData.ownMat = true;
      board.position.y = 9;
      const logoMat = new THREE.MeshBasicMaterial({ map: logoTex(c.sponsor), transparent: true, side: THREE.DoubleSide });
      const logo = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), logoMat);
      logo.userData.own = true; logo.userData.ownMat = true;
      logo.position.set(-17, 9, 0.1);
      this._signMats = { board: boardMat, logo: logoMat };
      sign.add(board, logo, box(0.8, 6, 0.8, '#666', -10, 0, 0), box(0.8, 6, 0.8, '#666', 10, 0, 0));
      sign.position.set(T.x[s] + T.nx[s] * side * (half + 14), T.h[s], T.y[s] + T.ny[s] * side * (half + 14));
      sign.rotation.y = -Math.atan2(T.ty[s], T.tx[s]) + (side > 0 ? Math.PI : 0);
      L.add(sign);
    }
    mergeStill(L, new Set((this.pitBays || []).map((b) => b.shutter)));
    this.markShadows('road');
  }

  // The rubber the cars leave on the road: a dark band along the racing line (line.js), darker where it bends
  // and where they brake, and there the black streaks of locked wheels. Into the road's own vertices: no
  // more to draw.
  wearRoad() {
    const T = this.T, road = this.roadMesh, a = road?.geometry.attributes.wear;
    if (!T || !road.parent || !a || a.count !== (T.n + 1) * 2) return;
    const L = racingLine(T), v = speedProfile(T).ideal, n = T.n, raw = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      raw[i * 2] = Math.min(1, Math.max(0, (v[i] - v[(i + 3) % n]) / 4));           // (slowing over the next 12 m)
      raw[i * 2 + 1] = Math.min(1, Math.abs(L.k[i]) * v[i] * v[i] / 28);             // (pushed sideways)
    }
    for (let k = 0; k <= n; k++) {
      const i = k % n;
      let b = 0, c = 0;
      for (let o = -3; o <= 3; o++) { const j = wrap(T, i + o); b += raw[j * 2]; c += raw[j * 2 + 1]; }
      b /= 7; c /= 7;
      const u = (L.lat[i] + T.width / 2) / T.width, w = 0.42 + 0.58 * Math.max(b, c);
      a.setXYZ(k * 2, u, w, b); a.setXYZ(k * 2 + 1, u, w, b);
    }
    a.needsUpdate = true;
    this.buildBrakeBoards(T, v);
  }

  // Before each corner the cars must brake hard for, boards on the outside 150, 100 and 50 m before it
  // (where the braking ends, by the speed profile v), on the straight that leads to it: not on a bridge,
  // in the water, by the pit lane, another piece of road, or something the child put there. One mesh.
  buildBrakeBoards(T, v) {
    if (this.brakeBoards) { this.brakeBoards.removeFromParent(); this.brakeBoards.geometry.dispose(); this.brakeBoards = null; }
    const n = T.n, half = T.width / 2, lat = half + 5.5, ground = this.ground, props = this.circuit.props || [];
    const pr = pitRange(T), inPit = new Uint8Array(n), endPit = wrap(T, pr.exit + 8);
    for (let i = wrap(T, pr.entry - 8), k = 0; k < n; i = wrap(T, i + 1), k++) { inPit[i] = 1; if (i === endPit) break; }
    const drs = this.circuit.rules?.overtake !== 'none' ? zonesOf(this.circuit, T) : [];
    const at = (i) => v[wrap(T, i)];
    const pos = [], uv = [], ind = [];
    const quad = (P, r, w, y0, y1, cell) => {
      const b = pos.length / 3, u0 = cell * 0.25, u1 = u0 + 0.25;
      pos.push(P[0] - r[0] * w, y0, P[2] - r[2] * w, P[0] + r[0] * w, y0, P[2] + r[2] * w, P[0] + r[0] * w, y1, P[2] + r[2] * w, P[0] - r[0] * w, y1, P[2] - r[2] * w);
      uv.push(u0, 0, u1, 0, u1, 1, u0, 1);
      ind.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    for (let c = 0; c < n; c++) {
      // a corner: the slowest point of a stretch of braking that takes off 12 m/s or more
      if (!(at(c) < at(c - 1) && at(c) <= at(c + 1))) continue;
      let top = c;
      for (let k = 0; k < n && at(top - 1) > at(top); k++) top--;
      if (at(top) - at(c) < 12) continue;
      let t = c;
      while (t > top && at(t - 1) < at(c) + 0.15 * (at(top) - at(c))) t--;       // (where the braking ends)
      const ci = wrap(T, c), side = L_SIGN(T, ci);
      [150, 100, 50].forEach((d, cell) => {
        const j = t - Math.round(d / STEP), i = wrap(T, j);
        // (on the straight before it: no other corner between the board and this one)
        for (let k = j; k < top; k++) if (Math.abs(T.k[wrap(T, k)]) > 1 / 120) return;
        if (Math.abs(T.k[i]) > 1 / 150 || T.h[i] > 0.4 || (inPit[i] && side === T.pit.side)) return;
        if (drs.some((z) => Math.abs(wrap(T, z - i + n / 2) - n / 2) < 4)) return;
        const x = T.x[i] + T.nx[i] * side * lat, z = T.y[i] + T.ny[i] * side * lat;
        if (Math.abs(x) > HALF - 3 || Math.abs(z) > HALF - 3 || groundAt(ground, x, z) === GROUND.water) return;
        if (nearest(T, x, z).d < lat - 1.5) return;
        for (const p of props) { const r = footprint(p) + 2, px = p.t === 'wall' ? (p.x + (p.x2 ?? p.x)) / 2 : p.x, py = p.t === 'wall' ? (p.y + (p.y2 ?? p.y)) / 2 : p.y; if ((px - x) ** 2 + (py - z) ** 2 < r * r) return; }
        // facing the cars that come: its number towards them, its back the other way, on one post
        const y = this.heightAt(x, z), f = [T.tx[i], 0, T.ty[i]], r = [-T.ty[i], 0, T.tx[i]];
        quad([x - f[0] * 0.04, 0, z - f[2] * 0.04], r, 0.8, y + 0.95, y + 2.55, cell);
        quad([x + f[0] * 0.04, 0, z + f[2] * 0.04], [-r[0], 0, -r[2]], 0.8, y + 0.95, y + 2.55, 3);
        quad([x, 0, z], r, 0.07, y, y + 0.97, 3); quad([x, 0, z], f, 0.07, y, y + 0.97, 3);
      });
    }
    if (!ind.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(ind); g.computeVertexNormals();
    const tex = brakeTex();
    if (!this.brakeMat) this.brakeMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', side: THREE.DoubleSide, roughness: 0.6 });
    this.brakeMat.emissiveIntensity = 0.5 * (this.air ? this.air.lamps : 0);
    const mesh = this.brakeBoards = new THREE.Mesh(g, this.brakeMat);
    mesh.userData.own = true; mesh.castShadow = true; mesh.receiveShadow = true;
    this.layers.road.add(mesh);
  }

  // Lightweight update for circuit name / sponsor changes without rebuilding road/terrain/barriers/pits
  updateTrackSign() {
    const c = this.circuit;
    if (!c) return;
    if (this._signMats) {
      const { board, logo } = this._signMats;
      if (board.map) board.map.dispose();
      board.map = textTex((c.name || '').toUpperCase() || '🏁', { w: 1024, h: 256, bg: '#1b1b2f', fg: '#ffffff', font: '900 150px system-ui, sans-serif' });
      board.needsUpdate = true;
      if (logo.map) logo.map.dispose();
      logo.map = logoTex(c.sponsor);
      logo.needsUpdate = true;
    }
    if (this._gantryBannerMat) {
      if (this._gantryBannerMat.map) this._gantryBannerMat.map.dispose();
      this._gantryBannerMat.map = bannerTex(c.sponsor, c.name);
      this._gantryBannerMat.needsUpdate = true;
    }
    this.sig.track = trackSig(c);
  }

  buildStartGantry(L, T, s) {
    const g = new THREE.Group();
    const half = T.width / 2;
    g.add(box(1.5, 9, 1.5, '#3b3f4a', 0, 0, half + 1.5), box(1.5, 9, 1.5, '#3b3f4a', 0, 0, -half - 1.5), box(1.6, 2.6, T.width + 4, '#1b1b2f', 0, 8, 0));
    const lights = [];
    const bulbGeo = new THREE.SphereGeometry(0.55, 10, 8);
    const colMats = [];
    for (let k = 0; k < 5; k++) {
      const bm = new THREE.MeshBasicMaterial({ color: '#331111' });
      colMats.push(bm);
      const z = -4 + k * 2;
      for (const [xi, x] of [-0.85, 0.85].entries()) {
        const m = new THREE.Mesh(bulbGeo, bm);
        m.userData.own = (k === 0 && xi === 0); m.userData.ownMat = (xi === 0); m.userData.flat = true;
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

  buildBarriers(L, T, ground = null) {
    const runs = barrierRuns(this.circuit, T, ground);
    if (!runs.length) return runs;
    const bm = new THREE.MeshStandardMaterial({ map: barrier(), roughness: 0.6 });
    const fm = new THREE.MeshStandardMaterial({ map: fence(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 });
    const posts = [];
    const bpos = [], buv = [], bind = [], fpos = [], fuv = [], find = [];
    for (const r of runs) {
      let v = 0;
      r.idx.forEach((i, k) => {
        const s = r.side, h = T.h[i];
        const at = (lat, y) => [T.x[i] + T.nx[i] * s * lat, h + y, T.y[i] + T.ny[i] * s * lat];
        // the block: a face towards the road, a top, a back
        const b0 = bpos.length / 3;
        bpos.push(...at(r.off - 0.45, 0), ...at(r.off - 0.45, 1.05), ...at(r.off + 0.45, 1.05), ...at(r.off + 0.45, 0));
        buv.push(v, 0, v, 1, v, 1, v, 0);
        if (k) { const p = b0 - 4; for (const [a, c] of [[0, 1], [1, 2], [2, 3]]) bind.push(p + a, b0 + a, p + c, p + c, b0 + a, b0 + c); }
        const f0 = fpos.length / 3;
        fpos.push(...at(r.off + 0.5, 1.05), ...at(r.off + 0.5, 4.2));
        fuv.push(v * 4, 0, v * 4, 3.2);
        if (k) { const p = f0 - 2; find.push(p, f0, p + 1, p + 1, f0, f0 + 1); }
        if (k % 2 === 0) posts.push(at(r.off + 0.55, 0));
        v += STEP / 4;
      });
    }
    const mk = (pos, uv, ind, m, flat = false) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(ind); g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, m); mesh.userData.own = true; mesh.userData.ownMat = true; mesh.userData.flat = flat;
      return mesh;
    };
    const blocks = mk(bpos, buv, bind, bm, false); blocks.material.side = THREE.DoubleSide;
    // Catch fence wire mesh is transparent/alpha-tested: skip shadow casting to avoid expensive alpha-tested depth pass
    L.add(blocks, mk(fpos, fuv, find, fm, true));
    const pg = new THREE.CylinderGeometry(0.06, 0.06, 4.4, 6).translate(0, 2.2, 0);
    const pi = new THREE.InstancedMesh(pg, mat('#7b828c', { metalness: 0.7, roughness: 0.4 }), posts.length);
    const m4 = new THREE.Matrix4();
    posts.forEach((p, k) => pi.setMatrixAt(k, m4.makeTranslation(p[0], p[1], p[2])));
    pi.userData.own = true;
    L.add(pi);
    return runs;
  }

  // Arrow boards on the fence round the outside of a sharp bend: red arrows on white, pointing the
  // way the road goes, one every 16 m from a little before the bend to its end. (All of them one mesh.)
  buildChevrons(L, T, runs) {
    this.chevMat = null;
    const pos = [], uv = [], ind = [];
    for (const r of runs) {
      let sharp = 0;
      for (const i of r.idx) sharp = Math.max(sharp, Math.abs(T.k[i]));
      if (sharp < 1 / 75) continue;
      r.idx.forEach((i, k) => {
        if (k % 4 !== 2) return;
        // (where the bend itself is, and the 40 m before it)
        let bend = false;
        for (let o = 0; o <= 10 && !bend; o++) bend = Math.abs(T.k[(i + o) % T.n]) > 1 / 110;
        if (!bend) return;
        const lat = r.side * (r.off + 0.42), x = T.x[i] + T.nx[i] * lat, z = T.y[i] + T.ny[i] * lat, y = T.h[i], b = pos.length / 3;
        for (const [a, h, u, v] of [[-1.9, 1.5, 0, 0], [1.9, 1.5, 1, 0], [1.9, 2.75, 1, 1], [-1.9, 2.75, 0, 1]]) { pos.push(x + T.tx[i] * a, y + h, z + T.ty[i] * a); uv.push(u, v); }
        ind.push(b, b + 1, b + 2, b, b + 2, b + 3);
      });
    }
    if (!ind.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(ind); g.computeVertexNormals();
    const tex = staticChevTex();
    const m = this.chevMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.6 * (this.air ? this.air.lamps : 0), side: THREE.DoubleSide, roughness: 0.6 });
    const mesh = new THREE.Mesh(g, m);
    mesh.userData.own = true; mesh.userData.ownMat = true; mesh.userData.flat = true;
    L.add(mesh);
  }

  // the spectators (crowd.js): only while racing
  // The tribunes (sim.js: standsOf): steps of concrete with painted risers, a wall in front, a rail behind;
  // the one on the start straight under a roof. Built again when the road or what stands on the plot changes.
  buildStands(ground = null) {
    const T = this.T, stands = T ? standsOf(this.circuit, T, this.terrain, this.runs, ground) : [];
    const sig = JSON.stringify(stands.map((s) => [s.side, s.lat, s.rows, s.idx[0], s.idx.length]));
    if (sig === this.standSig) return false;
    this.standSig = sig; this.stands = stands;
    this.clear('stands');
    if (!stands.length) return true;
    const pos = [], col = [], C = new THREE.Color();
    const quad = (a, b, c, d, hex) => { C.set(hex); for (const p of [a, b, c, a, c, d]) { pos.push(p[0], p[1], p[2]); col.push(C.r, C.g, C.b); } };
    const PAINT = ['#d8443c', '#2f6fd8', '#e8b62c', '#2fa866'];
    stands.forEach((s, n) => {
      const paint = PAINT[(n + (T.n % 4)) % 4], top = STAND.wall + s.rows * STAND.rise, back = s.lat + s.rows * STAND.depth;
      const P = (k, lat, y) => { const i = s.idx[k]; return [T.x[i] + T.nx[i] * s.side * lat, s.base[k] + y, T.y[i] + T.ny[i] * s.side * lat]; };
      // its outline, from the foot of the front wall over the steps to the foot of the back: [lat, height, colour of the face that ends here]
      const line = [[s.lat - 0.25, -1.2, null], [s.lat - 0.25, STAND.wall + 0.35, paint], [s.lat, STAND.wall + 0.35, '#e6e8ec'], [s.lat, STAND.wall, '#aeb3ba']];
      for (let r = 0; r < s.rows; r++) { line.push([s.lat + (r + 1) * STAND.depth, STAND.wall + r * STAND.rise, r % 2 ? '#cdd1d7' : '#c2c6cd']); line.push([s.lat + (r + 1) * STAND.depth, STAND.wall + (r + 1) * STAND.rise + (r === s.rows - 1 ? STAND.rail : 0), r === s.rows - 1 ? paint : '#9aa0a8']); }
      line.push([back + 0.3, top + STAND.rail, '#e6e8ec'], [back + 0.3, -1.2, '#b4b9c0']);
      for (let k = 1; k < s.idx.length; k++) for (let q = 1; q < line.length; q++) {
        const a = line[q - 1], b = line[q];
        quad(P(k - 1, a[0], a[1]), P(k, a[0], a[1]), P(k, b[0], b[1]), P(k - 1, b[0], b[1]), b[2]);
      }
      // the two ends, closed
      for (const k of [0, s.idx.length - 1]) for (let q = 1; q < line.length; q++) {
        const a = line[q - 1], b = line[q];
        if (b[0] === a[0]) continue;
        quad(P(k, a[0], a[1]), P(k, b[0], b[1]), P(k, b[0], -1.2), P(k, a[0], -1.2), '#b4b9c0');
      }
      if (s.roof) {
        // a roof over the upper rows, on posts at the back
        const ry = top + 4.2, r0 = s.lat + STAND.depth * 1.2, r1 = back + 0.9;
        for (let k = 1; k < s.idx.length; k++) {
          quad(P(k - 1, r0, ry + 0.9), P(k, r0, ry + 0.9), P(k, r1, ry), P(k - 1, r1, ry), '#f1f2f4');
          quad(P(k - 1, r0, ry + 0.5), P(k, r0, ry + 0.5), P(k, r0, ry + 0.9), P(k - 1, r0, ry + 0.9), paint);
        }
        for (let k = 0; k < s.idx.length; k += 3) {
          const i = s.idx[k], w = 0.22, tx = T.tx[i] * w, tz = T.ty[i] * w, a = P(k, back + 0.3, 0), b = P(k, back + 0.3, ry + 0.1);
          quad([a[0] - tx, a[1], a[2] - tz], [a[0] + tx, a[1], a[2] + tz], [b[0] + tx, b[1], b[2] + tz], [b[0] - tx, b[1], b[2] - tz], '#8d939c');
          const nx = T.nx[i] * w, nz = T.ny[i] * w;
          quad([a[0] - nx, a[1], a[2] - nz], [a[0] + nx, a[1], a[2] + nz], [b[0] + nx, b[1], b[2] + nz], [b[0] - nx, b[1], b[2] - nz], '#8d939c');
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }));
    m.userData.own = true; m.userData.ownMat = true;
    m.castShadow = true; m.receiveShadow = true;
    this.layers.stands.add(m);
    return true;
  }

  buildCrowd() {
    const L = this.layers.crowd;
    for (const c of L.children) c.userData.dispose?.();
    L.clear();
    this.crowd = null;
    if (this.look !== 'race' || !this.T || !this.quality.crowd) return;
    const list = crowdSpots(this.circuit, this.T, this.terrain, this.runs || [], this.quality.crowd, this.stands || []);
    if (!list.length) return;
    L.add(this.crowd = crowdMeshes(list));
    // (their shadows are as many triangles again: only where there is plenty to spare)
    const cast = this.quality.shadows >= 2048;
    this.crowd.traverse((o) => { if (o.isMesh) o.castShadow = cast; });
  }

  // The verge: from each edge of the road, the shoulder at the road's own height and then down (or
  // up) to meet the ground, in the ground's own material so the two read as one surface. The ground
  // itself lies a little under the road (terrain.js), so this is what closes the gap at its edge;
  // where the ground falls away below a raised road (a cutting beside a lower road) it is the slope
  // that holds the road up. A bridge has none, nor a road over water.
  buildSlopes(L, T) {
    if (!this.groundMat) return;
    const half = T.width / 2, pos = [], uv = [], ind = [], COLS = 3;
    for (const side of [-1, 1]) {
      let prev = false;
      for (let k = 0; k <= T.n; k++) {
        const i = k % T.n, edge = surfaceH(T, i, side * half);
        const at = (lat) => [T.x[i] + T.nx[i] * side * lat, T.y[i] + T.ny[i] * side * lat];
        const [wx, wz] = at(half + 1.5);
        if (isSpan(T, i) || waterAt(this.terrain, wx, wz) !== null) { prev = false; continue; }
        const [ox, oz] = at(half + SHOULDER + 2.5), [sx, sz] = at(half + SHOULDER);
        // (the shoulder no higher than the ground there, if that has been cut away below the road)
        const sh = Math.min(edge + 0.04, Math.max(this.heightAt(sx, sz) + 0.04, edge - 0.6));
        for (const [lat, y] of [[half, edge + ROAD_Y - 0.02], [half + SHOULDER, sh], [half + SHOULDER + 2.5, this.heightAt(ox, oz) - 0.12]]) {
          const [x, z] = at(lat);
          pos.push(x, y, z);
          uv.push((x + HALF) / PLOT, (HALF - z) / PLOT);
        }
        const v = pos.length / 3 - COLS;
        if (prev) {
          if (side > 0) for (let c = 0; c < COLS - 1; c++) ind.push(v - COLS + c, v - COLS + c + 1, v + c, v - COLS + c + 1, v + c + 1, v + c);
          else for (let c = 0; c < COLS - 1; c++) ind.push(v - COLS + c, v + c, v - COLS + c + 1, v - COLS + c + 1, v + c, v + c + 1);
        }
        prev = true;
      }
    }
    if (!ind.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(ind);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, this.groundMat);
    m.receiveShadow = true;
    m.userData.flat = true; m.userData.own = true;
    L.add(m);
  }

  // The pits: the fast lane with its way in and out, beside it the working lane with a marked box for each
  // garage, and the pit building: open garages (tools, tyres, screens, lamps) under a floor of glass and a
  // roof, a board over each door. (track.js: PITS and pitBays say where; the race stops each car in its box
  // and pitcrew.js puts its crew there.)
  buildPits(L, T) {
    const pr = pitRange(T), side = T.pit.side, off = T.pit.offset, half = T.width / 2;
    const idx = [];
    for (let i = pr.entry, n = 0; n < T.n; i = wrap(T, i + 1), n++) { idx.push(i); if (i === pr.exit) break; }
    this.pitBays = []; this.pitIdx = idx;
    if (idx.length < 10) return;
    const len = idx.length, ramp = Math.round(PITS.ramp / STEP), bays = pitBays(T), M = pitMats();
    const latAt = (k) => (k < ramp ? T.width * 0.2 + (off - T.width * 0.2) * (k / ramp) : k > len - 1 - ramp ? off - (off - T.width * 0.2) * ((k - (len - 1 - ramp)) / ramp) : off);
    // a band along the lane from sample k0 to k1 of it, between two edges: each (k) → [metres from the road's middle, height]
    const band = (k0, k1, fa, fb, material, flat = false) => {
      const pos = [], uv = [], ind = [];
      for (let k = k0; k <= k1; k++) {
        const i = idx[k], A = fa(k), B = fb(k), w = Math.hypot(B[0] - A[0], B[1] - A[1]);
        pos.push(T.x[i] + T.nx[i] * side * A[0], T.h[i] + A[1], T.y[i] + T.ny[i] * side * A[0], T.x[i] + T.nx[i] * side * B[0], T.h[i] + B[1], T.y[i] + T.ny[i] * side * B[0]);
        uv.push(0, k * 0.5, w / 8, k * 0.5);
        if (k > k0) { const a = (k - 1 - k0) * 2; ind.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(ind);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, material);
      m.userData.own = true; m.userData.flat = flat;
      L.add(m);
      return m;
    };
    const at = (lat, y) => () => [lat, y];
    // the fast lane, all the way; lines along both its edges
    band(0, len - 1, (k) => [latAt(k) - PITS.lane, ROAD_Y - 0.02], (k) => [latAt(k) + PITS.lane, ROAD_Y - 0.02], M.lane, true);
    for (const s of [-1, 1]) band(2, len - 3, (k) => [latAt(k) + s * (PITS.lane - 0.35), ROAD_Y], (k) => [latAt(k) + s * (PITS.lane - 0.2), ROAD_Y], M.paint, true);
    // the pit wall between the track and the lane, and the ground from it to the lane
    const w0 = ramp + 2, w1 = len - ramp - 3;
    if (w1 - w0 > 1) {
      L.add(ribbon(T, side > 0 ? half + 2.2 : -half - 3, side > 0 ? half + 3 : -half - 2.2, ROAD_Y + 1.1, mat('#f4f4f4', { side: THREE.DoubleSide }), 1, idx.slice(w0, w1 + 1), true));
      band(w0, w1, at(half + 3, ROAD_Y - 0.03), at(off - PITS.lane, ROAD_Y - 0.03), M.apron, true);
    }
    if (!bays.length) return;
    // the working lane and the building, as long as the garages
    const k0 = bays[0].k, k1 = bays[bays.length - 1].k + PITS.bay, F = off + PITS.front, B = F + PITS.depth, H = PITS.height, TOP = 8.1;
    band(Math.max(0, k0 - 1), Math.min(len - 1, k1 + 1), at(off + PITS.lane, ROAD_Y - 0.03), at(F, ROAD_Y - 0.03), M.apron, true);
    band(k0, k1, at(F, ROAD_Y - 0.01), at(B, ROAD_Y - 0.01), M.floor, true);
    band(k0, k1, at(B - 0.06, 0), at(B - 0.06, H), M.inside);
    band(k0, k1, at(F + 0.3, H), at(B, H), M.ceiling);
    band(k0, k1, at(F, 3.6), at(F, 5.9), M.shell);               // (over the doors: the boards hang on it)
    band(k0, k1, at(F, 5.9), at(F, 7.45), M.glass);
    band(k0, k1, at(F, 7.45), at(F, TOP), M.shell);
    band(k0, k1, at(F - 1.5, 5.42), at(F, 5.5), M.trim);         // (a canopy over the doors)
    band(k0, k1, at(F - 1.5, 5.3), at(F - 1.5, 5.42), M.trim);
    band(k0, k1, at(F - 0.5, TOP), at(B + 0.3, TOP), M.roof);
    band(k0, k1, at(F - 0.5, TOP - 0.25), at(F - 0.5, TOP), M.trim);
    band(k0, k1, at(B, -2.5), at(B, TOP), M.shell);
    // its two ends, and the walls between the garages
    const cross = (k, a, b, y0, y1, material) => {
      const i = idx[k], P = (lat, y) => [T.x[i] + T.nx[i] * side * lat, T.h[i] + y, T.y[i] + T.ny[i] * side * lat];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([...P(a, y0), ...P(b, y0), ...P(a, y1), ...P(b, y1)], 3));
      geo.setIndex([0, 1, 2, 1, 3, 2]);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, material);
      m.userData.own = true;
      L.add(m);
    };
    for (const k of [k0, k1]) cross(k, F, B, -2.5, TOP, M.shell);
    for (let k = k0 + PITS.bay; k < k1; k += PITS.bay) cross(k, F + 0.4, B, 0, H, M.inside);
    // each garage: what stands in it, the marks of its box on the lane, the board over its door, its shutter
    const fixed = new THREE.Group(), paint = new THREE.Group(), zf = PITS.front - PITS.box, zb = zf + PITS.depth;
    const cols = ['#ff3b3b', '#2f7bff', '#ffd23b', '#22c55e', '#ff8a00', '#a855f7', '#00d1d1', '#ff5fb7', '#ffffff', '#1f2937'];
    bays.forEach((bay, b) => {
      const q = pointAt(T, bay.f, side * (off + PITS.box)), yaw = Math.atan2(q.ty, q.tx);
      const frame = (to) => { const g = new THREE.Group(); g.position.set(q.x, q.h, q.y); g.rotation.y = -yaw; to.add(g); return g; };
      const put = (g, m, x, y, z, ry = 0) => { m.position.set(x, y, side * z); m.rotation.y = ry; g.add(m); return m; };
      const G = frame(fixed), Pn = frame(paint);
      // the pillars each side of the door, and the shutter's housing over it
      put(G, box(0.5, 3.6, 0.6, '#2a2d33'), -6, 0, zf + 0.3);
      if (b === bays.length - 1) put(G, box(0.5, 3.6, 0.6, '#2a2d33'), 6, 0, zf + 0.3);
      put(G, box(11.6, 0.4, 0.5, '#3a3e46'), 0, 3.25, zf + 0.35);
      for (const x of [-6, -3, 0, 3]) put(G, box(0.14, 1.6, 0.12, '#2a2d33'), x, 5.88, zf - 0.02);       // (the bars of the windows upstairs)
      // tool chests, a bench along the back with screens over it, tyres in their stacks, lamps under the ceiling
      put(G, box(1.5, 1.05, 0.65, '#c8362e'), 4.6, 0.1, zf + 3.4, Math.PI / 2); put(G, box(1.5, 0.08, 0.7, '#22252b'), 4.6, 1.15, zf + 3.4, Math.PI / 2);
      put(G, box(1.5, 1.05, 0.65, '#3d4652'), -4.9, 0.1, zf + 6.4, Math.PI / 2); put(G, box(1.5, 0.08, 0.7, '#22252b'), -4.9, 1.15, zf + 6.4, Math.PI / 2);
      put(G, box(5.4, 0.9, 0.75, '#7b818a'), 0, 0.1, zb - 0.55); put(G, box(5.5, 0.07, 0.8, '#22252b'), 0, 1.0, zb - 0.55);
      put(G, box(4.2, 1.25, 0.12, '#101318'), 0, 1.75, zb - 0.2);
      for (const x of [-1.35, 0, 1.35]) put(G, new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.7, 0.03), M.screen), x, 2.4, zb - 0.28);
      for (const [x, z] of [[5.1, 5.6], [5.1, 6.5], [4.2, 7.3], [-5.1, 3.2], [-5.1, 4.1]]) {
        // (four tyres one on another, in their blankets)
        for (let n = 0; n < 4; n++) { put(G, cyl(0.37, 0.37, 0.24, n % 2 ? '#2b2d33' : '#1b1c1f', 14), x, 0.1 + n * 0.31, z); put(G, cyl(0.31, 0.31, 0.07, '#0d0e10', 12), x, 0.34 + n * 0.31, z); }
        put(G, cyl(0.24, 0.24, 0.02, '#9aa0a8', 12), x, 0.1 + 4 * 0.31 - 0.06, z);
      }
      for (const z of [zf + 2.4, zf + 6]) put(G, new THREE.Mesh(new THREE.BoxGeometry(6, 0.06, 0.34), M.lamp), 0, H - 0.1, z);
      // a stand at the pit wall for every other garage: a roof on two posts, a desk with its screens
      if (b % 2 === 0) {
        const zw = -(PITS.box + off - half - 3.9);
        put(G, box(3.4, 0.1, 1.7, '#2a2d33'), 0, 2.75, zw); for (const x of [-1.6, 1.6]) put(G, cyl(0.05, 0.05, 2.65, '#5b6068', 6), x, 0.1, zw - 0.7);
        put(G, box(3.2, 1.0, 0.5, '#e7e9ee'), 0, 0.1, zw - 0.5); put(G, box(3.0, 0.5, 0.06, '#101318'), 0, 1.2, zw - 0.6);
        for (const x of [-0.8, 0.8]) put(G, box(0.45, 0.5, 0.45, '#3d4652'), x, 0.1, zw + 0.3);
      }
      // the box on the lane: its outline, the line the front wheels stop on, a mark for each wheel
      const y = ROAD_Y + 0.004, ln = (w, d, x, z, c = '#f5f5f5') => put(Pn, box(w, 0.008, d, c), x, y, z);
      ln(7.6, 0.12, 0, -1.85); ln(7.6, 0.12, 0, 1.85); ln(0.12, 3.82, -3.8, 0); ln(0.12, 3.82, 3.8, 0);
      ln(0.14, 2.6, 2.22, 0, '#ffd23b');
      for (const [x, z] of [[1.8, 0.8], [1.8, -0.8], [-1.75, 0.78], [-1.75, -0.78]]) { ln(0.5, 0.08, x, z + Math.sign(z) * 0.32, '#ffd23b'); ln(0.08, 0.3, x - 0.25, z + Math.sign(z) * 0.2, '#ffd23b'); }
      // (what the race dresses: dressPits)
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 1.25), new THREE.MeshStandardMaterial({ color: cols[b % cols.length], roughness: 0.55 }));
      sign.position.set(0, 4.55, side * (zf - 0.07)); sign.rotation.y = side > 0 ? Math.PI : 0;
      const shutter = new THREE.Mesh(new THREE.BoxGeometry(11.5, 3.3, 0.1), M.shutter);
      shutter.position.set(0, 1.75, side * (zf + 0.35)); shutter.visible = false;
      const D = new THREE.Group(); D.position.set(q.x, q.h, q.y); D.rotation.y = -yaw; D.add(sign, shutter);
      sign.userData.own = shutter.userData.own = true; sign.userData.ownMat = true;
      L.add(D);
      this.pitBays.push({ sign, shutter, x: q.x, y: q.y, h: q.h, color: cols[b % cols.length] });
    });
    // the lines across the lane where the speed limit begins and ends, and its sign on the way in
    for (const k of [ramp, len - 1 - ramp]) {
      const q = pointAt(T, idx[k], side * off), g = new THREE.Group();
      g.position.set(q.x, q.h, q.y); g.rotation.y = -Math.atan2(q.ty, q.tx); g.add(box(0.35, 0.008, PITS.lane * 2, '#f5f5f5', 0, ROAD_Y + 0.004, 0)); paint.add(g);
    }
    {
      const q = pointAt(T, idx[Math.max(1, ramp - 1)], side * (off + PITS.lane + 1.2)), g = new THREE.Group();
      g.position.set(q.x, q.h, q.y); g.rotation.y = -Math.atan2(q.ty, q.tx);
      g.add(cyl(0.05, 0.05, 2.9, '#5b6068', 6));
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24).rotateY(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: speedSign(Math.round(T.pit.speed * 3.6 / 10) * 10), roughness: 0.5 }));
      disc.position.set(-0.06, 2.6, 0); disc.userData.own = true; disc.userData.ownMat = true;
      const back = cyl(0.56, 0.56, 0.04, '#8d939c', 24); back.rotation.z = Math.PI / 2; back.position.set(0.02, 2.6, 0);
      g.add(disc, back);
      L.add(g);
    }
    for (const [grp, flat] of [[fixed, false], [paint, true]]) for (const m of [...mergeByMaterial(grp).children]) { m.userData.own = true; m.userData.flat = flat; L.add(m); }
    this.dressPits(this.pitCars || null);
  }

  // The garages as the race has them: over each door its car's colour, number and driver, and a shutter down
  // on a garage nobody has. cars: the race's (each with pit.box), or null for the plain colours of the editor.
  dressPits(cars = null) {
    this.pitCars = cars;
    for (const [b, bay] of (this.pitBays || []).entries()) {
      const mine = cars ? cars.filter((c) => c.pit.box % this.pitBays.length === b).sort((p, q) => p.number - q.number) : null;
      const m = bay.sign.material;
      if (m.map) { m.map.dispose(); m.map = null; }
      bay.shutter.visible = !!mine && !mine.length;
      m.color.set(!mine ? bay.color : '#ffffff');
      if (mine && !mine.length) m.color.set('#c9cdd3');
      if (mine && mine.length) {
        m.map = canvasTex(1024, 128, (g) => {
          const w = 1024 / mine.length;
          mine.forEach((c, k) => {
            const col = new THREE.Color(c.color), dark = col.r * 0.3 + col.g * 0.6 + col.b * 0.1 < 0.4;
            g.fillStyle = c.color; g.fillRect(k * w, 0, w, 128);
            g.fillStyle = dark ? '#ffffff' : '#14161a';
            g.textBaseline = 'middle';
            g.font = '900 96px system-ui, sans-serif'; g.textAlign = 'left'; g.fillText(String(c.number), k * w + 36, 68);
            const nw = g.measureText(String(c.number)).width;
            g.font = '800 60px system-ui, sans-serif'; g.fillText(String(c.name || '').toUpperCase().slice(0, mine.length > 1 ? 9 : 18), k * w + 36 + nw + 30, 70, w - nw - 90);
            g.fillStyle = dark ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.75)'; g.fillRect(k * w, 116, w, 12);
          });
        });
      }
      m.needsUpdate = true;
    }
  }

  // ---- props -----------------------------------------------------------------------------

  buildProps(skip = null) {
    this.clear('props');
    this.clear('live');
    this.animated = [];
    this.flagMeshes = this.flagMeshes.filter((f) => !f.userData.prop);
    const biome = this.city?.biome;
    const merged = new THREE.Group();
    // What grows is drawn as copies of a few shapes (one draw for all the trees of a shape), and is not
    // merged with the rest: a tree is many triangles, and to copy every one of them out again each time a
    // prop is placed is slow to do and heavy to keep.
    const grown = new Map();
    for (const p of this.circuit.props) {
      if (p === skip) continue;
      const m = propModel(p, biome);
      m.position.y += this.propGround(p);
      const g = m.children.length === 1 && m.children[0];
      if (g && g.isMesh && g.material.userData.rich) {
        m.updateMatrixWorld(true);
        let l = grown.get(g.geometry);
        if (!l) grown.set(g.geometry, (l = { mat: g.material, at: [] }));
        l.at.push(g.matrixWorld.clone());
        continue;
      }
      if (MERGE.has(p.t)) { merged.add(m); continue; }
      // a hotel on the road: lift it so the road goes underneath
      this.layers.live.add(m);
      m.traverse((o) => {
        if (o.userData.spin) this.animated.push(o);
        if (o.userData.flag) { o.userData.prop = true; this.flagMeshes.push(o); }
        if (o.userData.crowd) this.animated.push(o);
      });
    }
    this.propH = Float32Array.from(this.circuit.props, (p) => this.propGround(p));
    this.sig.props = skip ? null : propsSig(this.circuit);
    const mm = mergeByMaterial(merged);
    mm.traverse((o) => { if (o.geometry) o.userData.own = true; });
    this.layers.props.add(mm);
    for (const [geo, l] of grown) {
      const im = new THREE.InstancedMesh(geo, l.mat, l.at.length);
      l.at.forEach((mx, k) => im.setMatrixAt(k, mx));
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      this.layers.props.add(im);
    }
    this.markShadows('props'); this.markShadows('live');
    // (a tribune gives way to what is put where it stood, and comes back when that is gone)
    if (this.buildStands()) this.buildCrowd();
    this.shadeAgain(true);
  }

  // the ground under a prop (a wall: under its middle); nothing sinks into a lake
  // the top of what one could draw on there: the ground, the water, a road and a bridge's deck
  topAt(x, y) { const g = this.propGround({ x, y }); return this.T ? Math.max(g, groundUnder(this, x, y, 0, 1e9)) : g; }
  propGround(p) {
    const x = (p.x + (p.x2 ?? p.x)) / 2, y = (p.y + (p.y2 ?? p.y)) / 2;
    return Math.max(this.heightAt(x, y), waterAt(this.terrain, x, y) ?? -Infinity);
  }
  // the ground moved (the track changed): what stands on it is set down on it again, if any of it moved
  settleProps() {
    const props = this.circuit.props;
    if (!this.propH || this.propH.length !== props.length) return;
    for (let k = 0; k < props.length; k++) if (Math.abs(this.propGround(props[k]) - this.propH[k]) > 0.05) return this.buildProps();
  }

  // ---- weather ---------------------------------------------------------------------------

  // the weather and the time of day (each kept when the other is left out)
  setWeather(w, time = this.time || 'day') {
    this.weather = w; this.time = time;
    this.sig.weather = `${w}|${time}`;
    this.sig.lampsTrack = this.sig.track; this.sig.lampsStands = this.standSig;
    this._lastAir = null;
    this.clear('fx');
    const changing = w === 'changing', k = nightOf(time);
    const A = this.air = skyOf(w, time, {});
    setWindowGlow(A.windows);
    setPitGlow(A.lamps);
    // GPU-animated rain and snow: static vertex buffer, zero per-frame CPU loop or VBO upload
    const fall = (n, map, color, size, fallSpeed, sway) => {
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 160; pos[i * 3 + 1] = Math.random() * 60; pos[i * 3 + 2] = (Math.random() - 0.5) * 160; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.Points(g, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, fog: false,
        uniforms: {
          uMap: { value: map }, uCol: { value: new THREE.Color(color) }, uOpacity: { value: 0.5 },
          uTime: { value: 0 }, uFall: { value: fallSpeed }, uWind: { value: 0 }, uSway: { value: sway },
          uSize: { value: size }, uScale: { value: 400 },
        },
        vertexShader: PRECIP_VS, fragmentShader: PRECIP_FS,
      }));
      m.userData.own = true; m.userData.ownMat = true;
      m.frustumCulled = false;
      this.layers.fx.add(m);
      return m;
    };
    this.rainFx = changing || A.rain > 0 ? fall(5500, streak(), '#c6d4e4', 0.9, 40, 0) : null;
    this.snowFx = changing || A.snowing > 0 ? fall(3000, puff(), '#ffffff', 0.45, 6, 1.2) : null;
    this.flash = 0; this.flashIn = 3; this.flashT = 0;
    // Cached PMREM environments by (weather, time) so undo/screen-switch never re-runs PMREMGenerator
    this.envs = changing
      ? [this.skyEnv(lookOf(airOf('sun'), k), `sun|${time}`), this.skyEnv(lookOf(airOf('rain'), k), `rain|${time}`)]
      : [this.skyEnv(A, `${w}|${time}`)];
    this.envLid = -1;
    this.applyLook(0);
    if (this.chevMat) this.chevMat.emissiveIntensity = 0.6 * A.lamps;
    if (this.brakeMat) this.brakeMat.emissiveIntensity = 0.5 * A.lamps;
    this.buildLamps(A);
  }
  // The floodlights: a mast every 32 m on the outside of the road, the pits' own and the tribunes'. What they light is
  // one picture for every material (night.js); the masts, their shine, the light in the air and in a wet road are five draws.
  buildLamps(A) {
    const T = this.T, lamps = [], masts = [];
    this.masts = null;
    if (!T || !(A.lamps > 0)) { setLamps([], 0); return; }
    for (let i = 0; i < T.n; i += 8) {
      const out = T.k[i] > 0 ? -1 : 1, half = T.width / 2 + 4, ry = -Math.atan2(T.ty[i], T.tx[i]) + (out > 0 ? Math.PI : 0);
      const at = (lat) => [T.x[i] + T.nx[i] * out * lat, T.y[i] + T.ny[i] * out * lat], [x, z] = at(half), [hx, hz] = at(half - MAST.reach), [ax, az] = at(1);
      masts.push({ x, y: T.h[i], z, ry });
      lamps.push({ x: hx, z: hz, top: T.h[i] + MAST.top, ax, az, r: 31, e: 1.15 });
    }
    for (const b of this.pitBays || []) lamps.push({ x: b.x, z: b.y, top: b.h + 6, ax: b.x, az: b.y, r: 13, e: 0.35 });
    // over each tribune, from its front edge: the people are seen, and a line of light runs along the roof
    const strips = [];
    for (const s of this.stands || []) for (let k = 0; k < s.idx.length; k++) {
      const i = s.idx[k], high = s.base[k] + STAND.wall + s.rows * STAND.rise, at = (lat) => [T.x[i] + T.nx[i] * s.side * lat, T.y[i] + T.ny[i] * s.side * lat];
      if (k % 3 === 1 || s.idx.length < 3) {
        const [x, z] = at(s.lat - 3), [ax, az] = at(s.lat + s.rows * STAND.depth * 0.5);
        lamps.push({ x, z, top: high + 5.5, ax, az, r: 15, e: 0.6 });
      }
      if (s.roof && k) { const [x, z] = at(s.lat + STAND.depth * 1.2 - 0.12); strips.push(x, high + 4.9, z, -Math.atan2(T.ty[i], T.tx[i])); }
    }
    setLamps(lamps, A.lamps * 2.7);
    this.masts = buildMasts(masts);
    this.masts.userData.beamMesh.visible = this.quality.shadows > 0;
    hazeOn(this.masts, A.lamps, A.mist, A.rain, A.wet);
    this.layers.fx.add(this.masts);
    if (strips.length) {
      const n = strips.length / 4, line = new THREE.InstancedMesh(new THREE.BoxGeometry(3.4, 0.12, 0.08), basic('#fff0d2', { toneMapped: false }), n), m = new THREE.Object3D();
      for (let k = 0; k < n; k++) { m.position.set(strips[k * 4], strips[k * 4 + 1], strips[k * 4 + 2]); m.rotation.y = strips[k * 4 + 3]; m.updateMatrix(); line.setMatrixAt(k, m.matrix); }
      line.userData.own = true; line.computeBoundingSphere();
      this.layers.fx.add(line);
    }
  }
  setTime(time) { this.setWeather(this.weather || 'sun', time); }

  // building (outlines, no shadows) or racing (no outlines, real shadows)
  setLook(mode) {
    const was = this.look;
    this.look = mode;
    setOutlines(mode !== 'race');
    // the editor's handles, strokes and glows belong to building only (they were sized for its far camera)
    this.layers.editor.visible = mode !== 'race';
    if (mode !== 'race') {
      for (const f of this.flagMeshes) f.visible = false;
      this.sunOverPlot();
    }
    this.waterU.toy.value = mode === 'race' ? 0 : 1;
    this.updateDetail();
    if (was !== mode) this.buildCrowd();
    // (back from a race whose weather turned: the editor's picture of a changing sky again, not the last shower)
    if (was === 'race' && mode !== 'race' && this.weather === 'changing' && this.sky) this.setWeather('changing', this.time);
    this.applyShadows();
    this.applyFog();
  }
  // in the race the distance fades into haze; from the editor's height it would wash everything out
  applyFog() {
    if (!this.scene.fog || !this.fogRange) return;
    const race = this.look === 'race';
    this.scene.fog.near = race ? this.fogRange[0] : Math.max(1800, this.fogRange[0] * 3);
    this.scene.fog.far = race ? this.fogRange[1] : Math.max(6500, this.fogRange[1] * 2);
  }
  updateDetail() {
    const on = this.look === 'race' && !!this.quality.ultra;
    if (this.sky) this.sky.material.uniforms.uVolume.value = on;
    if (this.roadU) this.roadU.richRoad.value = on;
    if (on && this.verge && this.detailTrack === this.T && this.detailProps === this.sig.props) return;
    this.detailTrack = on ? this.T : null;
    this.detailProps = this.sig.props;
    if (this.verge) {
      this.verge.removeFromParent();
      this.verge.geometry.dispose(); this.verge.material.dispose();
      this.verge = null;
    }
    // Give the instanced trees subtle variations without copying their meshes.
    for (const obj of this.layers.props.children) {
      if (!obj.isInstancedMesh || !obj.material.userData.rich) continue;
      if (!on && !obj.instanceColor) continue;
      const tint = new THREE.Color();
      for (let i = 0; i < obj.count; i++) {
        const v = Math.sin(i * 23.71);
        obj.setColorAt(i, on ? tint.setRGB(.88 + .12 * v, .93 + .07 * v, .82 - .10 * v) : tint.setRGB(1, 1, 1));
      }
      obj.instanceColor.needsUpdate = true;
    }
    if (!on || !this.T) return;
    this.verge = this.buildVerge(this.T);
    this.scene.add(this.verge);
  }
  buildVerge(T) {
    const pos = [], colors = [], pit = pitRange(T);
    const pitLength = ahead(T, pit.entry, pit.exit);
    let seed = 137;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    // Clumps on painted grass only. Keep clear of adjacent turns and the pit lane.
    const base = new THREE.Color(this.biome.ground);
    for (let i = 0; i < T.n; i++) for (const side of [-1, 1]) {
      if (side === T.pit.side && ahead(T, pit.entry, i) <= pitLength) continue;
      for (let k = 0; k < 5; k++) {
        const lat = side * (T.width / 2 + 2.5 + 8 * random());
        const { x, y: z, h } = pointAt(T, i + random(), lat);
        if (Math.max(Math.abs(x), Math.abs(z)) > HALF - 1 || groundAt(this.ground, x, z) !== GROUND.grass) continue;
        const ground = this.heightAt(x, z);
        if (nearest(T, x, z).d < T.width / 2 + 2 || Math.abs(h - ground) > 2) continue;
        const y = ground - .035, size = .13 + .22 * random();
        for (let j = 0; j < 6; j++) {
          const a = random() * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
          const bx = x + dx * .16, bz = z + dz * .16;
          pos.push(bx - dz * .035, y, bz + dx * .035, bx + dz * .035, y, bz - dx * .035,
            bx + dx * .15, y + size * (.6 + .5 * random()), bz + dz * .15);
          for (const f of [.48, .64, 1.4 + random()]) colors.push(base.r * f, base.g * f, base.b * f);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const verge = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    verge.receiveShadow = true;
    return verge;
  }
  setQuality(q) {
    const crowd = this.quality.crowd;
    this.quality = { ...this.quality, ...q };
    if (this.masts) this.masts.userData.beamMesh.visible = this.quality.shadows > 0;
    this.updateDetail();
    this.applyShadows();
    // (a race that steps down a level sheds spectators too)
    if (this.quality.crowd !== crowd && this.look === 'race') this.buildCrowd();
  }
  // While building the sun stands still over the plot, and its shadows with it: they are drawn once, and again only
  // when something is built or moved (shadeAgain), not on every frame. (Not for the table in a headset: xr.js.)
  sunOverPlot() {
    this.sun.target.position.set(0, 0, 0);
    this.sun.position.copy(this.sunDir).multiplyScalar(SUN_BUILD);
    this.shadeAgain();
  }
  // (soon: a moment after the last change, so that a drag, which builds many times a second, does not pay for them
  // each time)
  shadeAgain(soon = false) {
    clearTimeout(this._shade);
    if (soon) this._shade = setTimeout(() => this.shadeAgain(), 140);
    else if (this.look !== 'race') this.renderer.shadowMap.needsUpdate = true;
  }
  applyShadows() {
    const race = this.look === 'race', on = this.quality.shadows > 0 && !this.onTable;
    // (the whole plot in one picture needs a large one)
    const size = race || !on ? this.quality.shadows : Math.max(2048, this.quality.shadows);
    if (on && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    const c = this.sun.shadow.camera;
    const r = race ? 70 : HALF * 1.36;
    c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = race ? 400 : SUN_BUILD - 760; c.far = race ? 820 : SUN_BUILD + 760;
    c.updateProjectionMatrix();
    this.sun.shadow.normalBias = race ? 0.03 : 0.5;
    this.sun.castShadow = on;
    this.renderer.shadowMap.autoUpdate = race;
    this.shadeAgain();
  }
  // what casts and takes shadows
  markShadows(layer) {
    this.layers[layer].traverse((o) => {
      if (!o.isMesh) return;
      if (o.userData.isOutline) { o.castShadow = false; o.receiveShadow = false; return; }
      const flat = o.userData.flat || layer === 'ground';
      o.castShadow = !flat && !(o.material && o.material.transparent && !o.material.alphaTest);
      o.receiveShadow = true;
    });
  }

  // ---- every frame -----------------------------------------------------------------------

  update(dt, race = null) {
    this.t += dt;
    if (this.brushGoes) { const U = this.liveU.live; U.value = Math.max(0, U.value - this.brushGoes * dt); if (!U.value) this.brushGoes = 0; }
    for (let i = 0; i < this.animated.length; i++) {
      const o = this.animated[i];
      if (o.userData.spin) o.rotation.z += o.userData.spin * dt;
      if (o.userData.crowd) o.position.y = Math.abs(Math.sin(this.t * 6 + o.id)) * (race && race.phase !== 'grid' ? 0.4 : 0.1);
    }
    if (this.sky) { this.sky.material.uniforms.uTime.value = this.t; this.sky.position.copy(this.camera.position); }
    // lightning: now and then the whole sky is lit for a moment, twice in quick succession
    if (this.air && (this.air.flash > 0.5 || this.flash > 0)) {
      this.flashIn -= dt;
      if (this.flashIn <= 0 && this.air.flash > 0.5) { this.flashIn = 5 + Math.random() * 9; this.flashT = 0.42; }
      let f = 0;
      if (this.flashT > 0) { this.flashT -= dt; const u = 0.42 - this.flashT; f = u < 0.07 ? 1 : u < 0.16 ? 0.15 : u < 0.23 ? 0.8 : Math.max(0, 1 - (u - 0.23) / 0.19) * 0.5; }
      if (f !== this.flash) { this.flash = f; this.applyLook(f); }
    }
    // (on the table in a headset the plot is small and somewhere else; the lamps' light goes with it)
    if (this.onTable) lampFrom.copy(this.layers.ground.matrixWorld).invert(); else lampFrom.identity();
    this.groundU.time.value = this.t;
    this.waterU.time.value = this.t;
    if (this.crowd && this.air) this.crowd.userData.update(this.t, this.focus, this.air.rain > 0.25, this.air.lamps);
    // the sun (and its shadows) follow the player (skip shadow snapping in build mode where shadows are off)
    if (this.look === 'race') {
      const f = this.focus, cell = 140 / (this.sun.shadow.mapSize.x || 2048);
      const fx = f ? Math.round(f.x / cell) * cell : 0, fz = f ? Math.round(f.y / cell) * cell : 0, fy = f ? f.h || 0 : 0;
      this.sun.target.position.set(fx, fy, fz);
      this.sun.position.set(fx + this.sunDir.x * 600, fy + this.sunDir.y * 600, fz + this.sunDir.z * 600);
    }
    const cam = this.camera.position;
    if ((this.rainFx && this.rainFx.visible) || (this.snowFx && this.snowFx.visible)) {
      const h = this.renderer.domElement.height || (innerHeight * (devicePixelRatio || 1)) || 720;
      const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
      if (this.rainFx && this.rainFx.visible) {
        const u = this.rainFx.material.uniforms;
        u.uTime.value = this.t; u.uScale.value = scale;
        this.rainFx.position.set(cam.x, cam.y - 30, cam.z);
      }
      if (this.snowFx && this.snowFx.visible) {
        const u = this.snowFx.material.uniforms;
        u.uTime.value = this.t; u.uScale.value = scale;
        this.snowFx.position.set(cam.x, cam.y - 30, cam.z);
      }
    }
    // marshals wave yellow near trouble, chequered at the end (only in race mode)
    if (race && this.T) {
      if (!_flagY) { _flagY = basic('#ffd23b'); _flagG = basic('#22c55e'); }
      const chqM = race.leaderDone ? chequeredMat() : null;
      const startGreen = race.phase === 'lights' || (race.raceT0 && race.t - race.raceT0 < 4);
      const hasYellows = race.yellows.length > 0;
      const rot = Math.sin(this.t * 9) * 0.5;
      for (let idx = 0; idx < this.flagMeshes.length; idx++) {
        const f = this.flagMeshes[idx];
        const i = f.userData.trackI;
        let matUse = null;
        if (chqM) matUse = chqM;
        else if (hasYellows && i != null) {
          for (let yi = 0; yi < race.yellows.length; yi++) {
            const y = race.yellows[yi];
            if (ahead(this.T, i, y.i) < 250 || ahead(this.T, y.i, i) < 60) { matUse = _flagY; break; }
          }
        }
        if (!matUse && startGreen) matUse = _flagG;
        f.visible = !!matUse;
        if (matUse) {
          f.material = matUse;
          f.rotation.z = rot;
        }
      }
    }
  }

  // the plot point under a screen position (x, y in −1..1), on the ground (reuses scratch objects)
  pick(ndcX, ndcY, height = 0) {
    this._ndc.set(ndcX, ndcY);
    this._ray.setFromCamera(this._ndc, this.camera);
    this._plane.constant = -height;
    if (!this._ray.ray.intersectPlane(this._plane, this._hit)) return null;
    return { x: this._hit.x, y: this._hit.z };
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

const HAZE = [0, 0, 0];

// a strip along the track between lateral offsets a..b; `only` limits it to
// some samples (runs of consecutive ones), `wall` makes it stand up
// The pits' own materials: made once. Those of the garages' insides, and the glass over them, have a
// light of their own after dark (setPitGlow).
let PIT = null;
function pitMats() {
  if (PIT) return PIT;
  const C = concrete(), D = { side: THREE.DoubleSide };
  const inside = (color, o = {}) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0, roughness: 0.8, ...D, ...o });
  PIT = {
    lane: new THREE.MeshStandardMaterial({ map: C.map, normalMap: C.normalMap, roughness: 0.85, ...D }),
    apron: new THREE.MeshStandardMaterial({ map: C.map, normalMap: C.normalMap, color: '#c9ccd2', roughness: 0.8, ...D }),
    paint: new THREE.MeshStandardMaterial({ color: '#f5f5f5', roughness: 0.6, ...D, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    floor: inside('#aeb4bd', { roughness: 0.3, metalness: 0.1 }), inside: inside('#e3e6ea'), ceiling: inside('#565a63'),
    shell: new THREE.MeshStandardMaterial({ color: '#e6e8ec', roughness: 0.7, ...D }),
    trim: new THREE.MeshStandardMaterial({ color: '#2a2d33', roughness: 0.6, ...D }),
    roof: new THREE.MeshStandardMaterial({ color: '#d3d6db', roughness: 0.9, ...D }),
    glass: new THREE.MeshStandardMaterial({ color: '#8fb6d8', emissive: '#ffcf7a', emissiveIntensity: 0, roughness: 0.12, metalness: 0.5, ...D }),
    shutter: new THREE.MeshStandardMaterial({ color: '#aab0b8', roughness: 0.5, metalness: 0.5 }),
    screen: new THREE.MeshBasicMaterial({ color: '#3f9be8', toneMapped: false }),
    lamp: new THREE.MeshBasicMaterial({ color: '#fff8e8', toneMapped: false }),
  };
  PIT.glow = [PIT.floor, PIT.inside, PIT.ceiling];
  return PIT;
}
function setPitGlow(k) {
  const M = pitMats();
  // (the garages are lit by their own lamps by day too)
  for (const m of M.glow) m.emissiveIntensity = 0.28 + 0.1 * k;
  M.glass.emissiveIntensity = 0.5 * k; M.glass.color.set('#8fb6d8').lerp(new THREE.Color('#ffe2a8'), k * 0.6);
}
// the round sign of a speed limit
const speedSigns = new Map();
function speedSign(n) {
  if (!speedSigns.has(n)) speedSigns.set(n, canvasTex(128, 128, (g) => {
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill();
    g.strokeStyle = '#d0202a'; g.lineWidth = 14; g.beginPath(); g.arc(64, 64, 54, 0, 7); g.stroke();
    g.fillStyle = '#14161a'; g.font = '900 56px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), 64, 68);
  }));
  return speedSigns.get(n);
}

// The many small things by the road that never move (posts, boards, the marshals' huts, the gantries, the
// pit building's walls and floors), each its own draw: one draw for each material instead, the whole
// circuit's. Not what the race changes as it goes – the marshals' flags, the garages' shutters (keep) –
// nor anything see-through. (What only changes its material – the start lights, a board's picture – can
// be merged: the material is the same one.)
function mergeStill(L, keep) {
  L.updateMatrixWorld(true);
  const groups = new Map();
  L.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !o.visible || o.children.length || keep.has(o) || o.userData.flag || o.userData.isOutline) return;
    const m = o.material;
    if (Array.isArray(m) || m.transparent || m.side === THREE.BackSide || m.alphaTest) return;
    const k = m.uuid + (o.userData.flat ? ':flat' : '');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(o);
  });
  const gone = new Set();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const m = list[0].material, parts = [];
    for (const o of list) {
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      if (!g.attributes.normal) g.computeVertexNormals();
      parts.push(g);
    }
    const names = ['position', 'normal'];
    if (m.map && parts.every((g) => g.attributes.uv)) names.push('uv');
    if (m.vertexColors && parts.every((g) => g.attributes.color)) names.push('color');
    let n = 0;
    for (const g of parts) n += g.attributes.position.count;
    const geo = new THREE.BufferGeometry();
    for (const name of names) {
      const size = parts[0].attributes[name].itemSize, arr = new Float32Array(n * size);
      let o = 0;
      for (const g of parts) { arr.set(g.attributes[name].array, o * size); o += g.attributes.position.count; }
      geo.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    for (const g of parts) g.dispose();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, m);
    mesh.userData.own = true;
    mesh.userData.flat = !!list[0].userData.flat;
    mesh.userData.ownMat = list.some((o) => o.userData.ownMat || m.userData?.ownMat);
    L.add(mesh);
    for (const o of list) { o.parent.remove(o); gone.add(o); }
  }
  // (the shapes only the merged ones used go: those still drawn keep theirs)
  const used = new Set();
  L.traverse((o) => { if (o.geometry) used.add(o.geometry); });
  for (const o of gone) if (o.userData.own && !used.has(o.geometry)) { used.add(o.geometry); o.geometry.dispose(); }
}

// the outside of the corner at sample i: -1 or 1 across the road (the road bends the other way)
function L_SIGN(T, i) {
  let k = 0;
  for (let o = -6; o <= 6; o++) k += T.k[wrap(T, i + o)];
  return k > 0 ? -1 : 1;
}

function ribbon(T, a, b, y, material, vScale, only = null, wall = false) {
  const idx = only || Array.from({ length: T.n + 1 }, (_, i) => i % T.n);
  const pos = [], uv = [], ind = [];
  let v = 0, prev = -1, vi = 0;
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    const cont = prev >= 0 && (wrap(T, prev + 1) === i);
    if (k && !cont) prev = -1;
    for (const [lat, u] of [[a, 0], [b, 1]]) {
      const yy = T.h[i] + y + bankLift(T, i, lat);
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
  m.userData.flat = !wall;
  return m;
}
