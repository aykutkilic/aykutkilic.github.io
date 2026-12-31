// Particles for the race: tyre smoke under hard braking and slides, dust off
// the grass and sand, spray behind cars in the rain. Soft points that grow and
// fade; one draw call for all of them.
import { THREE } from './gfx.js?v=f5eabec.12311148';
import { puff } from './textures.js?v=f5eabec.12311148';

export class Particles {
  constructor(max = 900) {
    this.max = max;
    this.n = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.gravity = new Float32Array(max);
    this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.max0 = new Float32Array(max);
    this.grow = new Float32Array(max); this.a0 = new Float32Array(max);
    const aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    const aCol = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    const aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    const aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', aPos);
    g.setAttribute('color', aCol);
    g.setAttribute('size', aSize);
    g.setAttribute('alpha', aAlpha);
    g.setDrawRange(0, 0);
    this._aPos = aPos; this._aCol = aCol; this._aSize = aSize; this._aAlpha = aAlpha;
    this._wasN = 0;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: puff() }, scale: { value: 400 }, light: { value: 1 } },
      vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; varying float va; varying vec3 vc;
        uniform float scale;
        void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = -mv.z; va = alpha * smoothstep(1.2, 3.2, d); vc = color; gl_PointSize = min(size * scale / max(d, 0.5), 220.0); gl_Position = projectionMatrix * mv; }`,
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

  spawn(x, y, z, vx, vy, vz, size, grow, life, color, alpha, gravity = 0) {
    if (this.n >= this.max) return;
    const i = this.n++, k = i * 3;
    this.gravity[i] = gravity;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.c.set(color);
    this.col[k] = this.c.r; this.col[k + 1] = this.c.g; this.col[k + 2] = this.c.b;
    this.size[i] = size; this.grow[i] = grow; this.life[i] = this.max0[i] = life; this.a0[i] = alpha; this.alpha[i] = alpha;
  }

  update(dt, camera, height) {
    if (this.n === 0 && this._wasN === 0) return;
    this.mat.uniforms.scale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const drag = Math.exp(-dt * 1.6);
    let i = 0;
    while (i < this.n) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.kill(i); continue; }
      const k = i * 3;
      this.vel[k] *= drag; this.vel[k + 2] *= drag; this.vel[k + 1] = this.gravity[i]
        ? this.vel[k + 1] - this.gravity[i] * dt
        : this.vel[k + 1] * drag + dt * 0.4;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      const f = this.life[i] / this.max0[i];
      const f1 = f * 1.6 < 1 ? f * 1.6 : 1, f2 = (1 - f) * 8 < 1 ? (1 - f) * 8 : 1;
      this.alpha[i] = this.a0[i] * f1 * f2;
      i++;
    }
    this._wasN = this.n;
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    if (this.n > 0) {
      const n3 = this.n * 3;
      this._aPos.clearUpdateRanges(); this._aPos.addUpdateRange(0, n3); this._aPos.needsUpdate = true;
      this._aCol.clearUpdateRanges(); this._aCol.addUpdateRange(0, n3); this._aCol.needsUpdate = true;
      this._aSize.clearUpdateRanges(); this._aSize.addUpdateRange(0, this.n); this._aSize.needsUpdate = true;
      this._aAlpha.clearUpdateRanges(); this._aAlpha.addUpdateRange(0, this.n); this._aAlpha.needsUpdate = true;
    }
  }

  // move the last one into slot i
  kill(i) {
    const j = --this.n;
    if (i === j) return;
    const i3 = i * 3, j3 = j * 3;
    this.pos[i3] = this.pos[j3]; this.pos[i3 + 1] = this.pos[j3 + 1]; this.pos[i3 + 2] = this.pos[j3 + 2];
    this.col[i3] = this.col[j3]; this.col[i3 + 1] = this.col[j3 + 1]; this.col[i3 + 2] = this.col[j3 + 2];
    this.vel[i3] = this.vel[j3]; this.vel[i3 + 1] = this.vel[j3 + 1]; this.vel[i3 + 2] = this.vel[j3 + 2];
    this.gravity[i] = this.gravity[j];
    this.size[i] = this.size[j]; this.alpha[i] = this.alpha[j];
    this.life[i] = this.life[j]; this.max0[i] = this.max0[j];
    this.grow[i] = this.grow[j]; this.a0[i] = this.a0[j];
  }

  clear() { this.n = 0; this._wasN = 0; this.points.geometry.setDrawRange(0, 0); }
}

// Skid marks: where a tyre slides on the road it leaves rubber. A ring of quads, the oldest written
// over by the newest; each from where a wheel was to where it is, as dark as it slid there. One mesh,
// one draw call, lying a finger above the road. (After nanoprix's client/fx.js.)
export class SkidMarks {
  constructor(max = 1600) {
    this.max = max; this.next = 0; this.count = 0; this.last = new Map();
    const g = new THREE.BufferGeometry(), ind = new Uint16Array(max * 6);
    this.pos = new Float32Array(max * 12); this.alpha = new Float32Array(max * 4);
    for (let k = 0; k < max; k++) ind.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4 + 2, k * 4 + 1, k * 4 + 3], k * 6);
    this._aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this._aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this._aPos);
    g.setAttribute('alpha', this._aAlpha);
    g.setIndex(new THREE.BufferAttribute(ind, 1));
    g.setDrawRange(0, 0);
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
  clear() {
    this.alpha.fill(0); this.pos.fill(0); this.last.clear(); this.next = 0; this.count = 0;
    this.mesh.geometry.setDrawRange(0, 0);
    this._aAlpha.clearUpdateRanges(); this._aAlpha.needsUpdate = true;
    this._aPos.clearUpdateRanges(); this._aPos.needsUpdate = true;
  }
  // a wheel (key) is at p (on the road), the car's side-to-side direction (sx, sz), the tyre's half width, how hard it slides 0..1
  mark(key, x, y, z, sx, sz, half, a) {
    const L = this.last.get(key);
    if (a <= 0.02) {
      if (L) { L.a = 0; if ((L.x - x) ** 2 + (L.z - z) ** 2 > 0.3) { L.x = x; L.y = y; L.z = z; L.sx = sx; L.sz = sz; } }
      else this.last.set(key, { x, y, z, sx, sz, a: 0 });
      return;
    }
    if (!L) { this.last.set(key, { x, y, z, sx, sz, a }); return; }
    const d2 = (L.x - x) ** 2 + (L.z - z) ** 2;
    if (d2 < 0.16) { L.a = Math.max(L.a, a * 0.999); return; }
    if (d2 < 36) {           // (further than that it was not this wheel rolling there: the car was put back on the road)
      const k = this.next; this.next = (k + 1) % this.max;
      if (this.count < this.max) { this.count++; this.mesh.geometry.setDrawRange(0, this.count * 6); }
      const p0 = k * 12, a0 = k * 4, pos = this.pos, alp = this.alpha;
      const lsx = L.sx * half, lsz = L.sz * half, csx = sx * half, csz = sz * half;
      pos[p0] = L.x - lsx; pos[p0 + 1] = L.y; pos[p0 + 2] = L.z - lsz;
      pos[p0 + 3] = L.x + lsx; pos[p0 + 4] = L.y; pos[p0 + 5] = L.z + lsz;
      pos[p0 + 6] = x - csx; pos[p0 + 7] = y; pos[p0 + 8] = z - csz;
      pos[p0 + 9] = x + csx; pos[p0 + 10] = y; pos[p0 + 11] = z + csz;
      alp[a0] = L.a; alp[a0 + 1] = L.a; alp[a0 + 2] = a; alp[a0 + 3] = a;
      this._aPos.addUpdateRange(p0, 12); this._aPos.needsUpdate = true;
      this._aAlpha.addUpdateRange(a0, 4); this._aAlpha.needsUpdate = true;
    }
    L.x = x; L.y = y; L.z = z; L.sx = sx; L.sz = sz; L.a = a;
  }
}
