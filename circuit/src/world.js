// The 3D world of one circuit: sky, the painted plot, the road with its
// kerbs, bridges and pit lane, the start lights, and everything standing on
// the plot. The editor and the race both look at it; the editor asks for
// partial rebuilds (just the road, just the ground, just the props) as the
// child builds.
import { THREE, mat, basic, box, cyl, sphere, group, canvasTex, textTex, logoTex, bannerTex, mergeByMaterial, setOutlines, setWindowGlow } from './gfx.js?v=9c001bf.12142056';
import { skyOf, lookOf, nightOf, flashed } from './atmosphere.js?v=9c001bf.12142056';
import { airOf } from './weather.js?v=9c001bf.12142056';
import { makeSky, setSky } from './sky.js?v=9c001bf.12142056';
import { crowdSpots, crowdMeshes } from './crowd.js?v=9c001bf.12142056';
import { asphalt, concrete, groundDetail, waterNormal, barrier, fence, puff, streak } from './textures.js?v=9c001bf.12142056';
import { pointAt, wrap, gridSlot, pitRange, ahead, nearest, bankLift, surfaceH, isSpan, PLOT, HALF, STEP, SHOULDER, RAIL, PARAPET } from './track.js?v=9c001bf.12142056';
import { landOf, groundH, waterAt, overLake, deckOf, CELL as LAND, WATER_DROP } from './terrain.js?v=9c001bf.12142056';
import { decodeGround, GRID, GROUND, groundAt } from './circuit.js?v=9c001bf.12142056';
import { CITY, BIOMES } from './cities.js?v=9c001bf.12142056';
import { propModel } from './props.js?v=9c001bf.12142056';
import { zonesOf, barrierRuns, standsOf, STAND } from './sim.js?v=9c001bf.12142056';

const MERGE = new Set(['tree', 'palm', 'pine', 'cypress', 'acacia', 'bush', 'house', 'block', 'skyscraper', 'tyres', 'wall', 'fountain', 'statue']);
const ROAD_Y = 0.12;

// the painted ground types, in natural colours (1 water, 2 sand, 3 gravel, 4 plaza, 5 grass)
const GROUND_COL = { 1: '#1d4552', 2: '#cdbb8e', 3: '#8f8a82', 4: '#b8b3aa', 5: '#5f8f45' };
// a cartoon colour, calmed down to something that could be real
function natural(hex, ds = -0.2, dl = -0.1) { return '#' + new THREE.Color(hex).offsetHSL(0, ds, dl).getHexString(); }

// What the road and the ground were made from (all of the circuit but its name, what stands on it and its
// rules; of the rules only the overtaking, whose lines are painted on the road), and what the props were.
const trackSig = (c) => { const { name, props, rules, ...rest } = c; return JSON.stringify([rest, rules && rules.overtake]); };
const propsSig = (c) => JSON.stringify([c.city, c.props]);

