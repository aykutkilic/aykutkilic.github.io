// The night's own light: the floodlights along the road, and what they light.
//
// Every material that takes light takes the lamps' too, from one picture of the plot (lamplight.js): the road, the
// cars, the barriers, the people, the trees. So a car is lit from above and from the side as it goes by, its paint
// catches the lamp, and a wet road shines under it, for the price of one look into a picture. By day it is one
// question more in each shader, and the picture is as it was.
import { THREE } from './gfx.js?v=228eb98.01010036';
import { FIELD, lampField } from './lamplight.js?v=228eb98.01010036';
import { PLOT } from './track.js?v=228eb98.01010036';

const WARM = new THREE.Color().setRGB(1, 0.9, 0.74);
const tex = new THREE.DataTexture(new Uint16Array(FIELD * FIELD * 4), FIELD, FIELD, THREE.RGBAFormat, THREE.HalfFloatType);
tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
// on: 0 none (by day) … 1; from: the world's points → the plot's (they are the same, but for the table in a headset)
const U = { lampMap: { value: tex }, lampOn: { value: 0 }, lampCol: { value: WARM.clone() }, lampFrom: { value: new THREE.Matrix4() } };
export const lampFrom = U.lampFrom.value;

const PARS = `
  uniform sampler2D lampMap; uniform float lampOn; uniform vec3 lampCol; uniform mat4 lampFrom;`;
const LIGHT = `
  #if defined( RE_Direct )
  if (lampOn > 0.0) {
    // (this point in the world, from where it is before the camera)
    vec3 lampP = cameraPosition + geometryPosition * mat3(viewMatrix) / dot(viewMatrix[0].xyz, viewMatrix[0].xyz);
    lampP = (lampFrom * vec4(lampP, 1.0)).xyz;
    vec4 lm = texture2D(lampMap, lampP.xz / ${PLOT.toFixed(1)} + 0.5);
    if (lm.r > 0.002) {
      float up = lm.a / lm.r - lampP.y;
      // (nothing over the lamps is lit by them, nor what is far under a bridge that has some)
      vec3 lit = lampCol * lampOn * lm.r * smoothstep(-0.5, 1.5, up) * (1.0 - smoothstep(17.0, 26.0, up));
      IncidentLight lamp;
      lamp.direction = normalize((viewMatrix * vec4(lm.g / lm.r, max(up, 1.5), lm.b / lm.r, 0.0)).xyz);
      lamp.color = lit; lamp.visible = true;
      RE_Direct(lamp, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      // what the lit ground and the other lamps send back, from every side
      reflectedLight.indirectDiffuse += lit * 0.2 * BRDF_Lambert(material.diffuseColor);
    }
  }
  #endif`;
const AT = '#include <lights_fragment_begin>';
function light(sh) {
  if (!sh.fragmentShader.includes(AT)) return;       // (it takes no light at all)
  Object.assign(sh.uniforms, U);
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>' + PARS).replace(AT, AT + LIGHT);
}
// Every material there is or will be: those with a shader of their own have it done after their own changes.
{
  const plain = function (sh) { light(sh); }, own = new WeakMap();
  Object.defineProperty(THREE.Material.prototype, 'onBeforeCompile', {
    configurable: true,
    get() { return own.get(this) || plain; },
    set(f) {
      const g = function (sh, r) { f.call(this, sh, r); light(sh); };
      g.toString = () => f.toString();               // (three.js tells shaders apart by this)
      own.set(this, g);
    },
  });
}

// The lamps stand in one scene, the circuit's: the globe and the other pictures of the page have none of their light.
let on = 0;
export function lightScene(scene) {
  scene.onBeforeRender = () => { U.lampOn.value = on; };
  scene.onAfterRender = () => { U.lampOn.value = 0; };
}
let field = null;
export function setLamps(lamps, strong) {
  on = lamps.length ? strong : 0;
  if (!on) return;
  field = lampField(lamps, PLOT, FIELD, field || undefined);
  const px = tex.image.data, half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < px.length; i += 4) {
    const e = field[i];
    if (!e) { px[i] = px[i + 1] = px[i + 2] = px[i + 3] = 0; continue; }
    const k = e > 1 ? (1 + 0.45 * Math.log(e)) / e : 1;       // (where many lamps meet, not as many times brighter)
    px[i] = half(e * k); px[i + 1] = half(field[i + 1] * k); px[i + 2] = half(field[i + 2] * k); px[i + 3] = half(field[i + 3] * k);
  }
  tex.needsUpdate = true;
}

// ---- the lamps to be seen ----------------------------------------------------------------------

