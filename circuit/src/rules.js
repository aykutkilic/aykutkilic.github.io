// Race rules: data, not code. A preset fills every field; the player (or the
// room's host) can change any of them afterwards. The sim reads only these.

import { SEASONS } from './weather.js?v=3ebeea7.01011127';

export const COMPOUNDS = {
  soft: { grip: 1.07, wear: 1.6, color: '#ff3b3b', top: 1.0 },
  medium: { grip: 1.0, wear: 1.0, color: '#ffd23b', top: 1.0 },
  hard: { grip: 0.95, wear: 0.55, color: '#f4f4f4', top: 1.0 },
  inter: { grip: 0.9, wear: 0.9, color: '#3bd16f', top: 0.97 },
  wet: { grip: 0.82, wear: 0.8, color: '#3b8bff', top: 0.94 },
};

export const PRESETS = {
  // the one a six-year-old wants: nothing to lose, lots of boost
  fun: {
    laps: 3, ai: 5, aiLevel: 'easy', catchup: true,
    tyreWear: 0, pitRequired: false, fuel: false, compounds: ['soft', 'medium', 'hard'],
    overtake: 'none', boost: true, boostRegen: 1.6,
    damage: false, collisions: 'bumper', offTrack: 'gentle',
    assist: 'full', autoThrottle: true, weather: 'sun', flags: true, safetyCar: 'both',
  },
  // 2026: no DRS – Overtake mode (extra electric power when within a second
  // of the car ahead at a detection point) and a battery Boost button
  y2026: {
    laps: 5, ai: 9, aiLevel: 'normal', catchup: false,
    tyreWear: 1, pitRequired: true, fuel: true, compounds: ['soft', 'medium', 'hard'],
    overtake: 'overtake', boost: true, boostRegen: 1,
    damage: false, collisions: 'bumper', offTrack: 'normal',
    assist: 'medium', autoThrottle: false, weather: 'sun', flags: true, safetyCar: 'both',
  },
  // the DRS years: a flap opens on the straights when you're close
  drs: {
    laps: 5, ai: 9, aiLevel: 'normal', catchup: false,
    tyreWear: 1, pitRequired: true, fuel: true, compounds: ['soft', 'medium', 'hard'],
    overtake: 'drs', boost: false, boostRegen: 1,
    damage: false, collisions: 'bumper', offTrack: 'normal',
    assist: 'medium', autoThrottle: false, weather: 'sun', flags: true, safetyCar: 'both',
  },
  // old school: no helpers at all, tyres last the whole race
  classic: {
    laps: 4, ai: 9, aiLevel: 'normal', catchup: false,
    tyreWear: 0.5, pitRequired: false, fuel: true, compounds: ['medium'],
    overtake: 'none', boost: false, boostRegen: 1,
    damage: true, collisions: 'bumper', offTrack: 'normal',
    assist: 'medium', autoThrottle: false, weather: 'sun', flags: true, safetyCar: 'both',
  },
  // just you and one friend (or one computer car)
  duel: {
    laps: 3, ai: 1, aiLevel: 'normal', catchup: true,
    tyreWear: 0, pitRequired: false, fuel: false, compounds: ['soft', 'medium', 'hard'],
    overtake: 'overtake', boost: true, boostRegen: 1.2,
    damage: false, collisions: 'bumper', offTrack: 'gentle',
    assist: 'high', autoThrottle: false, weather: 'sun', flags: true, safetyCar: 'both',
  },
};
export const PRESET_ORDER = ['fun', 'y2026', 'drs', 'classic', 'duel'];

