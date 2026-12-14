// The weather: what each kind is made of, and what it is at a moment of a race. A pure function of the
// race's clock and seed (after nanoprix's shared/weather.js), so the race and the picture agree, and so do
// the players of a room, with nothing sent but the choice.
//   cloud    how much of the sky is covered           fog      how thick the air is
//   rain     how hard it rains                        snowing  how hard it snows
//   wet      water on the road (what the tyres feel)  snow     snow on the road and the ground
//   flash    lightning
// "changing" is a spell of one kind after another, drawn by the season and the city's climate: a summer
// shower in Paris, a dry day in Dubai, snow in a northern winter. The road gets wet quickly and dries slowly.

export const KINDS = ['sun', 'rain', 'snow', 'fog', 'storm'];
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
export const AIR = {
  sun: { cloud: 0.12, fog: 0, rain: 0, snowing: 0, wet: 0, snow: 0, flash: 0 },
  rain: { cloud: 0.86, fog: 0.22, rain: 0.6, snowing: 0, wet: 1, snow: 0, flash: 0 },
  snow: { cloud: 0.8, fog: 0.4, rain: 0, snowing: 1, wet: 0, snow: 1, flash: 0 },
  fog: { cloud: 0.7, fog: 1, rain: 0, snowing: 0, wet: 0, snow: 0, flash: 0 },
  storm: { cloud: 1, fog: 0.32, rain: 1, snowing: 0, wet: 1, snow: 0, flash: 1 },
};
const KEYS = Object.keys(AIR.sun);
export const airOf = (kind) => AIR[kind] || AIR.sun;

// How likely each kind is, [sun, rain, snow, fog, storm], by climate (cities.js: biome) and season.
const ODDS = {
  temperate: { spring: [5, 3.5, 0, 1, 0.8], summer: [7, 2, 0, 0.2, 1.5], autumn: [3, 4.5, 0, 2.2, 1], winter: [3, 2.5, 3, 2, 0.3] },
  cold: { spring: [4, 3, 1.5, 1.2, 0.3], summer: [6, 3, 0, 0.6, 1], autumn: [3, 4, 1.5, 2, 0.6], winter: [2.5, 0.5, 6, 1.5, 0] },
  med: { spring: [6, 2.5, 0, 0.5, 0.8], summer: [10, 0.5, 0, 0, 0.6], autumn: [4.5, 3.5, 0, 0.8, 1.5], winter: [4, 4, 0.4, 1.2, 0.8] },
  dry: { spring: [7, 1.5, 0, 0.3, 0.6], summer: [10, 0.4, 0, 0, 0.6], autumn: [6, 2, 0, 0.6, 0.8], winter: [5, 2.5, 0.6, 1.2, 0.4] },
  desert: { spring: [10, 0.4, 0, 0.2, 0.3], summer: [12, 0.1, 0, 0, 0.2], autumn: [10, 0.5, 0, 0.3, 0.4], winter: [8, 1.2, 0, 0.8, 0.4] },
  tropical: { spring: [5, 3, 0, 0.3, 2.5], summer: [3, 4, 0, 0.2, 4], autumn: [4, 3.5, 0, 0.4, 3], winter: [7, 1.5, 0, 0.6, 0.8] },
  savanna: { spring: [6, 2, 0, 0.2, 2], summer: [4, 3, 0, 0.2, 3], autumn: [7, 1.2, 0, 0.3, 1], winter: [10, 0.3, 0, 0.3, 0.2] },
};
export const oddsOf = (biome, season) => (ODDS[biome] || ODDS.temperate)[season] || (ODDS[biome] || ODDS.temperate).summer;

