// The sky's own picture: one dome drawn by one shader for every weather at every hour. The blue of the day
// going pale to the haze at the horizon, the golden hour and the red band of sunset, the blue hour, stars and
// a moon by night; clouds from a little noise, lit from the side the sun is on, thin rims glowing against it
// and their bellies dark, drawn closer into a lid as the weather closes in; the sun's disc; lightning.
// (After nanoprix's client/realism.js: its sky shader and its noise, with this game's sun and moon.)
import { THREE } from './gfx.js?v=86109f1.12311430';
import { MOON_DIR, flashed } from './atmosphere.js?v=86109f1.12311430';

function rand(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// tileable fractal value noise, size × size, 0..1
function fbmTile(size, base, octaves, seed) {
  const out = new Float32Array(size * size);
  const invSize = 1 / size;
  let amp = 0.5, total = 0;
  for (let o = 0; o < octaves; o++) {
    const cells = base << o, mask = cells - 1, r = rand(seed + o * 101);
    const grid = new Float32Array(cells * cells);
    for (let i = 0; i < grid.length; i++) grid[i] = r();
    const scale = cells * invSize;
    for (let y = 0; y < size; y++) {
      const gy = y * scale, y0 = gy | 0, y1 = (y0 + 1) & mask;
      let fy = gy - y0; fy = fy * fy * (3 - 2 * fy);
      const ify = 1 - fy, r0 = y0 * cells, r1 = y1 * cells, outRow = y * size;
      for (let x = 0; x < size; x++) {
        const gx = x * scale, x0 = gx | 0, x1 = (x0 + 1) & mask;
        let fx = gx - x0; fx = fx * fx * (3 - 2 * fx);
        const v0 = grid[r0 + x0] + (grid[r0 + x1] - grid[r0 + x0]) * fx;
        const v1 = grid[r1 + x0] + (grid[r1 + x1] - grid[r1 + x0]) * fx;
        out[outRow + x] += amp * (v0 * ify + v1 * fy);
      }
    }
    total += amp; amp *= 0.5;
  }
  const invTotal = 1 / total;
  for (let i = 0; i < out.length; i++) out[i] *= invTotal;
  return out;
}
let noiseTex = null;
// R: soft, G: finer, B: fine grain, A: another soft one
export function noiseTexture() {
  if (noiseTex) return noiseTex;
  const n = 256, ch = [fbmTile(n, 4, 5, 1), fbmTile(n, 8, 5, 2), fbmTile(n, 32, 3, 3), fbmTile(n, 4, 5, 4)];
  const d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) for (let c = 0; c < 4; c++) d[i * 4 + c] = (0.5 + 0.5 * Math.tanh((ch[c][i] - 0.5) * 3.4)) * 255; // (soft, not clamped: a clamped peak is flat)
  noiseTex = new THREE.DataTexture(d, n, n);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.needsUpdate = true;
  return noiseTex;
}