export class World {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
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
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.groundU = { time: { value: 0 } };
    this.waterU = { ripples: { value: waterNormal() }, time: { value: 0 }, cloud: { value: 0 }, rough: { value: 1 } };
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
    this.sig = { city: null, track: null, props: null };
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  clear(layer) {
    const g = this.layers[layer];
    while (g.children.length) {
      const c = g.children.pop();
      c.traverse((o) => { if (o.isInstancedMesh && !o.userData.dispose) o.dispose(); if (o.geometry && o.userData.own) o.geometry.dispose(); if (o.material && o.userData.ownMat) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
    }
  }

  // everything, for a circuit
  // A circuit that comes again as it was last built (the race after the editor, the editor after a race,
  // the race again) is not built again: each part remembers what it was made from (trackSig, propsSig).
  setCircuit(c) {
    this.circuit = c;
    this.city = CITY[c.city];
    this.biome = BIOMES[this.city?.biome] || BIOMES.temperate;
    const S = this.sig;
    if (S.city !== c.city) { this.buildSky(); S.city = c.city; S.track = S.props = null; }
    if (S.track !== trackSig(c)) {
      this.terrain = null; this.propH = null;
      this.buildGround();
      this.buildTrack();
      this.buildProps();
    } else if (S.props !== propsSig(c)) this.buildProps();
    this.setWeather(c.rules.weather, c.rules.time);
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
    }
    // what falls: as many drops and flakes as it rains and snows
    const dim = 1 - 0.4 * W.dark;
    if (this.rainFx) { const n = this.rainFx.geometry.attributes.position.count; this.rainFx.geometry.setDrawRange(0, Math.round(n * Math.min(1, W.rain * (0.45 + 0.55 * W.rain)))); this.rainFx.material.opacity = 0.5 * dim; this.rainFx.material.size = 0.9 + 0.25 * Math.max(0, (W.rain - 0.6) / 0.4); }
    if (this.snowFx) { const n = this.snowFx.geometry.attributes.position.count; this.snowFx.geometry.setDrawRange(0, Math.round(n * Math.min(1, W.snowing))); this.snowFx.material.opacity = 0.95 * dim; }
    // reflections: the sky prefiltered once for a clear sky and once for a closed one; the nearer of the two
    if (this.envs) {
      const lid = this.envs.length > 1 && W.cloud > (this.envLid ? 0.42 : 0.58) ? 1 : 0;
      if (lid !== this.envLid || this.scene.environment !== this.envs[lid].texture) { this.envLid = lid; this.scene.environment = this.envs[lid].texture; }
    }
    this.scene.environmentIntensity = W.env;
  }
  // the sky (without the sun's disc, the moon and the stars) as reflections, for a look
  skyEnv(look) {
    if (!this.envSky) { this.envSky = makeSky(0); this.envSky.scale.setScalar(80); this.envScene = new THREE.Scene(); this.envScene.add(this.envSky); }
    setSky(this.envSky.material.uniforms, look, 0);
    return this.pmrem.fromScene(this.envScene, 0.03, 0.1, 200);
  }
  // the weather as it is at this moment of a race (weather.js: weatherAt): the look follows it
  setAir(A) {
    lookOf(A, nightOf(this.time), this.air);
    this.applyLook(this.flash || 0);
  }

  // ---- the plot ----------------------------------------------------------------------

  groundCanvas() {
    const g = decodeGround(this.circuit.ground);
    this.ground = g;
    const S = 2048, cell = S / GRID;
    if (!this.gcan) { this.gcan = document.createElement('canvas'); this.gcan.width = this.gcan.height = S; }
    const ctx = this.gcan.getContext('2d');
    const base = natural(this.biome.ground), base2 = natural(this.biome.ground2, -0.22, -0.13);
    ctx.filter = 'none';
    ctx.fillStyle = base; ctx.fillRect(0, 0, S, S);
    // patches of lighter and darker grass, then mown stripes
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let k = 0; k < 260; k++) {
      const x = rnd() * S, y = rnd() * S, r = 30 + rnd() * 140;
      const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
      const c = rnd() < 0.5 ? base2 : '#' + new THREE.Color(base).offsetHSL(0.01, 0.03, 0.05).getHexString();
      gr.addColorStop(0, c + '66'); gr.addColorStop(1, c + '00');
      ctx.fillStyle = gr; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    for (let i = 0; i < S; i += 92) ctx.fillRect(i, 0, 46, S);
    // the painted cells, with soft edges
    ctx.filter = 'blur(7px)';
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const v = g[j * GRID + i];
      // (water is not painted on the ground: where it stands, the ground under it is coloured as
      // its bed, point by point (shapeGround); a painted cell that is dry land, a bank, stays grass)
      if (!v || v === GROUND.water) continue;
      ctx.fillStyle = v === GROUND.grass ? natural('#5f8f45', 0, 0) : GROUND_COL[v];
      ctx.fillRect(i * cell - 2, j * cell - 2, cell + 4, cell + 4);
    }
    ctx.filter = 'none';
    // detail on top: flowers, paving, stones
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const v = g[j * GRID + i];
      const x = i * cell, y = j * cell;
      if (v === GROUND.flowers) {
        for (let k = 0; k < 40; k++) { ctx.fillStyle = ['#d94f7c', '#e8c43a', '#f2f2f2', '#9a5bd6'][(k + i + j) % 4]; ctx.fillRect(x + rnd() * cell, y + rnd() * cell, 2, 2); }
      } else if (v === GROUND.plaza) {
        ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1;
        for (let k = 0; k <= cell; k += cell / 6) { ctx.beginPath(); ctx.moveTo(x + k, y); ctx.lineTo(x + k, y + cell); ctx.moveTo(x, y + k); ctx.lineTo(x + cell, y + k); ctx.stroke(); }
      } else if (v === GROUND.gravel || v === GROUND.sand) {
        for (let k = 0; k < 90; k++) { ctx.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.13)' : 'rgba(255,255,255,0.12)'; ctx.fillRect(x + rnd() * cell, y + rnd() * cell, 1.5, 1.5); }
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
    const gm = this.groundMat = new THREE.MeshStandardMaterial({ map: this.groundTex, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    gm.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { detailMap: { value: groundDetail() }, bedCol: { value: new THREE.Color(GROUND_COL[GROUND.water]) } });
      // (bed: how far under water each point of the ground is, 0 on land)
      sh.vertexShader = 'attribute float bed;\nvarying float vBed;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vBed = bed;');
      sh.fragmentShader = 'uniform sampler2D detailMap;\nuniform vec3 bedCol;\nvarying float vBed;\n' + sh.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 det = texture2D(detailMap, vMapUv * 300.0).rgb * texture2D(detailMap, vMapUv * 37.0).rgb * 4.0;
          diffuseColor.rgb = mix(diffuseColor.rgb, bedCol, clamp(vBed, 0.0, 1.0)) * det;`);
    };
    // the plot: a sheet of height points (terrain.js), flat until the track and the water shape it
    {
      const N = Math.round(PLOT / LAND) + 1, pos = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), ind = new Uint32Array((N - 1) * (N - 1) * 6);
      for (let j = 0, v = 0; j < N; j++) for (let i = 0; i < N; i++, v++) {
        const x = i * LAND - HALF, z = j * LAND - HALF;
        pos[v * 3] = x; pos[v * 3 + 2] = z;
        uv[v * 2] = (x + HALF) / PLOT; uv[v * 2 + 1] = (HALF - z) / PLOT;
      }
      for (let j = 0, k = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
        const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
        ind[k++] = a; ind[k++] = c; ind[k++] = b; ind[k++] = b; ind[k++] = c; ind[k++] = d;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(new THREE.BufferAttribute(ind, 1));
      const plot = this.plot = new THREE.Mesh(geo, gm);
      plot.userData.own = true; plot.userData.ownMat = true;
      plot.receiveShadow = true;
      this.layers.ground.add(plot);
      this.waterMesh = null;
    }
    // the land beyond the plot, and the sea where the city has one
    const beyond = new THREE.Mesh(new THREE.RingGeometry(PLOT * 0.7, 2600, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: natural(this.biome.ground, -0.22, -0.14), roughness: 1 }));
    beyond.position.y = -WATER_DROP - 0.2;
    beyond.userData.own = true;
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
      const z = (GRID * 0.88 + 0.5) * (PLOT / GRID) - HALF;
      seaRect(-HALF - far / 2, z, far, 75); seaRect(HALF + far / 2, z, far, 75);
    }
    if (w === 'bay') seaRect(HALF + far / 2 - 150, HALF + far / 2 - 150, far, far);
    this.shapeGround();
  }

  // Give the plot its heights (this.terrain: the track's banks and cuttings, the lakes' beds) and lay
  // the water: each body of painted water a flat sheet at its own level.
  shapeGround() {
    const plot = this.plot, Tr = this.terrain;
    if (!plot) return;
    const pos = plot.geometry.attributes.position, N = Math.round(PLOT / LAND) + 1;
    // (the normals straight from the heights: this runs on every move of a dragged point)
    let nor = plot.geometry.attributes.normal;
    if (!nor) { nor = new THREE.BufferAttribute(new Float32Array(N * N * 3), 3); plot.geometry.setAttribute('normal', nor); }
    let bed = plot.geometry.attributes.bed;
    if (!bed) { bed = new THREE.BufferAttribute(new Float32Array(N * N), 1); plot.geometry.setAttribute('bed', bed); }
    const H = Tr ? Tr.h : null, P = pos.array, Q = nor.array, B = bed.array;
    for (let j = 0, v = 0; j < N; j++) for (let i = 0; i < N; i++, v++) {
      if (!H) { P[v * 3 + 1] = 0; Q[v * 3] = 0; Q[v * 3 + 1] = 1; Q[v * 3 + 2] = 0; B[v] = 0; continue; }
      P[v * 3 + 1] = H[v];
      // (the bed's colour from just above the waterline, full a little way down)
      B[v] = Tr.wl[v] > -1e8 ? Math.min(1, Math.max(0, (Tr.wl[v] - H[v] + 0.35) / 1.1)) : 0;
      const dx = (H[i < N - 1 ? v + 1 : v] - H[i > 0 ? v - 1 : v]) / ((i > 0 && i < N - 1 ? 2 : 1) * LAND);
      const dz = (H[j < N - 1 ? v + N : v] - H[j > 0 ? v - N : v]) / ((j > 0 && j < N - 1 ? 2 : 1) * LAND);
      const l = 1 / Math.sqrt(dx * dx + dz * dz + 1);
      Q[v * 3] = -dx * l; Q[v * 3 + 1] = l; Q[v * 3 + 2] = -dz * l;
    }
    pos.needsUpdate = true; nor.needsUpdate = true; bed.needsUpdate = true;
    plot.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), PLOT);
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
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.05, metalness: 0, transparent: clear });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.waterU);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float depth;\nvarying float vDeep;\nvarying vec3 vWat;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDeep = depth; vWat = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D ripples; uniform float time, cloud, rough;
          varying float vDeep; varying vec3 vWat;`)
        .replace('#include <map_fragment>', `
          float deep = smoothstep(0.0, 2.4, vDeep);
          vec3 wc = mix(vec3(0.075, 0.30, 0.33), vec3(0.012, 0.085, 0.17), deep);
          wc = mix(wc, vec3(0.085, 0.125, 0.145), (0.35 + 0.65 * deep) * cloud);
          vec3 broad = texture2D(ripples, vWat.xz * 0.0031 + time * 0.0007).rgb;
          wc *= 0.78 + broad.r * 0.44;
          // the shore: foam in a broken line that breathes in and out
          vec3 fine = texture2D(ripples, vWat.xz * 0.19 + vec2(time * 0.011, -time * 0.008)).rgb;
          float lap = sin(vDeep * 13.0 - time * 1.1 + broad.g * 14.0);
          float foam = (1.0 - smoothstep(0.02, 0.5, vDeep)) * smoothstep(0.55, 0.95, fine.r * 0.75 + lap * 0.22 + (1.0 - smoothstep(0.0, 0.16, vDeep)) * 0.4);
          diffuseColor.rgb = mix(wc, vec3(0.9, 0.94, 0.95), foam * 0.85);
          ${clear ? 'diffuseColor.a = mix(mix(0.5, 0.94, smoothstep(0.0, 1.5, vDeep)), 1.0, foam);' : ''}`)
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
    // the track and the ground it shapes, made together (the race makes them the same way)
    const land = landOf(c);
    const T = this.T = land.T;
    this.terrain = land.terrain;
    this.sig.track = trackSig(c);
    this.shapeGround();
    this.settleProps();
    if (!T) { this.runs = []; this.standSig = null; this.buildStands(); this.buildCrowd(); return; }   // (no road: no tribunes, nobody watching)
    const L = this.layers.road;
    const ground = decodeGround(c.ground);
    const half = T.width / 2;

    // the ribbon: asphalt with its grain, rubbered line and edge lines
    const A = asphalt();
    this.roadMat = new THREE.MeshStandardMaterial({ map: A.map, normalMap: A.normalMap, roughnessMap: A.roughnessMap, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.7, 0.7), side: THREE.DoubleSide });
    L.add(ribbon(T, -half, half, ROAD_Y, this.roadMat, 1 / T.width));
    this.buildSlopes(L, T);
    // (a bridge's deck: a span over a crossing, or road over water)
    const deck = deckOf(this.terrain, T);
    // kerbs on corners (inside always, outside on the sharp ones) and the child's own
    const kerbTex = canvasTex(64, 64, (g) => { g.fillStyle = '#c8202a'; g.fillRect(0, 0, 64, 32); g.fillStyle = '#ececec'; g.fillRect(0, 32, 64, 32); g.fillStyle = 'rgba(0,0,0,0.12)'; for (let k = 0; k < 140; k++) g.fillRect(Math.random() * 64, Math.random() * 64, 1, 1); }, [1, 1]);
    kerbTex.wrapS = kerbTex.wrapT = THREE.RepeatWrapping;
    const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.55, side: THREE.DoubleSide });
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
      for (let i = 0; i <= T.n; i++) { if (kerbOn[(i % T.n) * 2 + side] && (T.h[i % T.n] < 1 || deck[i % T.n])) run.push(i % T.n); else flush(); }
      flush();
    }
    // the start line, the grid boxes
    {
      const chk = canvasTex(128, 32, (g) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(i * 8, j * 8, 8, 8); } });
      const s = T.start;
      const line = new THREE.Mesh(new THREE.PlaneGeometry(T.width, 3).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: chk, roughness: 0.6 }));
      line.receiveShadow = true;
      line.position.set(T.x[s], T.h[s] + ROAD_Y + 0.05, T.y[s]);
      line.rotation.y = -Math.atan2(T.ty[s], T.tx[s]) + Math.PI / 2;
      L.add(line);
      for (let k = 0; k < 12; k++) {
        const g = gridSlot(T, k), p = pointAt(T, g.f, g.lat);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 3.4).rotateX(-Math.PI / 2), mat('#eeeeee', { roughness: 0.6 }));
        m.receiveShadow = true;
        m.position.set(p.x + p.tx * 2.4, p.h + ROAD_Y + 0.05, p.y + p.ty * 2.4);
        m.rotation.y = -Math.atan2(p.ty, p.tx) + Math.PI / 2;
        L.add(m);
      }
      this.buildStartGantry(L, T, s);
    }
    // bridges: pillars under the deck (their tops below it: none stands up through the road), a deck wide
    // enough to carry the kerb, and a rail on its outer edge
    const pillar = new THREE.CylinderGeometry(1.2, 1.4, 1, 8).translate(0, 0.5, 0);
    for (let i = 0; i < T.n; i += 5) {
      const water = overLake(this.terrain, T.x[i], T.y[i]);
      if ((T.h[i] < 1.5 || !isSpan(T, i)) && !water) continue; // (a raised road elsewhere stands on its earth bank)
      for (const s of [-1, 1]) {
        const px = T.x[i] + T.nx[i] * s * (half - 0.5), pz = T.y[i] + T.ny[i] * s * (half - 0.5);
        // (no pillar on the road that goes underneath)
        let onRoad = false;
        for (let j = 0; j < T.n && !onRoad; j++) onRoad = T.h[j] < T.h[i] - 3 && (T.x[j] - px) ** 2 + (T.y[j] - pz) ** 2 < (half + 2) ** 2;
        if (onRoad) continue;
        const p = new THREE.Mesh(pillar, mat('#c9c9c9'));
        const hh = T.h[i] + ROAD_Y - 0.45, foot = this.heightAt(px, pz) - 1;
        if (hh - foot < 0.3) continue;
        p.scale.y = hh - foot; p.position.set(px, foot, pz);
        L.add(p);
      }
    }
    const railIdx = [];
    for (let i = 0; i < T.n; i++) if (deck[i]) railIdx.push(i);
    if (railIdx.length) {
      const concrete = mat('#b9bcc0', { side: THREE.DoubleSide, roughness: 0.9 }), railMat = mat('#e0e0e0', { side: THREE.DoubleSide });
      for (const s of [-1, 1]) {
        const a = s * half, b = s * (half + RAIL), c = s * (half + RAIL - PARAPET);
        // the deck beside the road (the kerb lies on it), its edge beam below, and the rail on its outer edge
        L.add(ribbon(T, Math.min(a, b), Math.max(a, b), ROAD_Y - 0.01, concrete, 1, railIdx));
        L.add(ribbon(T, Math.min(a, b), Math.max(a, b), ROAD_Y - 0.02, concrete, 1, railIdx, true));
        L.add(ribbon(T, Math.min(b, c), Math.max(b, c), ROAD_Y + 1.0, railMat, 1, railIdx, true));
      }
    }
    // the pit lane, its wall and the garages
    this.buildPits(L, T);
    // barriers and catch fences on the outside of the corners, arrow boards on the sharp ones
    this.runs = this.buildBarriers(L, T);
    this.buildChevrons(L, T, this.runs);
    this.standSig = null; this.buildStands();
    this.buildCrowd();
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
    // the child's own straight-mode zones: a light blue line and a board where each begins, a thin blue line
    // along each edge of the road for as long as it lasts, and a line where it ends
    if (c.rules.overtake === 'overtake') {
      const green = basic('#22d3ee', { side: THREE.DoubleSide });
      for (const z of c.szones || []) {
        const a = wrap(T, Math.round(z.u * T.n)), len = Math.min(T.n - 1, Math.round((z.len || 150) / STEP));
        const idx = Array.from({ length: len + 1 }, (_, k) => wrap(T, a + k));
        for (const s of [-1, 1]) L.add(ribbon(T, s * (half - 1.3) - 0.25, s * (half - 1.3) + 0.25, ROAD_Y + 0.05, green, 1, idx));
        for (const [zi, w] of [[a, 1.2], [idx[len], 0.5]]) {
          const m = new THREE.Mesh(new THREE.PlaneGeometry(T.width, w).rotateX(-Math.PI / 2), green);
          m.position.set(T.x[zi], T.h[zi] + ROAD_Y + 0.06, T.y[zi]);
          m.rotation.y = -Math.atan2(T.ty[zi], T.tx[zi]) + Math.PI / 2;
          L.add(m);
        }
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, 2.4), new THREE.MeshBasicMaterial({ map: textTex('S MODE', { bg: '#22d3ee', fg: '#062a30' }), side: THREE.DoubleSide }));
        const out = Math.sign(T.k[a] || 1);
        sign.position.set(T.x[a] + T.nx[a] * out * (half + 5), T.h[a] + 3.5, T.y[a] + T.ny[a] * out * (half + 5));
        sign.rotation.y = -Math.atan2(T.ty[a], T.tx[a]) + Math.PI / 2;
        L.add(sign, box(0.3, 2.3, 0.3, '#666', sign.position.x, T.h[a], sign.position.z));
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
      const board = new THREE.Mesh(new THREE.PlaneGeometry(26, 6.5), new THREE.MeshBasicMaterial({ map: textTex((c.name || '').toUpperCase() || '🏁', { w: 1024, h: 256, bg: '#1b1b2f', fg: '#ffffff', font: '900 150px system-ui, sans-serif' }), side: THREE.DoubleSide }));
      board.position.y = 9;
      const logo = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.MeshBasicMaterial({ map: logoTex(c.sponsor), transparent: true, side: THREE.DoubleSide }));
      logo.position.set(-17, 9, 0.1);
      sign.add(board, logo, box(0.8, 6, 0.8, '#666', -10, 0, 0), box(0.8, 6, 0.8, '#666', 10, 0, 0));
      sign.position.set(T.x[s] + T.nx[s] * side * (half + 14), T.h[s], T.y[s] + T.ny[s] * side * (half + 14));
      sign.rotation.y = -Math.atan2(T.ty[s], T.tx[s]) + (side > 0 ? Math.PI : 0);
      L.add(sign);
    }
    this.markShadows('road');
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

  buildBarriers(L, T) {
    const runs = barrierRuns(this.circuit, T);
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
    const mk = (pos, uv, ind, m) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(ind); g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, m); mesh.userData.own = true; mesh.userData.ownMat = true;
      return mesh;
    };
    const blocks = mk(bpos, buv, bind, bm); blocks.material.side = THREE.DoubleSide;
    L.add(blocks, mk(fpos, fuv, find, fm));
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
    const tex = canvasTex(256, 84, (c) => {
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, 256, 84); c.fillStyle = '#e0242a';
      for (let k = 0; k < 4; k++) { const x = 14 + k * 62; c.beginPath(); c.moveTo(x, 8); c.lineTo(x + 26, 8); c.lineTo(x + 52, 42); c.lineTo(x + 26, 76); c.lineTo(x, 76); c.lineTo(x + 26, 42); c.closePath(); c.fill(); }
      c.strokeStyle = '#1b1b2f'; c.lineWidth = 6; c.strokeRect(0, 0, 256, 84);
    });
    const m = this.chevMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.6 * (this.air ? this.air.lamps : 0), side: THREE.DoubleSide, roughness: 0.6 });
    const mesh = new THREE.Mesh(g, m);
    mesh.userData.own = true; mesh.userData.ownMat = true; mesh.userData.flat = true;
    L.add(mesh);
  }

  // the spectators (crowd.js): only while racing
  // The tribunes (sim.js: standsOf): steps of concrete with painted risers, a wall in front, a rail behind;
  // the one on the start straight under a roof. Built again when the road or what stands on the plot changes.
  buildStands() {
    const T = this.T, stands = T ? standsOf(this.circuit, T, this.terrain, this.runs) : [];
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
        if (prev) for (let c = 0; c < COLS - 1; c++) ind.push(v - COLS + c, v - COLS + c + 1, v + c, v - COLS + c + 1, v + c + 1, v + c);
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
    const C = concrete();
    const pm = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: C.map, normalMap: C.normalMap, roughness: 0.85, side: THREE.DoubleSide }));
    pm.userData.flat = true;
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
  }

  // the ground under a prop (a wall: under its middle); nothing sinks into a lake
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
    this.clear('fx');
    const changing = w === 'changing', k = nightOf(time);
    const A = this.air = skyOf(w, time, {});
    setWindowGlow(A.windows);
    // rain and snow: both there when the weather may turn (how much of each is shown is the look's)
    const fall = (n, map, color, size) => {
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 160; pos[i * 3 + 1] = Math.random() * 60; pos[i * 3 + 2] = (Math.random() - 0.5) * 160; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.Points(g, new THREE.PointsMaterial({ map, color, size, transparent: true, opacity: 0.5, depthWrite: false, fog: false }));
      m.userData.own = true; m.userData.ownMat = true;
      m.frustumCulled = false;
      this.layers.fx.add(m);
      return m;
    };
    this.rainFx = changing || A.rain > 0 ? fall(5500, streak(), '#c6d4e4', 0.9) : null;
    this.snowFx = changing || A.snowing > 0 ? fall(3000, puff(), '#ffffff', 0.45) : null;
    this.flash = 0; this.flashIn = 3; this.flashT = 0;
    // reflections (a changing sky: a clear one and a closed one, made now, so that none is made in the race)
    for (const e of this.envs || []) e.dispose();
    this.envs = changing ? [this.skyEnv(lookOf(airOf('sun'), k)), this.skyEnv(lookOf(airOf('rain'), k))] : [this.skyEnv(A)];
    this.envLid = -1;
    this.applyLook(0);
    if (this.chevMat) this.chevMat.emissiveIntensity = 0.6 * A.lamps;
    if (A.lamps > 0) {
      // floodlights along the road, each with a pool of light on the asphalt (dimmer at dusk)
      const T = this.T;
      const head = new THREE.MeshBasicMaterial({ color: '#fff4d6', toneMapped: false });
      const poolMat = new THREE.MeshBasicMaterial({ map: puff(), color: '#ffdca0', transparent: true, opacity: 0.75 * A.lamps, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
      if (T) for (let i = 0; i < T.n; i += 8) {
        const out = T.k[i] > 0 ? -1 : 1, half = T.width / 2 + 4;
        const x = T.x[i] + T.nx[i] * out * half, z = T.y[i] + T.ny[i] * out * half;
        const lamp = group(cyl(0.15, 0.22, 10, '#5b6068', 6), box(1.6, 0.25, 0.7, '#3a3e44', 0, 10, 0));
        const h = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.06, 0.55), head); h.position.y = 9.98; lamp.add(h);
        lamp.position.set(x, T.h[i], z);
        lamp.rotation.y = -Math.atan2(T.ty[i], T.tx[i]);
        this.layers.fx.add(lamp);
        const pool = new THREE.Mesh(new THREE.PlaneGeometry(36, 36).rotateX(-Math.PI / 2), poolMat);
        pool.position.set(T.x[i] + T.nx[i] * out * 2, T.h[i] + ROAD_Y + 0.08, T.y[i] + T.ny[i] * out * 2);
        this.layers.fx.add(pool);
      }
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
  setQuality(q) {
    const crowd = this.quality.crowd;
    this.quality = { ...this.quality, ...q };
    this.applyShadows();
    // (a race that steps down a level sheds spectators too)
    if (this.quality.crowd !== crowd && this.look === 'race') this.buildCrowd();
  }
  applyShadows() {
    const size = this.quality.shadows, on = this.look === 'race' && size > 0;
    if (on && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    const c = this.sun.shadow.camera;
    c.left = -70; c.right = 70; c.top = 70; c.bottom = -70; c.near = 10; c.far = 1300;
    c.updateProjectionMatrix();
    this.sun.castShadow = on;
  }
  // what casts and takes shadows
  markShadows(layer) {
    this.layers[layer].traverse((o) => {
      if (!o.isMesh) return;
      const flat = o.userData.flat || layer === 'ground';
      o.castShadow = !flat && !(o.material && o.material.transparent && !o.material.alphaTest);
      o.receiveShadow = true;
    });
  }

  // ---- every frame -----------------------------------------------------------------------

  update(dt, race = null) {
    this.t += dt;
    for (const o of this.animated) {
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
    this.groundU.time.value = this.t;
    this.waterU.time.value = this.t;
    if (this.crowd && this.air) this.crowd.userData.update(this.t, this.focus, this.air.rain > 0.25, this.air.lamps);
    // the sun (and its shadows) follow the player
    const f = this.focus, cell = 140 / (this.sun.shadow.mapSize.x || 2048);
    const fx = f ? Math.round(f.x / cell) * cell : 0, fz = f ? Math.round(f.y / cell) * cell : 0, fy = f ? f.h || 0 : 0;
    this.sun.target.position.set(fx, fy, fz);
    this.sun.position.set(fx + this.sunDir.x * 600, fy + this.sunDir.y * 600, fz + this.sunDir.z * 600);
    const cam = this.camera.position;
    if (this.rainFx && this.rainFx.geometry.drawRange.count > 0) {
      const p = this.rainFx.geometry.attributes.position, a = p.array, n = this.rainFx.geometry.drawRange.count, heavy = Math.max(0, (this.air.rain - 0.6) / 0.4), fall = 40 + 18 * heavy;
      for (let i = 0; i < n; i++) {
        let y = a[i * 3 + 1] - fall * dt;
        if (y < 0) y += 60;
        a[i * 3 + 1] = y;
        // (a storm's rain is driven sideways by the wind)
        if (heavy > 0) { let x = a[i * 3] + 14 * heavy * dt; if (x > 80) x -= 160; a[i * 3] = x; }
      }
      p.needsUpdate = true;
      this.rainFx.position.set(cam.x, cam.y - 30, cam.z);
    }
    if (this.snowFx && this.snowFx.geometry.drawRange.count > 0) {
      const p = this.snowFx.geometry.attributes.position, a = p.array, n = this.snowFx.geometry.drawRange.count;
      for (let i = 0; i < n; i++) {
        let y = a[i * 3 + 1] - 6 * dt;
        if (y < 0) y += 60;
        a[i * 3 + 1] = y;
        a[i * 3] += Math.sin(this.t + i) * dt;
      }
      p.needsUpdate = true;
      this.snowFx.position.set(cam.x, cam.y - 30, cam.z);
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

const HAZE = [0, 0, 0];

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