export const AI_LEVELS = { easy: 0.8, normal: 0.9, pro: 0.985 };
export const OVERTAKE = ['none', 'overtake', 'drs'];
// (changing: a spell of one after another through the race, by the season and the city's climate: weather.js)
export const WEATHER = ['sun', 'rain', 'snow', 'fog', 'storm', 'changing'];
export { SEASONS };
export const TIMES = ['day', 'evening', 'night'];     // the time of day, chosen apart from the weather
// The tyres there are in the pits: the rules' own, and rain tyres when the weather can turn.
export const tyresOf = (rules) => (rules.weather === 'changing' ? [...new Set([...rules.compounds, 'inter', 'wet'])] : rules.compounds);
// The 2026 cars (the rules with Overtake mode) have wings that move: flat along the straights (straight mode),
// up again for the corners (corner mode).
export const activeAero = (rules) => rules.overtake === 'overtake';
// is there anything to come into the pits for?
export const pitsOpen = (rules) => rules.tyreWear > 0 || rules.pitRequired || rules.damage || rules.fuel || rules.weather === 'changing';
// How many laps a full tank lasts: two thirds of the race, nearly (so a race of three laps or more needs one
// stop for fuel, and one is enough wherever the pit entry lies), whatever the track's length. A sprint of one
// or two laps is driven on the one tank: a stop would be half the race.
export const tankLaps = (rules) => (rules.laps <= 2 ? Math.max(1.3, rules.laps * 1.2) : rules.laps * 0.65);
export const SAFETY = ['off', 'vsc', 'sc', 'both'];   // after a big crash: a Virtual Safety Car, a Safety Car, either
export const COLLISIONS = ['bumper', 'ghost'];
// Driving aids, from a six-year-old's first race to none at all. The car is the same car at every
// level (same tyres, same engine): the aids are the ones real cars have had, doing part of the driving.
//   steer   the steering never asks the front tyres for more than they can give, and turns into a slide
//   rateControl  tracks the driver's turn request, easing off the gas near the grip limit
//   follow  the car follows the racing line; the wheel only moves it across the road
//   keep    nearing the edge of the road, the wheel is turned back (lane keeping)
//   brake   brakes by itself for the corner ahead, to `pace` of the grip there is (the more help,
//           the more is kept in hand: a driver who brakes for themselves can be quicker)
//   abs     the wheels don't lock under braking;  tc: they don't spin under power
//   esc     brakes single wheels to stop a spin
//   line    the racing line on the road: 2 all of it, coloured by braking; 1 the braking zones only
//   pit     the car goes into the pits by itself when the crew calls it in (others are told, and choose)
//   modes   the car uses Overtake mode when it has it and lays its wings flat in a straight-mode zone by
//           itself (without it the driver presses for each: from Medium on, the modes are the driver's)
export const ASSISTS = ['full', 'high', 'medium', 'low', 'off'];
const AIDS = {
  full: { steer: true, follow: true, keep: true, brake: true, pace: 0.86, abs: true, tc: true, esc: true, line: 2, pit: true, modes: true },
  high: { steer: true, follow: false, keep: true, brake: true, pace: 0.92, abs: true, tc: true, esc: true, line: 2, pit: true, modes: true },
  medium: { steer: true, rateControl: true, follow: false, keep: false, brake: false, abs: true, tc: true, esc: true, line: 2 },
  low: { steer: false, follow: false, keep: false, brake: false, abs: true, tc: true, esc: false, line: 1 },
  off: { steer: false, follow: false, keep: false, brake: false, abs: false, tc: false, esc: false, line: 0 },
};
export const aidsOf = (rules) => AIDS[rules && rules.assist] || AIDS.medium;
// (the computer's drivers: good hands, and the electronics every modern car has)
export const AI_AIDS = { steer: true, follow: false, brake: false, abs: true, tc: true, esc: true, line: 0 };
export const OFFTRACK = ['gentle', 'normal'];

export function makeRules(preset = 'fun', over = {}) {
  return sanitizeRules({ preset, ...(PRESETS[preset] || PRESETS.fun), ...over });
}

const pick = (v, list, d) => (list.includes(v) ? v : d);
const num = (v, a, b, d) => (Number.isFinite(+v) ? Math.min(b, Math.max(a, +v)) : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

// whatever came in (a share link, a room's host) → valid rules
export function sanitizeRules(r) {
  r = r && typeof r === 'object' ? r : {};
  const preset = pick(r.preset, PRESET_ORDER, 'fun');
  const base = PRESETS[preset];
  const compounds = Array.isArray(r.compounds) ? r.compounds.filter((c) => typeof c === 'string' && Object.hasOwn(COMPOUNDS, c)) : base.compounds;
  return {
    preset,
    laps: Math.round(num(r.laps, 1, 30, base.laps)),
    ai: Math.round(num(r.ai, 0, 11, base.ai)),
    aiLevel: pick(r.aiLevel, Object.keys(AI_LEVELS), base.aiLevel),
    catchup: bool(r.catchup, base.catchup),
    tyreWear: num(r.tyreWear, 0, 3, base.tyreWear),
    pitRequired: bool(r.pitRequired, base.pitRequired),
    // (circuits saved before there was fuel race without it)
    fuel: bool(r.fuel, false),
    compounds: compounds.length ? [...new Set(compounds)] : ['medium'],
    overtake: pick(r.overtake, OVERTAKE, base.overtake),
    boost: bool(r.boost, base.boost),
    boostRegen: num(r.boostRegen, 0.2, 3, base.boostRegen),
    damage: bool(r.damage, base.damage),
    collisions: pick(r.collisions, COLLISIONS, base.collisions),
    offTrack: pick(r.offTrack, OFFTRACK, base.offTrack),
    // (circuits saved before the levels have yes / no here: yes was all the help there was)
    assist: r.assist === true ? 'full' : r.assist === false ? 'medium' : pick(r.assist, ASSISTS, base.assist),
    autoThrottle: bool(r.autoThrottle, base.autoThrottle),
    // (night used to be one of the weathers: a circuit saved then is a clear night)
    weather: r.weather === 'night' ? 'sun' : pick(r.weather, WEATHER, base.weather),
    time: pick(r.time, TIMES, r.weather === 'night' ? 'night' : 'day'),
    season: pick(r.season, SEASONS, 'summer'),
    flags: bool(r.flags, base.flags),
    safetyCar: pick(r.safetyCar, SAFETY, base.safetyCar || 'both'),
  };
}