const SKY_FS = `
  // a point on the moon's disc (radius 1) → its colour: a small cartoon crescent, flat, two tones, an outline
  vec4 cartoonMoon(vec2 q) {
    float e = max(length(q) - 1.0, 0.80 - length(q - vec2(0.46, 0.20))), w = max(fwidth(q.x) * 0.9, 0.012);
    vec3 c = vec3(1.0, 0.86, 0.52);
    c = mix(c, vec3(0.86, 0.62, 0.30), smoothstep(-0.30 - w, -0.30 + w, e) * step(q.y, q.x * 0.6 - 0.05));
    c = mix(c, vec3(0.30, 0.20, 0.12), smoothstep(-0.10 - w, -0.10 + w, e));
    return vec4(c, 1.0 - smoothstep(-w, w, e));
  }
  uniform vec3 uSun, uMoon, uHorizon, uGround; uniform sampler2D uNoise;
  uniform float uGold, uSunset, uDark, uDisc, uTime, uNight, uCloud, uFlash, uMist, uGain;
  uniform bool uVolume;
  // Traverse a finite cloud layer front-to-back. Three noise planes
  // describe density in space, including the vertical profile.
  float densityAt(vec3 p) {
    float h = clamp((p.y-1.)*2.,0.,1.);
    vec2 wind = uTime * vec2(.00065,.00025);
    float mass = textureLod(uNoise,p.xz*.048+wind,0.).r;
    mass += .27*(textureLod(uNoise,p.xy*.16+wind,0.).g-.5);
    mass += .18*(textureLod(uNoise,p.zy*.32+wind,0.).b-.5);
    return smoothstep(.49-.38*uCloud,.75-.42*uCloud,mass)*4.*h*(1.-h);
  }
  vec3 cloudLayer(vec3 sky, vec3 d, vec3 warm) {
    float dy = max(.075,d.y);
    vec3 sum = vec3(0.);
    float transmission = 1.;
    for(int i=0;i<16;i++) {
      float y = 1.+(float(i)+.5)/32.;
      vec3 p = vec3(d.x*y/dy,y,d.z*y/dy);
      float rho = densityAt(p);
      if(rho < .001) continue;
      float shadow = exp(-2.*densityAt(p+uSun*.12)-densityAt(p+uSun*.29));
      float opacity = 1.-exp(-rho*.31/max(.3,dy));
      vec3 ambient = mix(vec3(.27,.34,.44),vec3(.60,.69,.78),2.*(y-1.));
      vec3 direct = vec3(1.,.95,.84)*(.8+pow(max(0.,dot(d,uSun)),14.)) + warm;
      vec3 light = ambient*(1.-.57*uCloud) + direct*shadow*(1.-.86*uCloud);
      light *= mix(vec3(1.),vec3(.26,.32,.44),max(uNight,uSunset*.68));
      sum += transmission*opacity*light;
      transmission *= 1.-opacity;
      if(transmission < .012) break;
    }
    return mix(sky,sky*transmission+sum,smoothstep(.01,.13,d.y)*(1.-uDark));
  }
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir), townLight = vec3(0.);
    float up = max(d.y, 0.0), s = clamp(dot(d, uSun), 0.0, 1.0);
    float facing = clamp(.5 + .68 * dot(d.xz, uSun.xz), .0, 1.);
    float low = uSunset * (.19 + .81 * facing);
    float overcast = smoothstep(.33, .70, uCloud) * uSunset;
    float twilight = smoothstep(.41, .82, uNight);
    vec3 zen = mix(vec3(.024, .174, .50), vec3(.017, .081, .17), twilight);
    zen = mix(zen, vec3(.005, .011, .030), uDark);
    zen = mix(zen, vec3(.039, .092, .158), uSunset);
    vec3 c = mix(uHorizon, zen, pow(up, .38));
    // a strip of warm sky low down, in the golden hour and at sunset
    vec3 band = vec3(1.52, .28, .046) * low + vec3(.77, .43, .12) * uGold * facing;
    band += vec3(.31, .099, .028) * twilight * (1. - uDark) * (.27 + .73 * facing);
    c += band * exp(-up * 14.) * (.99 - .42 * uCloud);
    c += vec3(.63, .51, .34) * pow(s, 9.) * (.34 + .52 * uGold) * (1. - twilight);
    if (uVolume && d.y > .004 && uDark < .999) {
      c = cloudLayer(c,d,band);
    } else if (d.y > .004 && uDark < .999) {
      vec2 p = d.xz / (up + .075);
      float nLo = texture2D(uNoise, p * .038 + uTime * .0006).r * .60 + texture2D(uNoise, p * .14 + uTime * .001).g * .29;
      float n = nLo + texture2D(uNoise, p * .42 + uTime * .002).b * .11;
      float cl = smoothstep(.58 - .46 * uCloud, .81 - .48 * uCloud, n) * smoothstep(.004, .10, up);
      // self-shadowing: the two broad octaves again, a step towards the sun: a sunlit side and a darker belly
      vec2 toSun = uSun.xz / max(length(uSun.xz), .2) * (.9 - .5 * max(uSun.y, 0.));
      float nS = texture2D(uNoise, (p + toSun * 1.6) * .038 + uTime * .0006).r * .60 + texture2D(uNoise, (p + toSun * 1.6) * .14 + uTime * .001).g * .29;
      float lit = clamp(.55 + (nLo - nS) * 4.2, 0., 1.);
      vec3 base = mix(vec3(.44, .55, .70), vec3(1.25, 1.20, 1.11), smoothstep(.52, .88, n));
      base = mix(base, vec3(.27, .32, .40) * (.62 + .95 * n), uCloud);
      base = mix(base, vec3(.084, .14, .207) * (.42 + .9 * n), max(twilight, .82 * uSunset));
      base *= mix(.66, 1.12, lit) * (1. - .75 * uCloud) + .75 * uCloud;
      base += band * exp(-up * 9.) * (.28 + .72 * (1. - cl)) * (.6 + .4 * lit);
      // towards the sun a cloud is backlit: its thin rims glow, its thick core goes dark against them
      float hg = max(.0406 / pow(1.49 - 1.4 * dot(d, uSun), 1.5) - .04, 0.) * (1. - twilight) * (1. - .8 * uCloud);
      base *= 1. - min(hg, 1.) * smoothstep(.5, .85, n) * .4;
      base += mix(vec3(1., .93, .82), vec3(1.15, .56, .22), max(uSunset, .6 * uGold)) * hg * 4. * cl * (1. - cl) * (.5 + .5 * lit) * .9;
      base = mix(base, vec3(.025, .024, .040) * (.44 + 1.04 * n), uDark);
      // a break under a heavy lid lets the low sun in: a ragged, backlit lower edge above the skyline
      float gap = .036 + .05 * n;
      float deck = overcast * smoothstep(gap - .014, gap + .042, up);
      vec3 underside = vec3(.026, .046, .079) * (.39 + 1.35 * n);
      underside += band * (.19 + .81 * n) * exp(-max(up - gap, 0.) * 37.);
      c = mix(c, base, cl * (.82 + .18 * uCloud));
      c = mix(c, underside, deck);
      c += band * overcast * exp(-abs(up - gap + .022) * 54.) * 1.6;
    }
    // the sun's disc and its glare
    c += mix(vec3(1., .86, .63), vec3(1., .42, .12), uSunset) * uDisc * (pow(s, 8800.) * 22. + pow(s, 122.) * .74) * (1. - twilight) * (1. - uCloud);
    if (uDark > 0.0) {
      vec3 n = c;
      n += vec3(.028, .010, .004) * exp(-up * 14.0);
      vec2 p = vec2(atan(d.z, d.x) * 46.0, d.y * 64.0), id = floor(p), f = fract(p) - 0.5;
      float h = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
      float point = length(f - (vec2(fract(h * 71.0), fract(h * 137.0)) - 0.5) * 0.6);
      float sparkle = .78 + .22 * sin(uTime * (1.0 + h * 2.0) + h * 40.0);
      n += vec3(.72, .79, .86) * (1. - smoothstep(.006, .084, point)) * step(.942, h) * sparkle * smoothstep(.10, .55, d.y) * uDisc * (1. - uMist);
      // the moon, and its glow
      float ms = max(dot(d, uMoon), 0.0);
      vec3 mr = normalize(cross(vec3(0.0, 1.0, 0.0), uMoon)), mu = cross(uMoon, mr);
      vec2 mq = vec2(dot(d, mr), dot(d, mu)) / 0.032;
      n += vec3(0.50, 0.50, 0.46) * pow(ms, 600.0) * 0.16 * max(uDisc, 0.15);
      vec4 moon = cartoonMoon(mq) * step(0.0, dot(d, uMoon)) * uDisc;
      n = mix(n, moon.rgb, moon.a);
      n = mix(n, vec3(0.020, 0.021, 0.026) * (0.7 + texture2D(uNoise, d.xz / (max(d.y, 0.0) + 0.22) * 0.06 + uTime * 0.003).r * 0.8), uCloud);
      c = mix(c, n, uDark);
    }
    if (uDark > 0.0) {
      // the town all round: its glow on the air, uneven, and its far lights along the edge of the sky
      float az = atan(d.z, d.x), town = textureLod(uNoise, vec2(az * .159155 * 2., .37), 0.).r;
      float air = (1. - uMist) * uDark;
      c += vec3(.115, .066, .034) * (.35 + 1.1 * town * town) * exp(-up * 11.) * (1. + 1.2 * uCloud) * air;
      vec2 q = vec2(az * 210., d.y * 330.), cell = floor(q), at = fract(q) - .5;
      float k = fract(sin(dot(cell, vec2(41.3, 289.1))) * 43758.5453), high = .6 + 4.6 * town * town;
      float lamp = (1. - smoothstep(.10, .34, length(at - (vec2(fract(k * 71.), fract(k * 137.)) - .5) * .4))) * step(.70, k) * step(.5, cell.y) * step(cell.y, high);
      townLight = mix(vec3(1., .62, .27), vec3(.80, .88, 1.), step(.8, fract(k * 311.))) * lamp * (.35 + .5 * fract(k * 53.)) * (.85 + .15 * sin(uTime * (1. + 3. * k) + k * 90.)) * uDisc * air;
    }
    c += vec3(0.55, 0.60, 0.75) * uFlash * (0.25 + 0.75 * smoothstep(0.0, 0.5, up));
    c = mix(c, uGround, uMist * (1.0 - 0.45 * smoothstep(0.05, 0.75, d.y)));
    c = mix(c, uGround, (1.0 - smoothstep(-.044, .018, d.y)));
    c += townLight;
    gl_FragColor = vec4(c * uGain, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// the dome (radius 1: scale it); disc 0 leaves out the sun's disc, the moon and the stars (for reflections)
export function makeSky(disc = 1) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uHorizon: { value: new THREE.Color(0.36, 0.61, 0.83) }, uGround: { value: new THREE.Color(0.36, 0.61, 0.83) }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uMoon: { value: new THREE.Vector3(...MOON_DIR) },
      uGold: { value: 0 }, uSunset: { value: 0 }, uDark: { value: 0 }, uNight: { value: 0 }, uCloud: { value: 0 }, uFlash: { value: 0 }, uMist: { value: 0 },
      uVolume: { value: false }, uNoise: { value: noiseTexture() }, uDisc: { value: disc }, uTime: { value: 0 }, uGain: { value: 1 },
    },
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: SKY_FS,
  }));
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}
// the look (atmosphere.js: lookOf) into the dome's uniforms; f: lightning now, 0..1
const tmp = [0, 0, 0];
export function setSky(U, look, f = 0) {
  flashed(look.horizon, f, tmp);
  U.uHorizon.value.setRGB(tmp[0], tmp[1], tmp[2]); U.uGround.value.setRGB(tmp[0], tmp[1], tmp[2]);
  U.uSun.value.set(look.skySun[0], look.skySun[1], look.skySun[2]);
  U.uGold.value = look.gold; U.uSunset.value = look.sunset; U.uDark.value = look.dark; U.uNight.value = look.k;
  U.uCloud.value = look.cloud; U.uFlash.value = f; U.uMist.value = Math.min(1, look.mist * 0.85);
}
