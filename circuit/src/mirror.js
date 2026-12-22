// The mirrors of the car one drives, for the view from the driver's seat: the way behind, drawn once,
// small and every other frame, as seen by a camera at the tail that looks back; each glass shows its
// part of it, the other way round. The glasses bulge: towards their rim they look further round.
// (After nanoprix's client/mirror.js.)
import { THREE } from './gfx.js?v=826cd08.12221745';

const SIDE = 50, RAD = Math.PI / 180, HALF = Math.tan(SIDE * RAD), ASPECT = 3.2;
const VS = 'attribute vec2 aP; varying vec2 vUv, vP; void main() { vUv = uv; vP = aP; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
// (the picture is drawn as the screen is, in the screen's colours: it is read back into light, and written out as everything else is)
const FS = `uniform sampler2D map; uniform float uOn; varying vec2 vUv, vP;
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
void main() {
  vec3 c = mix(vec3(0.05, 0.065, 0.075), lin(texture2D(map, vUv).rgb) * vec3(0.9, 0.94, 0.95), uOn);
  c *= 1.0 - 0.12 * dot(vP, vP);
  float e = max(abs(vP.x), abs(vP.y));
  c = mix(c, vec3(0.01), smoothstep(0.9, 0.98, e));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
export class Mirrors {
  constructor() {
    this.cam = new THREE.PerspectiveCamera((2 * Math.atan(HALF / ASPECT)) / RAD, ASPECT, 0.3, 5000);   // (as far as the eye's own camera: the sky is a long way off)
    this.map = { value: null }; this.uOn = { value: 0 }; this.n = 0; this.rt = null; this.glasses = [];
    this.mat = new THREE.ShaderMaterial({ uniforms: { map: this.map, uOn: this.uOn }, vertexShader: VS, fragmentShader: FS, toneMapped: false });
    this._vis = [];
  }
  // a glass w × h m whose middle looks `out`° to the side (left −, right +), and its rims `half`° further; it faces +z
  glass(w, h, out, half) {
    const g = new THREE.PlaneGeometry(2, 2, 12, 6), p = g.attributes.position, uv = g.attributes.uv, P = new Float32Array(p.count * 2), V = HALF / ASPECT;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), a = (out + half * x * (1 + 0.16 * x * x)) * RAD, b = (-3 + half * (h / w) * y * (1 + 0.16 * y * y)) * RAD, A = Math.max(-SIDE * RAD, Math.min(SIDE * RAD, a));
      uv.setXY(i, 0.5 - Math.tan(A) / HALF / 2, Math.max(0.002, Math.min(0.998, 0.5 + Math.tan(b) / Math.cos(A) / V / 2)));
      P[i * 2] = x; P[i * 2 + 1] = y; p.setXYZ(i, (x * w) / 2, (y * h) / 2, 0);
    }
    g.setAttribute('aP', new THREE.BufferAttribute(P, 2));
    const m = new THREE.Mesh(g, this.mat);
    m.frustumCulled = false; this.glasses.push(m);
    return m;
  }
  // the two glasses on a car's model (car.js: its mirrors stand at x 0.66, y 0.8, z ±0.72, the car facing +x)
  fit(model) {
    this.unfit();
    for (const s of [-1, 1]) {
      const m = this.glass(0.17, 0.075, s * 16, 17);
      m.position.set(0.617, 0.8, s * 0.72); m.rotation.y = -Math.PI / 2 - s * 0.06;
      (model.chassis || model.body).add(m);   // (on the springs, with the mirrors' housings)
    }
    this.model = model;
  }
  unfit() { for (const m of this.glasses) { m.parent?.remove(m); m.geometry.dispose(); } this.glasses = []; this.model = null; }
  show(on) { for (const m of this.glasses) m.visible = on; if (!on) this.uOn.value = 0; }
  dispose() { this.unfit(); if (this.rt) this.rt.dispose(); this.rt = null; this.map.value = null; }
  // draw the way behind the car (sim pose: x, y on the plot, h up, yaw) into the mirrors' picture
  render(renderer, scene, car, hide = []) {
    if (!this.glasses.length || this.n++ % 2) return;
    if (!this.rt) {
      this.rt = new THREE.WebGLRenderTarget(512, 160, { type: THREE.UnsignedByteType, samples: 0 });
      this.rt.isXRRenderTarget = true; this.rt.texture.colorSpace = THREE.SRGBColorSpace; this.rt.texture.internalFormat = 'RGBA8';
      this.map.value = this.rt.texture;
    }
    const c = this.cam, fx = Math.cos(car.yaw), fy = Math.sin(car.yaw);
    c.position.set(car.x - fx * 2.2, car.h + 0.95, car.y - fy * 2.2);
    c.lookAt(car.x - fx * 40, car.h + 0.6, car.y - fy * 40);
    c.updateMatrixWorld();
    const was = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate, xr = renderer.xr.enabled;
    const vis = this._vis; vis.length = hide.length;
    for (let i = 0; i < hide.length; i++) { vis[i] = hide[i].visible; hide[i].visible = false; }
    renderer.shadowMap.autoUpdate = false; renderer.xr.enabled = false;
    try { renderer.setRenderTarget(this.rt); renderer.render(scene, c); this.uOn.value = 1; }
    finally { renderer.xr.enabled = xr; renderer.setRenderTarget(was); renderer.shadowMap.autoUpdate = auto; for (let i = 0; i < hide.length; i++) hide[i].visible = vis[i]; }
  }
}
