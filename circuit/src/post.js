// The look of the race on a machine with power to spare. The scene is drawn into a picture exactly
// as it would be drawn on the screen (same colours, same blending: nothing looks different for
// being drawn this way), and then, in a few passes over it,
//   – corners and the ground under things are darkened a little, as places that see less of the sky
//     are (ambient occlusion, from the picture's depths alone, at half size);
//   – what is as bright as the screen can show (lamps, lit windows, the low sun, the moon) glows
//     into what is around it: a little by day, more as it gets dark;
//   – a touch more colour, darker corners, and a little grain against banding.
// (The passes and their shaders after nanoprix's client/realism.js, less its tilt-shift, its
// automatic exposure and its mist; lengths here are metres. Its picture keeps lights brighter than
// white, which this game's see-through things, painted to be blended on the screen, do not suit.)
import { INDIRECT, MASK_VERTEX, MASK_FRAGMENT } from './ultra.js?v=86109f1.12311430';
import { THREE } from './gfx.js?v=86109f1.12311430';

const QUAD_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const AO_FS = `
  #include <common>
  uniform sampler2D tDepth; uniform vec4 uProjInfo; uniform vec2 uRes, uFull; uniform float uRadius, uProjY; varying vec2 vUv;
  // Reconstruct view-space XYZ from depth in 4 scalar ops instead of mat4 * vec4
  vec3 posFrom(vec2 uv, float z) {
    float zn = z * 2.0 - 1.0;
    float vz = -uProjInfo.w / (zn + uProjInfo.z);
    vec2 ndc = uv * 2.0 - 1.0;
    return vec3(ndc * (-vz) * uProjInfo.xy, vz);
  }
  vec3 at(vec2 uv) {
    uv = (floor(uv * uFull) + 0.5) / uFull;
    return posFrom(uv, texture2D(tDepth, uv).x);
  }
  void main() {
    vec2 uv0 = (floor(vUv * uFull) + 0.5) / uFull;
    float z0 = texture2D(tDepth, uv0).x;
    if (z0 > 0.99999) { gl_FragColor = vec4(1.0); return; }
    vec3 p = posFrom(uv0, z0);
    if (-p.z > 420.0) { gl_FragColor = vec4(1.0); return; }   // (far off it could not be told from noise, and is not shown)
    vec2 e = 1.0 / uRes;
    vec3 r = at(vUv + vec2(e.x, 0.0)) - p, l = p - at(vUv - vec2(e.x, 0.0)), u = at(vUv + vec2(0.0, e.y)) - p, b = p - at(vUv - vec2(0.0, e.y));
    vec3 dx = abs(r.z) < abs(l.z) ? r : l, dy = abs(u.z) < abs(b.z) ? u : b;
    vec3 n = normalize(cross(dx, dy));
    float px = uRadius * uProjY * 0.5 * uRes.y / -p.z;
    px = clamp(px, 3.0, uRes.y * 0.12);
    float rot = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    float occ = 0.0;
    const int N = 12;
    for (int i = 0; i < N; i++) {
      float a = float(i) * 2.399963 + rot, k = (float(i) + 0.5) / float(N);
      vec3 v = at(vUv + vec2(cos(a), sin(a)) * k * px * e) - p;
      float d2 = dot(v, v);
      occ += max(0.0, dot(v, n) - 0.02 - 0.0012 * abs(p.z)) / (d2 + 0.1) * smoothstep(uRadius * uRadius * 1.6, 0.0, d2);
    }
    gl_FragColor = vec4(clamp(1.0 - occ * 0.15 * uRadius, 0.0, 1.0), 0.0, 0.0, 1.0);
  }`;
