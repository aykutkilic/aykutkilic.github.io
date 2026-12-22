// The air: what the sky, the haze, the light and the reflections are, from two things chosen apart, the
// weather (weather.js: how much cloud, fog, rain, snow there is at this moment) and the time of day. One
// function of numbers, with no table of cases: rain at dusk, a storm clearing at night, a shower coming over a
// sunny afternoon are all points of it, and going from one to another is smooth. Pure: no three.js; colours
// are linear [r, g, b]. (After nanoprix's client/atmosphere.js and client/view.js: one palette for the sky,
// the haze and the key light, and k, the clock's continuous darkness.)
import { airOf, PREVIEW } from './weather.js?v=81d4137.12222058';

export const TIMES = ['day', 'evening', 'night'];
// how dark each is: 0 day … 1 night; the evening is the golden hour going into sunset
export const nightOf = (time) => (time === 'night' ? 1 : time === 'evening' ? 0.38 : 0);

const ss = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, k) => a + (b - a) * k;
const mix3 = (out, c, k) => { out[0] += (c[0] - out[0]) * k; out[1] += (c[1] - out[1]) * k; out[2] += (c[2] - out[2]) * k; return out; };

// the haze at the horizon: by day, under cloud, on snow, in the golden hour, at sunset, in the blue hour, at night
const HAZE = [0.36, 0.61, 0.83], CLOUD = [0.48, 0.52, 0.58], SNOW = [0.78, 0.81, 0.85], GOLD = [1.08, 0.57, 0.29], CORAL = [0.54, 0.126, 0.056];
const BLUE = [0.235, 0.353, 0.456], NIGHT_HAZE = [0.034, 0.036, 0.068], NIGHT_CLOUD = [0.048, 0.044, 0.054], FLASH = [0.75, 0.8, 0.95], MIST = [0.62, 0.65, 0.69];
// the key light: the sun at noon, in the golden hour, at sunset, through cloud, and the moon
const SUN = [1, 0.875, 0.716], SUN_GOLD = [1, 0.43, 0.125], SUN_SET = [1, 0.223, 0.064], SUN_CLOUD = [0.584, 0.658, 0.761], MOON = [0.283, 0.44, 0.847];
// where the sun stands by day (40° up, in the south-west) and where it goes down; where the moon stands
const D2R = Math.PI / 180, AZ = 215 * D2R, DAY_ELEV = 40 * D2R, WEST = [-0.995, -0.0995];
const MOON_AZ = 205 * D2R, MOON_ELEV = 38 * D2R;
export const MOON_DIR = [Math.cos(MOON_ELEV) * Math.cos(MOON_AZ), Math.sin(MOON_ELEV), Math.cos(MOON_ELEV) * Math.sin(MOON_AZ)];

