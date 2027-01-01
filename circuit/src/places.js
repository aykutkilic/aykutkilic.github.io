// A featured city needs only its old id. A further pin travels with its
// circuit so opening a link, a save or a room never needs the search index.
import { CITY } from './cities.js?v=3ebeea7.01011127';
import { cleanRoomName, isBlocked } from './names.js?v=3ebeea7.01011127';

const looks = {
  'geo-2758401': ['temperate', 'river', ['canalHouses', 'spires']], // Breda
  'geo-315202': ['dry', 'river', ['castle', 'clocktower']],       // Eskişehir
  'geo-3172629': ['temperate', 'river', ['palace', 'twinDomes']], // Monza
};

// The atlas supplies a position, not a street map. Give the plot a climate
// and generic props from the game. Never take model names from another player.
function look({ id, lat, lon, cc }) {
  if (looks[id]) return looks[id];
  const a = Math.abs(lat);
  if (a >= 57 || (a > 48 && ['CA', 'RU', 'MN'].includes(cc))) return ['cold', 'lake', ['mountains']];
  if (lat > 15 && lat < 32 && lon > -16 && lon < 56) return ['desert', 'none', ['palms']];
  if (a < 24) return a < 12 || lon > 90 ? ['tropical', 'river', ['palms']] : ['savanna', 'none', ['acacias']];
  if (lat > 30 && lat < 44 && lon > -10 && lon < 36) return ['med', 'none', ['clocktower']];
  if (a < 40 && (cc === 'AU' || (lon >= 36 && lon < 78))) return ['dry', 'none', ['mountains']];
  return ['temperate', 'none', ['clocktower', 'tvtower']];
}

export const pinId = (cc, lat, lon) => 'pin-' + cc.toLowerCase() + '-' + Math.round((lat + 90) * 1e4) + '-' + Math.round((lon + 180) * 1e4);
const label = (v) => typeof v === 'string' ? v.slice(0, 100).replace(/[\p{C}<>]/gu, '').trim() : '';

export function cityOf(doc) {
  const id = doc?.city;
  if (typeof id !== 'string') return null;
  if (Object.hasOwn(CITY, id)) return CITY[id];
  const { cc, lat, lon, name, region } = doc.place || {};
  if (typeof cc !== 'string' || !/^[A-Z]{2}$/.test(cc) || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
      !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
  const pin = id === pinId(cc, lat, lon);
  if (!pin && !/^geo-[1-9]\d{0,9}$/.test(id)) return null;
  const title = pin ? cleanRoomName(label(name)) : label(name);
  if (!title) return null;
  const city = { id, cc, lat, lon, name: title, region: pin ? '' : label(region) };
  const [biome, water, lm] = look(city);
  return { ...city, biome, water, lm };
}

export function cityFields(city) {
  const { id, name, cc, lat, lon, region } = city;
  if (Object.hasOwn(CITY, id)) return { city: id };
  // Links and rooms accept text from another device. Apply the game's
  // name filter to these new fields as well, retaining the pin and its id.
  const place = { name: isBlocked(name) ? cc + ' ' + id.slice(4) : name, cc, lat, lon, region: isBlocked(region) ? '' : region };
  return { city: id, place };
}