const AO_BLUR_FS = `
  uniform sampler2D tMap, tDepth; uniform vec2 uStep; uniform float uNear, uFar; varying vec2 vUv;
  float dist(vec2 uv) { float z = texture2D(tDepth, uv).x; return uNear * uFar / (uFar - z * (uFar - uNear)); }
  void main() {
    float d0 = dist(vUv);
    float invD = 1.0 / (0.0028 * d0);
    float sum = texture2D(tMap, vUv).r;
    float w = 1.0;
    vec2 s1 = uStep, s2 = uStep * 2.0, s3 = uStep * 3.0, s4 = uStep * 4.0;
    float k;
    k = 0.894839 * exp(-abs(dist(vUv + s1) - d0) * invD); sum += texture2D(tMap, vUv + s1).r * k; w += k;
    k = 0.894839 * exp(-abs(dist(vUv - s1) - d0) * invD); sum += texture2D(tMap, vUv - s1).r * k; w += k;
    k = 0.641180 * exp(-abs(dist(vUv + s2) - d0) * invD); sum += texture2D(tMap, vUv + s2).r * k; w += k;
    k = 0.641180 * exp(-abs(dist(vUv - s2) - d0) * invD); sum += texture2D(tMap, vUv - s2).r * k; w += k;
    k = 0.367879 * exp(-abs(dist(vUv + s3) - d0) * invD); sum += texture2D(tMap, vUv + s3).r * k; w += k;
    k = 0.367879 * exp(-abs(dist(vUv - s3) - d0) * invD); sum += texture2D(tMap, vUv - s3).r * k; w += k;
    k = 0.169013 * exp(-abs(dist(vUv + s4) - d0) * invD); sum += texture2D(tMap, vUv + s4).r * k; w += k;
    k = 0.169013 * exp(-abs(dist(vUv - s4) - d0) * invD); sum += texture2D(tMap, vUv - s4).r * k; w += k;
    gl_FragColor = vec4(sum / max(w, 1e-4), 0.0, 0.0, 1.0);
  }`;
const BLOOM_BLUR_FS = `
  uniform sampler2D tMap; uniform vec2 uStep; varying vec2 vUv;
  void main() {
    vec2 o1 = uStep * 1.41743, o2 = uStep * 3.31480;
    vec3 sum = min(texture2D(tMap, vUv).rgb, vec3(60.0)) * 0.194332;
    sum += (min(texture2D(tMap, vUv + o1).rgb, vec3(60.0)) + min(texture2D(tMap, vUv - o1).rgb, vec3(60.0))) * 0.298498;
    sum += (min(texture2D(tMap, vUv + o2).rgb, vec3(60.0)) + min(texture2D(tMap, vUv - o2).rgb, vec3(60.0))) * 0.104336;
    gl_FragColor = vec4(sum, 1.0);
  }`;
const LIN = 'vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }';
const BRIGHT_FS = `
  uniform sampler2D tMap; varying vec2 vUv;
  ${LIN}
  void main() {
    vec3 c = texture2D(tMap, vUv).rgb;
    gl_FragColor = vec4(lin(c) * smoothstep(0.9, 1.0, max(c.r, max(c.g, c.b))), 1.0);
  }`;
const FINAL_FS = `
  uniform sampler2D tMap, tAo, tBloom, tDepth; uniform float uAo, uTime, uNear, uFar, uBloom, uGrade; uniform vec2 uAoRes; varying vec2 vUv;
  ${LIN}
  float dist(vec2 uv) { float z = texture2D(tDepth, uv).x; return uNear * uFar / (uFar - z * (uFar - uNear)); }
  #ifdef ULTRA
    ${INDIRECT}
  #endif
  // half-size occlusion, taken only from neighbours on the same surface
  float occlusion(float d0) {
    vec2 p = vUv * uAoRes - 0.5, b = floor(p), f = p - b;
    float sum = 0.0, w = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(float(i - (i / 2) * 2), float(i / 2)), uv = (b + o + 0.5) / uAoRes, k2 = mix(1.0 - f, f, o);
      float k = (k2.x * k2.y + 0.02) / (0.0015 * d0 + abs(dist(uv) - d0));
      sum += texture2D(tAo, uv).r * k; w += k;
    }
    return sum / w;
  }
  void main() {
    vec3 c = lin(texture2D(tMap, vUv).rgb);
    #ifdef ULTRA
      vec3 point = viewAt(vUv);
      vec3 surface = normalize(cross(dFdx(point), dFdy(point)));
      if (-point.z < 90.) {
        c += bounce(point,surface,c)*(1.-smoothstep(45.,90.,-point.z));
        if (wet > .02) c = reflectRoad(point,c);
      }
    #endif
    if (uAo > 0.0) {
      float d0 = dist(vUv);
      if (d0 < 400.0) {
        float ao = mix(1.0, occlusion(d0), uAo * (1.0 - smoothstep(170.0, 400.0, d0)));
        c *= mix(vec3(ao), vec3(1.0), vec3(0.10, 0.07, 0.04) * (1.0 - ao));   // (shade is a little warm, not grey)
      }
    }
    c += texture2D(tBloom, vUv).rgb * uBloom;
    c = min(c, vec3(1.0));
    // a touch more colour, and darker corners
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = max(vec3(0.0), mix(vec3(luma), c, 1.0 + 0.14 * uGrade * (1.0 - luma)));
    vec2 q = vUv - 0.5;
    c *= 1.0 - dot(q, q) * 0.14 * uGrade;
    c = mix(c * 12.92, 1.055 * pow(max(c, 1e-4), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    c += (fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.006;
    gl_FragColor = vec4(c, 1.0);
  }`;

