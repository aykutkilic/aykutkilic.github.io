// The air: what the sky, the haze, the light and the reflections are, from two things chosen apart,
// the weather and the time of day. One table for each and a rule for putting them together, so rain
// at night or snow at dusk need no entry of their own. Pure: no three.js, colours as '#rrggbb'.
// (The way of composing it, and the dusk's colours, after nanoprix's client/atmosphere.js.)
export const TIMES = ['day', 'evening', 'night'];

// the weathers by day. clear: the sky itself is seen (else a lid of cloud, the dome's three colours)
const AIR = {
  sun: { clear: true, sun: 3.0, sunCol: '#fff1dc', hemi: 0.22, elev: 38, env: 0.45, fog: [700, 4200], clouds: 0.7, cloudCol: '#ffffff', light: 1 },
  rain: { sun: 0.35, sunCol: '#dfe6ee', hemi: 0.55, elev: 50, env: 0.7, fog: [120, 1100], clouds: 1, cloudCol: '#8d96a2', dome: ['#7d8794', '#a7afba', '#5d646d'], precip: 'rain', wet: true, light: 0.75 },
  snow: { sun: 0.6, sunCol: '#f4f7ff', hemi: 0.7, elev: 45, env: 0.8, fog: [160, 1300], clouds: 1, cloudCol: '#c9d0da', dome: ['#b9c3cf', '#e3e8ee', '#8a919a'], precip: 'snow', light: 0.9 },
  fog: { sun: 0.45, sunCol: '#eef0f2', hemi: 0.78, elev: 50, env: 0.8, fog: [18, 280], clouds: 0, cloudCol: '#c4c9cf', dome: ['#b3b9c0', '#cdd2d7', '#a3a9af'], light: 0.85 },
  storm: { sun: 0.2, sunCol: '#cfd6e0', hemi: 0.4, elev: 50, env: 0.55, fog: [90, 800], clouds: 1, cloudCol: '#565d68', dome: ['#474e59', '#6b737f', '#3a3f47'], precip: 'rain', heavy: true, wet: true, flash: true, light: 0.6 },
};
// the clear sky's own colours at dusk and at night (by day the physical sky model draws it)
const NIGHT_DOME = ['#03060f', '#14203b', '#05070c'];
const GOLD = '#e6a877', CORAL = '#8a4a3c', NIGHT_HAZE = '#14203b';

const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, k) => { const p = rgb(a), q = rgb(b); return hex(p.map((v, i) => v + (q[i] - v) * k)); };
const dim = (a, k) => hex(rgb(a).map((v) => v * k));

// → { physical (the sky model draws the sky; else the dome), dome [top, horizon, bottom], sunElev (°),
//     sun, sunCol, hemi, env, fog [near, far], fogCol, clouds, cloudCol, stars, moon (0..1),
//     lamps (the floodlights along the road, 0..1), windows (lit windows, 0..1), precip ('rain' |
//     'snow' | null), heavy, wet (the road), flash (lightning), light (how bright smoke and spray are) }
export function skyOf(weather, time) {
  const W = AIR[weather] || AIR.sun, clear = !!W.clear;
  time = TIMES.includes(time) ? time : 'day';
  const base = { precip: W.precip || null, heavy: !!W.heavy, wet: !!W.wet, flash: !!W.flash, fog: W.fog.slice() };
  if (time === 'day') {
    return { ...base, physical: clear, dome: W.dome || NIGHT_DOME, sunElev: W.elev, sun: W.sun, sunCol: W.sunCol, hemi: W.hemi, env: W.env, fogCol: clear ? '#b9d0e8' : W.dome[1],
      clouds: W.clouds, cloudCol: W.cloudCol, stars: 0, moon: 0, lamps: 0, windows: 0, light: W.light };
  }
  if (time === 'evening') {
    // the sun low in the west: gold light and long shadows under a clear sky; under cloud, a dimmer, warmer grey
    if (clear) {
      return { ...base, physical: true, dome: NIGHT_DOME, sunElev: 11, sun: 1.9, sunCol: '#ffb37a', hemi: 0.2, env: 0.42, fog: [520, 3400], fogCol: GOLD,
        clouds: 0.75, cloudCol: '#ffc7a3', stars: 0, moon: 0, lamps: 0.7, windows: 0.7, light: 0.7 };
    }
    const dome = W.dome.map((c) => mix(dim(c, 0.62), CORAL, 0.14));
    return { ...base, physical: false, dome, sunElev: 12, sun: W.sun * 0.6, sunCol: mix(W.sunCol, '#ffb37a', 0.5), hemi: W.hemi * 0.72, env: W.env * 0.7, fogCol: dome[1],
      clouds: W.clouds, cloudCol: mix(dim(W.cloudCol, 0.62), CORAL, 0.18), stars: 0, moon: 0, lamps: 0.8, windows: 0.8, light: W.light * 0.7 };
  }
  // night: moonlight and stars when it is clear; under cloud only what the lamps and the cloud's glow give
  if (clear) {
    return { ...base, physical: false, dome: NIGHT_DOME, sunElev: 40, sun: 0.45, sunCol: '#a9bcff', hemi: 0.42, env: 0.35, fog: [300, 2600], fogCol: NIGHT_HAZE,
      clouds: 0.25, cloudCol: '#3a4256', stars: 1, moon: 1, lamps: 1, windows: 1, light: 0.3 };
  }
  const dome = W.dome.map((c) => mix(dim(c, 0.11), NIGHT_HAZE, 0.35));
  return { ...base, physical: false, dome, sunElev: 40, sun: Math.max(0.06, W.sun * 0.4), sunCol: '#a9bcff', hemi: 0.34 + W.hemi * 0.16, env: W.env * 0.4, fogCol: dome[1],
    clouds: W.clouds * 0.5, cloudCol: mix(dim(W.cloudCol, 0.2), NIGHT_HAZE, 0.3), stars: 0, moon: 0, lamps: 1, windows: 1, light: W.light * 0.35 };
}