export const MAST = { top: 11.6, reach: 2.5 };       // m: how high the lamps hang, how far over towards the road (local +z)
let _mast = null, _face = null, _mastMat = null, _faceMat = null;
function join(parts) {
  const pos = [], nor = [];
  for (const p of parts) { const g = p.index ? p.toNonIndexed() : p; pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); g.dispose(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}
function shapes() {
  if (_mast) return;
  const tilt = (g) => g.rotateX(-0.42).translate(0, MAST.top + 0.1, MAST.reach), box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  _mast = join([
    new THREE.CylinderGeometry(0.1, 0.2, MAST.top + 0.5, 8).translate(0, MAST.top / 2 + 0.25, 0), new THREE.CylinderGeometry(0.34, 0.4, 0.5, 8).translate(0, 0.25, 0),
    new THREE.CylinderGeometry(0.06, 0.09, MAST.reach + 0.3, 6).rotateX(Math.PI / 2 - 0.1).translate(0, MAST.top + 0.3, MAST.reach / 2),
    tilt(box(3.1, 0.14, 1.15, 0, 0.1, 0)), tilt(box(3.1, 0.3, 0.06, 0, 0.02, 0.58)), tilt(box(0.06, 0.3, 1.15, 1.55, 0.02, 0)), tilt(box(0.06, 0.3, 1.15, -1.55, 0.02, 0)),
  ]);
  const cells = [];
  for (let i = 0; i < 5; i++) for (const z of [-0.27, 0.27]) cells.push(tilt(box(0.5, 0.05, 0.44, (i - 2) * 0.6, 0, z)));
  _face = join(cells);
  _mastMat = new THREE.MeshStandardMaterial({ color: '#4a4f58', roughness: 0.5, metalness: 0.5 });
  _faceMat = new THREE.MeshBasicMaterial({ color: '#fff6e4', toneMapped: false, fog: false });
}

// A light's shine in the air round it: a sheet that always faces the eye, never smaller than a few pixels, so the
// far lamps of a straight are a string of lights and not nothing.
const HALO_VS = `
  uniform float uSize, uLeast, uHaze; varying vec2 vAt; varying float vFar;
  void main() {
    #ifdef USE_INSTANCING
      vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    #else
      vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    #endif
    float d = max(-c.z, 0.01);
    vFar = exp(-d * uHaze) * smoothstep(1.0, 5.0, d);
    c.xyz *= 1.0 - min(0.5, 1.3 / d);                 // (a little nearer than the lamp, which would hide it)
    c.xy += position.xy * max(uSize, uLeast * d / projectionMatrix[1][1]);
    vAt = position.xy;
    gl_Position = projectionMatrix * c;
  }`;
const HALO_FS = `
  uniform vec3 uCol; uniform float uOn; varying vec2 vAt; varying float vFar;
  void main() {
    float r = length(vAt);
    if (r > 1.0) discard;
    float shine = 0.34 * pow(1.0 - r, 2.6), core = 0.95 * exp(-r * r * 60.0);
    gl_FragColor = vec4((uCol * shine + mix(uCol, vec3(1.0), 0.6) * core) * vFar * uOn, 1.0);
  }`;
const SHEET = new THREE.PlaneGeometry(2, 2);
export function haloMat(col, size, least = 0.013) {
  const m = new THREE.ShaderMaterial({
    vertexShader: HALO_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uCol: { value: new THREE.Color(col) }, uOn: { value: 1 }, uSize: { value: size }, uLeast: { value: least }, uHaze: { value: 0.0008 } },
  });
  return m;
}
export const haloSheet = () => SHEET;

// the light seen in the air under a lamp: faint on a clear night, thick in fog
const BEAM_VS = `
  varying float vDown; varying vec3 vN, vE;
  void main() {
    vDown = uv.y;
    vec4 p = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal); vE = -p.xyz;
    gl_Position = projectionMatrix * p;
  }`;
const BEAM_FS = `
  uniform vec3 uCol; uniform float uOn, uHaze; varying float vDown; varying vec3 vN, vE;
  void main() {
    float d = length(vE), side = abs(dot(normalize(vN), vE / d));
    float a = pow(side, 2.2) * pow(1.0 - vDown, 1.7) * smoothstep(3.0, 14.0, d) * exp(-d * uHaze);
    gl_FragColor = vec4(uCol * a * uOn, 1.0);
  }`;
let _beam = null;
function beam() {
  if (_beam) return _beam;
  // (from the panel down to the light on the road; uv.y: 0 at the lamp, 1 on the ground)
  const n = 20, pos = [], nor = [], uv = [], ind = [], top = [0, MAST.top, MAST.reach, 0.9], foot = [0, 0.3, 9.5, 7.5];
  for (let k = 0; k <= n; k++) {
    const a = (k / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    for (const [q, v] of [[top, 0], [foot, 1]]) { pos.push(q[0] + c * q[3], q[1], q[2] + s * q[3]); nor.push(c * 0.88, 0.47, s * 0.88); uv.push(k / n, v); }
    if (k < n) ind.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 2, k * 2 + 1, k * 2 + 3);
  }
  _beam = new THREE.BufferGeometry();
  _beam.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); _beam.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); _beam.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  _beam.setIndex(ind);
  return _beam;
}