export class Post {
  constructor(renderer) {
    this.r = renderer;
    this.clearColor = new THREE.Color();
    this.bloom = 0.2; this.aoOn = 1; this.grade = 1;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    const mat = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: QUAD_VS, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
    const u = (v) => ({ value: v });
    this.ao = mat(AO_FS, { tDepth: u(null), uProjInfo: u(new THREE.Vector4()), uProjY: u(1), uRes: u(new THREE.Vector2()), uFull: u(new THREE.Vector2()), uRadius: u(2.4) });
    this.aoBlur = mat(AO_BLUR_FS, { tMap: u(null), tDepth: u(null), uStep: u(new THREE.Vector2()), uNear: u(1), uFar: u(100) });
    this.bloomBlur = mat(BLOOM_BLUR_FS, { tMap: u(null), uStep: u(new THREE.Vector2()) });
    this.bright = mat(BRIGHT_FS, { tMap: u(null) });
    this.final = mat(FINAL_FS, { tMap: u(null), tAo: u(null), tBloom: u(null), tDepth: u(null), uNear: u(1), uFar: u(100), uAoRes: u(new THREE.Vector2()), uAo: u(1), uBloom: u(0.2), uGrade: u(1), uTime: u(0) });
  }
  setUltra(on) {
    if (on === !!this.ultra) return;
    this.ultra = on;
    if (!on) {
      this.mask?.dispose(); this.mask = null;
      this.ribbon.material.dispose(); this.ribbon = null;
      this.composite.dispose(); this.composite = null;
      return;
    }
    this.composite = new THREE.ShaderMaterial({
      vertexShader: QUAD_VS, fragmentShader: FINAL_FS, depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.composite.defines = { ULTRA: 1 };
    // Share existing uniforms, never clone render-target textures.
    this.composite.uniforms = { ...this.final.uniforms, proj: { value: new THREE.Vector2() }, wet: { value: 0 }, floodlit: { value: 0 }, tRoad: { value: null } };
    this.ribbon = new THREE.Mesh(undefined, new THREE.ShaderMaterial({
      vertexShader: MASK_VERTEX, fragmentShader: MASK_FRAGMENT, side: THREE.DoubleSide,
      uniforms: { depthMap: { value: null }, pixel: { value: new THREE.Vector2() }, wet: { value: 0 } },
    }));
  }
  roadMask(camera, road, wet) {
    const F = this.composite.uniforms, pe = camera.projectionMatrix.elements;
    F.proj.value.set(pe[0], pe[5]);
    F.wet.value = road ? wet : 0; F.floodlit.value = this.floodlit || 0;
    if (F.wet.value <= .02) return;
    this.mask ??= new THREE.WebGLRenderTarget(this.w, this.h, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const M = this.ribbon.material.uniforms;
    M.depthMap.value = this.main.depthTexture;
    M.pixel.value.set(1 / this.w, 1 / this.h);
    M.wet.value = wet;
    this.ribbon.geometry = road.geometry;
    const r = this.r, alpha = r.getClearAlpha(), color = r.getClearColor(this.clearColor);
    r.setRenderTarget(this.mask);
    r.setClearColor(0, 0);
    try { r.render(this.ribbon, camera); }
    finally { r.setClearColor(color, alpha); }
    F.tRoad.value = this.mask.texture;
  }
  warm() {
    for (const m of [this.ao, this.aoBlur, this.bloomBlur, this.bright, this.composite || this.final]) {
      this.quad.material = m;
      this.r.compile(this.quad, this.cam);
    }
  }
  setSize(w, h, samples = 4) {
    if (w * h > 2.7e6) samples = Math.min(samples, 2); // (so many pixels that two to each will do)
    if (this.main && this.w === w && this.h === h && this.main.samples === samples) return;
    this.dispose();
    this.w = w; this.h = h;
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.main = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, samples, depthTexture });
    // (drawn as the screen is: the film curve and the screen's colours already in it, and no second set of shaders)
    this.main.isXRRenderTarget = true; this.main.texture.colorSpace = THREE.SRGBColorSpace;
    this.main.texture.internalFormat = 'RGBA8';   // (plain bytes, for the picture and for its many-sampled buffer alike: they are copied one into the other)
    const half = (k, opts) => new THREE.WebGLRenderTarget(Math.max(2, w >> k), Math.max(2, h >> k), { depthBuffer: false, ...opts });
    // (soft things need few pixels, fewer still on a dense screen)
    const dense = w * h > 4e6 ? 1 : 0;
    const aoOpts = { type: THREE.UnsignedByteType, format: THREE.RedFormat, internalFormat: 'R8' };
    this.ao1 = half(1 + dense, aoOpts); this.ao2 = half(1 + dense, aoOpts);
    this.b1 = half(2 + dense, { type: THREE.HalfFloatType }); this.b2 = half(2 + dense, { type: THREE.HalfFloatType });
  }
  pass(material, target) { this.quad.material = material; this.r.setRenderTarget(target); this.r.render(this.quad, this.cam); }
  // the scene through the camera, onto the screen
  render(scene, camera, road, wet = 0) {
    const r = this.r, size = r.getDrawingBufferSize(SIZE);
    this.setSize(size.x, size.y);
    r.setRenderTarget(this.main);
    r.render(scene, camera);
    if (this.ultra) this.roadMask(camera, road, wet);
    const depth = this.main.depthTexture;
    if (this.aoOn) {
      const A = this.ao.uniforms, AB = this.aoBlur.uniforms, pe = camera.projectionMatrix.elements;
      A.tDepth.value = depth;
      A.uProjInfo.value.set(1 / pe[0], 1 / pe[5], pe[10], pe[14]);
      A.uProjY.value = pe[5];
      A.uRes.value.set(this.ao1.width, this.ao1.height); A.uFull.value.set(this.w, this.h);
      this.pass(this.ao, this.ao1);
      AB.tDepth.value = depth; AB.uNear.value = camera.near; AB.uFar.value = camera.far;
      AB.tMap.value = this.ao1.texture; AB.uStep.value.set(1 / this.ao1.width, 0); this.pass(this.aoBlur, this.ao2);
      AB.tMap.value = this.ao2.texture; AB.uStep.value.set(0, 1 / this.ao1.height); this.pass(this.aoBlur, this.ao1);
    }
    this.bright.uniforms.tMap.value = this.main.texture; this.pass(this.bright, this.b1);
    const BB = this.bloomBlur.uniforms;
    for (const k of [1, 2.5]) {
      BB.tMap.value = this.b1.texture; BB.uStep.value.set(k / this.b1.width, 0); this.pass(this.bloomBlur, this.b2);
      BB.tMap.value = this.b2.texture; BB.uStep.value.set(0, k / this.b1.height); this.pass(this.bloomBlur, this.b1);
    }
    const F = this.final.uniforms;
    F.tMap.value = this.main.texture; F.tAo.value = this.ao1.texture; F.tBloom.value = this.b1.texture; F.tDepth.value = depth;
    F.uNear.value = camera.near; F.uFar.value = camera.far; F.uAoRes.value.set(this.ao1.width, this.ao1.height);
    F.uAo.value = this.aoOn; F.uBloom.value = this.bloom; F.uGrade.value = this.grade; F.uTime.value = (performance.now() / 50) % 97;
    this.pass(this.composite || this.final, null);
  }
  dispose() {
    for (const t of [this.main, this.ao1, this.ao2, this.b1, this.b2, this.mask]) {
      t?.depthTexture?.dispose();
      t?.dispose();
    }
    this.main = this.ao1 = this.ao2 = this.b1 = this.b2 = this.mask = null;
    if (this.ultra) {
      this.composite.uniforms.tRoad.value = null;
      this.ribbon.material.uniforms.depthMap.value = null;
    }
  }
}
const SIZE = new THREE.Vector2();