// The look of the weather A (weather.js) at the darkness k, written into `out`:
//   gold, sunset, dark, late   the hour's shares (golden hour, sunset, night; `late`: the moon is the light)
//   cloud, mist                 for the sky's own picture
//   horizon [r,g,b]             the haze: the sky at the horizon, and the fog's colour
//   skySun [x,y,z]              where the sun is in the sky;  lightDir: where the light comes from (never so
//                               low that shadows run for ever: the moon's place by night)
//   sun, sunCol                 the key light;  hemi, hemiSky, hemiGround: the sky's own light;  env: reflections
//   fog [near, far]             how far one sees
//   lamps, windows 0..1         floodlights along the road, lit windows;  light: how bright smoke and spray are
//   rain, snowing, wet, snow, flash, heavy   passed on from the weather
export function lookOf(A, k, out = {}) {
  const o = A.cloud, lid = ss(o, 0.15, 0.9);
  const gold = ss(k, 0, 0.26) * (1 - ss(k, 0.30, 0.58)), sunset = ss(k, 0.24, 0.52) * (1 - ss(k, 0.55, 0.77)), dark = ss(k, 0.715, 1), late = ss(k, 0.36, 0.85);
  out.k = k; out.gold = gold; out.sunset = sunset; out.dark = dark; out.late = late; out.cloud = o; out.mist = A.fog;
  // the haze
  const h = (out.horizon = out.horizon || [0, 0, 0]);
  h[0] = HAZE[0]; h[1] = HAZE[1]; h[2] = HAZE[2];
  mix3(h, CLOUD, o); mix3(h, SNOW, A.snow * 0.45); mix3(h, MIST, A.fog * 0.8 * (1 - dark));
  mix3(h, GOLD, gold * (1 - 0.68 * o)); mix3(h, CORAL, sunset * (1 - 0.53 * o)); mix3(h, BLUE, ss(k, 0.5, 0.78)); mix3(h, NIGHT_HAZE, dark); mix3(h, NIGHT_CLOUD, dark * o);
  // the sun in the sky: down from its place at noon, and round to the west, as the evening comes
  const el = lerp(DAY_ELEV, -0.13, ss(k, 0, 0.66)), west = ss(k, 0.02, 0.42);
  let ax = lerp(Math.cos(AZ), WEST[0], west), az = lerp(Math.sin(AZ), WEST[1], west); const an = Math.hypot(ax, az) || 1; ax /= an; az /= an;
  const s = (out.skySun = out.skySun || [0, 0, 0]);
  s[0] = ax * Math.cos(el); s[1] = Math.sin(el); s[2] = az * Math.cos(el);
  // the light: the sun's own direction while it is up (kept 12° clear of the ground), the moon's by night
  const L = (out.lightDir = out.lightDir || [0, 0, 0]), ly = Math.max(0.21, s[1]), lh = Math.sqrt(1 - ly * ly);
  L[0] = lerp(ax * lh, MOON_DIR[0], late); L[1] = lerp(ly, MOON_DIR[1], late); L[2] = lerp(az * lh, MOON_DIR[2], late);
  const ln = Math.hypot(L[0], L[1], L[2]); L[0] /= ln; L[1] /= ln; L[2] /= ln;
  // its strength and colour: less through cloud and fog, golden and then red as it sets, the moon's blue after
  out.sun = Math.max(0.05, lerp(3.0 - 2.2 * ss(k, 0.1, 0.6), 0.45, late) * (1 - 0.9 * lid) * (1 - 0.4 * A.fog));
  const c = (out.sunCol = out.sunCol || [0, 0, 0]);
  c[0] = SUN[0]; c[1] = SUN[1]; c[2] = SUN[2];
  mix3(c, SUN_GOLD, gold * 0.75); mix3(c, SUN_SET, sunset * 0.5); mix3(c, SUN_CLOUD, lid * (1 - k)); mix3(c, MOON, late);
  // the sky's own light: more under cloud (it comes from everywhere), less in a storm; a little by night
  const dayHemi = 0.22 + 0.33 * lid + 0.25 * A.fog + 0.15 * A.snow - 0.25 * Math.max(0, (A.rain - 0.6) / 0.4);
  out.hemi = lerp(dayHemi, 0.42 - 0.08 * lid + 0.16 * (dayHemi - 0.22), ss(k, 0.25, 1));
  const dayEnv = 0.45 + 0.3 * lid + 0.05 * A.fog - 0.2 * Math.max(0, (A.rain - 0.6) / 0.4);
  out.env = lerp(dayEnv, lerp(0.35, dayEnv * 0.4, lid), late) * (1 - 0.1 * sunset);
  // how far one sees: by the fog in the air, a little less far by night
  const x = Math.max(0, A.fog), f = (x * 1.4) / (x + 0.4), near = 1 - 0.4 * late;   // (thick soon, with no jump as it starts)
  const fg = (out.fog = out.fog || [0, 0]);
  fg[0] = Math.exp(lerp(Math.log(700), Math.log(18), f)) * near; fg[1] = Math.exp(lerp(Math.log(4200), Math.log(280), f)) * near;
  out.lamps = out.windows = ss(k, 0.15, 0.5);
  out.light = (1 - 0.4 * lid) * lerp(1, 0.3, ss(k, 0.2, 0.9));
  out.rain = A.rain; out.snowing = A.snowing; out.wet = A.wet; out.snow = A.snow; out.flash = A.flash; out.heavy = A.rain > 0.8;
  return out;
}
// the look of a chosen weather at a chosen time of day (a changing one: fair with some cloud, until the race draws it)
export const skyOf = (weather, time, out) => lookOf(weather === 'changing' ? PREVIEW : airOf(weather), nightOf(TIMES.includes(time) ? time : 'day'), out);
// with lightning: the haze, lit for a moment
export function flashed(horizon, f, out = [0, 0, 0]) { out[0] = horizon[0]; out[1] = horizon[1]; out[2] = horizon[2]; return mix3(out, FLASH, f * 0.3); }