// a lamp in a wet road: not a spot but a long streak towards the eye, about the point where a mirror would show it
const WET_VS = `
  uniform float uHaze; varying vec2 vAt; varying float vFar; varying vec2 vOn;
  void main() {
    vec3 lamp = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float top = ${MAST.top.toFixed(1)}, road = lamp.y - top + 0.18, h = cameraPosition.y - road;
    vec2 to = lamp.xz - cameraPosition.xz; float d = max(length(to), 0.1); to /= d;
    float at = d * max(h, 0.05) / (max(h, 0.05) + top), near = at * 0.42, far = at + (d - at) * 0.5;
    float a = mix(near, far, position.y * 0.5 + 0.5), peak = (at - near) / (far - near);
    vec2 p = cameraPosition.xz + to * a + vec2(-to.y, to.x) * position.x * (0.22 + a * 0.035);
    vAt = vec2(position.x, position.y * 0.5 + 0.5 - peak); vOn = p;
    vFar = exp(-d * uHaze) * smoothstep(0.2, 1.0, h) * (1.0 - smoothstep(9.0, 20.0, h)) * smoothstep(4.0, 12.0, d);
    vec4 c = viewMatrix * vec4(p.x, road, p.y, 1.0);
    c.xyz *= 0.985;                                   // (over the road, not in it)
    gl_Position = projectionMatrix * c;
  }`;
const WET_FS = `
  uniform vec3 uCol; uniform float uOn; varying vec2 vAt; varying float vFar; varying vec2 vOn;
  void main() {
    float x = vAt.x + 0.16 * sin(vOn.x * 5.1 + 1.7 * sin(vOn.y * 3.7)) * (0.4 + abs(vAt.y));
    float y = vAt.y < 0.0 ? vAt.y / 0.5 : vAt.y / 0.7;
    float a = exp(-x * x * 7.0) * pow(max(0.0, 1.0 - abs(y)), 1.8) * (1.0 - smoothstep(0.8, 1.0, abs(vAt.x)));
    gl_FragColor = vec4(uCol * a * vFar * uOn, 1.0);
  }`;

// masts: [{ x, y, z, ry }], local +z towards the road. Five draws for all of them, however many there are.
export function buildMasts(masts) {
  shapes();
  const g = new THREE.Group(), n = masts.length, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), at = new THREE.Vector3();
  const halo = haloMat(WARM, 3.4), light = new THREE.ShaderMaterial({
    vertexShader: BEAM_VS, fragmentShader: BEAM_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uCol: { value: WARM.clone() }, uOn: { value: 0.05 }, uHaze: { value: 0.004 } },
  });
  const wet = new THREE.ShaderMaterial({
    vertexShader: WET_VS, fragmentShader: WET_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uCol: { value: WARM.clone() }, uOn: { value: 0 }, uHaze: { value: 0.004 } },
  });
  const meshes = { mast: new THREE.InstancedMesh(_mast, _mastMat, n), face: new THREE.InstancedMesh(_face, _faceMat, n), halo: new THREE.InstancedMesh(SHEET, halo, n), beam: new THREE.InstancedMesh(beam(), light, n), wet: new THREE.InstancedMesh(SHEET, wet, n) };
  masts.forEach((l, i) => {
    q.setFromAxisAngle(up, l.ry); m4.compose(p.set(l.x, l.y, l.z), q, one);
    meshes.mast.setMatrixAt(i, m4); meshes.face.setMatrixAt(i, m4); meshes.beam.setMatrixAt(i, m4);
    at.set(0, MAST.top, MAST.reach).applyMatrix4(m4); m4.makeTranslation(at.x, at.y, at.z); meshes.halo.setMatrixAt(i, m4); meshes.wet.setMatrixAt(i, m4);
  });
  for (const [k, o] of Object.entries(meshes)) { o.computeBoundingSphere(); if (k !== 'mast' && k !== 'face') { o.userData.ownMat = true; o.boundingSphere.radius += 40; } g.add(o); }
  meshes.mast.castShadow = true;
  meshes.wet.frustumCulled = false; meshes.wet.renderOrder = 1;      // (it lies wherever the eye is)
  meshes.beam.renderOrder = 3; meshes.halo.renderOrder = 4;
  g.userData = { halo, beam: light, beamMesh: meshes.beam, wetMesh: meshes.wet };
  return g;
}
// how thick the air is: the shine grows in fog and rain, and does not reach as far
export function hazeOn(g, on, fog, rain, road = 0) {
  const { halo, beam: b, wetMesh } = g.userData, wet = Math.min(1, fog + rain * 0.35);
  halo.uniforms.uOn.value = on; halo.uniforms.uSize.value = 3.4 + 5 * wet; halo.uniforms.uHaze.value = 0.0008 + 0.007 * fog;
  wetMesh.visible = road > 0.03; wetMesh.material.uniforms.uOn.value = on * 0.62 * road; wetMesh.material.uniforms.uHaze.value = 0.004 + 0.007 * fog;
  b.uniforms.uOn.value = on * (0.045 + 0.16 * wet); b.uniforms.uHaze.value = 0.003 + 0.007 * fog;
}
