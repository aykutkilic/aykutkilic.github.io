// Particles for the race: tyre smoke under hard braking and slides, dust off
// the grass and sand, spray behind cars in the rain. Soft points that grow and
// fade; one draw call for all of them.
import { THREE } from './gfx.js?v=53c9ffb.12141241';
import { puff } from './textures.js?v=53c9ffb.12141241';

export class Particles {
  constructor(max = 900) {
    this.max = max;
    this.n = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.max0 = new Float32Array(max);
    this.grow = new Float32Array(max); this.a0 = new Float32Array(max);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: puff() }, scale: { value: 400 }, light: { value: 1 } },
      vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; varying float va; varying vec3 vc;
        uniform float scale;
        void main() { va = alpha; vc = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; uniform float light; varying float va; varying vec3 vc;
        void main() { vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vc * light, t.a * va); if (gl_FragColor.a < 0.01) discard;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.c = new THREE.Color();
  }

  spawn(x, y, z, vx, vy, vz, size, grow, life, color, alpha) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.c.set(color); this.col.set([this.c.r, this.c.g, this.c.b], i * 3);
    this.size[i] = size; this.grow[i] = grow; this.life[i] = this.max0[i] = life; this.a0[i] = alpha; this.alpha[i] = alpha;
  }

  update(dt, camera, height) {
    this.mat.uniforms.scale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    let i = 0;
    while (i < this.n) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.kill(i); continue; }
      const k = i * 3, drag = Math.exp(-dt * 1.6);
      this.vel[k] *= drag; this.vel[k + 2] *= drag; this.vel[k + 1] = this.vel[k + 1] * drag + dt * 0.4;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      const f = this.life[i] / this.max0[i];
      this.alpha[i] = this.a0[i] * Math.min(1, f * 1.6) * Math.min(1, (1 - f) * 8);
      i++;
    }
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    for (const a of ['position', 'color', 'size', 'alpha']) g.attributes[a].needsUpdate = true;
  }

  // move the last one into slot i
  kill(i) {
    const j = --this.n;
    if (i === j) return;
    for (const [arr, w] of [[this.pos, 3], [this.col, 3], [this.vel, 3], [this.size, 1], [this.alpha, 1], [this.life, 1], [this.max0, 1], [this.grow, 1], [this.a0, 1]]) for (let c = 0; c < w; c++) arr[i * w + c] = arr[j * w + c];
  }

  clear() { this.n = 0; this.points.geometry.setDrawRange(0, 0); }
}

// Skid marks: where a tyre slides on the road it leaves rubber. A ring of quads, the oldest written
// over by the newest; each from where a wheel was to where it is, as dark as it slid there. One mesh,
// one draw call, lying a finger above the road. (After nanoprix's client/fx.js.)
export class SkidMarks {
  constructor(max = 1600) {
    this.max = max; this.next = 0; this.last = new Map();
    const g = new THREE.BufferGeometry(), ind = new Uint16Array(max * 6);
    this.pos = new Float32Array(max * 12); this.alpha = new Float32Array(max * 4);
    for (let k = 0; k < max; k++) ind.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4 + 2, k * 4 + 1, k * 4 + 3], k * 6);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    g.setIndex(new THREE.BufferAttribute(ind, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tint: { value: new THREE.Color('#0c0c10') } }]),
      vertexShader: `attribute float alpha; varying float va;
        #include <fog_pars_vertex>
        void main() { va = alpha; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
        }`,
      fragmentShader: `uniform vec3 tint; varying float va;
        #include <fog_pars_fragment>
        void main() { gl_FragColor = vec4(tint, va);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
  }
  clear() { this.alpha.fill(0); this.pos.fill(0); this.last.clear(); this.next = 0; this.mesh.geometry.attributes.alpha.needsUpdate = true; this.mesh.geometry.attributes.position.needsUpdate = true; }
  // a wheel (key) is at p (on the road), the car's side-to-side direction (sx, sz), the tyre's half width, how hard it slides 0..1
  mark(key, x, y, z, sx, sz, half, a) {
    const L = this.last.get(key);
    if (a <= 0.02) { if (L) L.a = 0; if (!L || (L.x - x) ** 2 + (L.z - z) ** 2 > 0.3) this.last.set(key, { x, y, z, sx, sz, a: 0 }); return; }
    if (!L) { this.last.set(key, { x, y, z, sx, sz, a }); return; }
    const d2 = (L.x - x) ** 2 + (L.z - z) ** 2;
    if (d2 < 0.16) { L.a = Math.max(L.a, a * 0.999); return; }
    if (d2 < 36) {           // (further than that it was not this wheel rolling there: the car was put back on the road)
      const k = this.next; this.next = (k + 1) % this.max;
      this.pos.set([L.x - L.sx * half, L.y, L.z - L.sz * half, L.x + L.sx * half, L.y, L.z + L.sz * half, x - sx * half, y, z - sz * half, x + sx * half, y, z + sz * half], k * 12);
      this.alpha.set([L.a, L.a, a, a], k * 4);
      const g = this.mesh.geometry; g.attributes.position.needsUpdate = true; g.attributes.alpha.needsUpdate = true;
    }
    L.x = x; L.y = y; L.z = z; L.sx = sx; L.sz = sz; L.a = a;
  }
}