const hash = (n) => { n = Math.imul(n ^ (n >>> 15), 2246822519); n = Math.imul(n ^ (n >>> 13), 3266489917); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
export const SPELL = 70;     // seconds a spell lasts
// how long each part takes to turn, [coming, going] in seconds: the rain is on in a moment, the road it wetted dries slowly
const TURN = { cloud: [14, 14], fog: [14, 14], rain: [9, 9], snowing: [9, 9], wet: [13, 34], snow: [22, 40], flash: [10, 6] };

// the kind of the n-th spell: by the odds, the one before it a little less likely than its share (the weather turns)
const AGAIN = 0.7;
let _spOdds = null, _spSeed = 0, _spKinds = [];
function spell(odds, seed, n) {
  const s0 = seed | 0;
  if (_spOdds !== odds || _spSeed !== s0) { _spOdds = odds; _spSeed = s0; _spKinds.length = 0; }
  if (n < _spKinds.length) return KINDS[_spKinds[n]];
  let prev = _spKinds.length ? _spKinds[_spKinds.length - 1] : -1;
  for (let k = _spKinds.length; k <= n; k++) {
    let total = 0;
    for (let q = 0; q < 5; q++) total += odds[q] * (q === prev ? AGAIN : 1);
    let r = hash(s0 + k * 7919 + 17) * total, pick = 0;
    for (let q = 0; q < 5; q++) { const w = odds[q] * (q === prev ? AGAIN : 1); if (r < w) { pick = q; break; } r -= w; pick = q; }
    _spKinds.push(pick);
    prev = pick;
  }
  return KINDS[prev];
}
// does this kind wet the road (or whiten it)?
export const isWet = (kind) => kind === 'rain' || kind === 'storm' || kind === 'snow';
// The forecast, as a pit wall has it from its radar: the next change of kind, { kind, in: seconds }, looking
// `n` spells on; null when it stays as it is.
export function forecast(rules, biome, seed, t, n = 4) {
  if (rules.weather !== 'changing') return null;
  const odds = oddsOf(biome, rules.season), k0 = Math.floor(Math.max(0, t) / SPELL), now = spell(odds, seed, k0);
  for (let k = k0 + 1; k <= k0 + n; k++) { const kind = spell(odds, seed, k); if (kind !== now) return { kind, in: k * SPELL - Math.max(0, t) }; }
  return null;
}
// seconds until the weather is of the other sort (rain, storm or snow against sun or fog); 999: not in sight
export function turnsIn(rules, biome, seed, t, n = 5) {
  if (rules.weather !== 'changing') return 999;
  const odds = oddsOf(biome, rules.season), k0 = Math.floor(Math.max(0, t) / SPELL), now = isWet(spell(odds, seed, k0));
  for (let k = k0 + 1; k <= k0 + n; k++) if (isWet(spell(odds, seed, k)) !== now) return k * SPELL - Math.max(0, t);
  return 999;
}
// which kind it is now (the spell under way)
export function kindAt(rules, biome, seed, t) {
  if (rules.weather !== 'changing') return AIR[rules.weather] ? rules.weather : 'sun';
  return spell(oddsOf(biome, rules.season), seed, Math.floor(Math.max(0, t) / SPELL));
}
// the weather at t seconds into the race, written into `out`
export function weatherAt(rules, biome, seed, t, out = {}) {
  if (rules.weather !== 'changing') { const a = airOf(rules.weather); for (const q of KEYS) out[q] = a[q]; out.kind = AIR[rules.weather] ? rules.weather : 'sun'; return out; }
  const odds = oddsOf(biome, rules.season), q0 = Math.max(0, t) / SPELL, n = Math.floor(q0), since = (q0 - n) * SPELL;
  const kind = spell(odds, seed, n), a = AIR[kind], b = n ? AIR[spell(odds, seed, n - 1)] : a;
  for (const q of KEYS) out[q] = b[q] + (a[q] - b[q]) * ease(since / TURN[q][a[q] >= b[q] ? 0 : 1]);
  out.kind = kind;
  return out;
}
// what a changing sky looks like before the race has drawn its spells (the editor's picture): fair, some cloud
export const PREVIEW = { cloud: 0.42, fog: 0, rain: 0, snowing: 0, wet: 0, snow: 0, flash: 0, kind: 'sun' };

// ---- tyres and the road ---------------------------------------------------------------------------
// A tyre's grip on the road as it is, as a share of a fresh medium slick's on a dry road:
// [dry, wet, on snow] by kind of tyre; `grip` is the compound's own (rules.js: COMPOUNDS).
export function roadGrip(compound, grip, air) {
  const rainTyre = compound === 'wet' || compound === 'inter';
  const dry = rainTyre ? grip * 0.95 : grip;
  const wet = compound === 'wet' ? 0.84 : compound === 'inter' ? 0.8 : grip * 0.6;
  const snow = compound === 'wet' ? 0.6 : compound === 'inter' ? 0.55 : grip * 0.4;
  // (exactly the dry, the wet or the snow figure when the road is wholly one of them)
  const mu = air.wet <= 0 ? dry : air.wet >= 1 ? wet : dry + (wet - dry) * air.wet;
  return air.snow <= 0 ? mu : air.snow >= 1 ? snow : mu + (snow - mu) * air.snow;
}
// the tyre for the road as it is, of those there are: 'wet', 'inter' or '' (a slick)
export function tyreFor(air, have) {
  const w = Math.max(air.wet, air.snow * 1.4);
  if (w > 0.7 && have.includes('wet')) return 'wet';
  if (w > 0.42 && have.includes('inter')) return 'inter';
  if (w > 0.7 && have.includes('inter')) return 'inter';
  return '';
}
