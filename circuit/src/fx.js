// Particles for the race: tyre smoke under hard braking and slides, dust off
// the grass and sand, spray behind cars in the rain. Soft points that grow and
// fade; one draw call for all of them.
import { THREE } from './gfx.js?v=abf9a03.12131900';
import { puff } from './textures.js?v=abf9a03.12131900';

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
