// The city picker builds the worldwide index on demand in its worker.
// Primary spellings and ASCII / local-script alternatives share one search key.
export const foldCity = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replaceAll('ı', 'i').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

export function cityIndex(data) {
  const { names, ids, lat, lon, areas, area, aliases } = data;
  const keys = names.map((n, i) => foldCity(n) + (aliases[i] ? '|' + aliases[i] : ''));
  const place = (i) => {
    const [cc, region] = areas[area[i]];
    const id = typeof ids[i] === 'number' ? 'geo-' + ids[i] : ids[i];
    return { id, name: names[i], lat: lat[i] / 1e4, lon: lon[i] / 1e4, cc, region };
  };
  const countries = new Map();
  const codes = [...new Set(areas.map(([cc]) => cc))];
  for (const cc of codes) countries.set(cc.toLowerCase(), cc);
  for (const lang of ['en', 'tr', 'nl', 'it', 'de', 'fr', 'es', 'zh', 'ru', 'ar', 'ja', 'ko']) {
    const display = new Intl.DisplayNames(lang, { type: 'region' });
    for (const cc of codes) countries.set(foldCity(display.of(cc)), cc);
  }
  // A qualifier can come first or last. Always try the whole name too
  // ("Mexico City" and "San Marino" are cities in their own right).
  function search(text, offset = 0, limit = 40) {
    const q = foldCity(text);
    if (!q) return [];
    const terms = new Map();
    for (const m of q.matchAll(/ /g)) {
      const a = q.slice(0, m.index), b = q.slice(m.index + 1);
      if (countries.has(a)) terms.set(countries.get(a), b);
      if (countries.has(b)) terms.set(countries.get(b), a);
    }
    const end = offset + limit, groups = [[], [], [], []];
    const byCountry = countries.get(q);
    for (let i = 0; i < keys.length; i++) {
      const cc = areas[area[i]][0], key = keys[i], term = terms.get(cc) || q;
      const at = key.indexOf(term);
      let rank = 3;
      if (at >= 0) {
        const parts = key.includes('|') ? key.split('|') : [key];
        rank = parts.includes(term) ? 0 : parts.some((s) => s.startsWith(term)) ? 1 : 2;
      } else if (cc !== byCountry) continue;
      if (groups[rank].length < end) groups[rank].push(i);
    }
    return groups.flat().slice(offset, end).map(place);
  }
  // Haversine distance works across the date line and near the poles.
  function nearest(point) {
    const rad = Math.PI / 180, cos = Math.cos(point.lat * rad), best = [];
    let limit = 2;
    for (let i = 0; i < lat.length; i++) {
      const y = lat[i] / 1e4 * rad;
      const dy = Math.sin((y - point.lat * rad) / 2) ** 2;
      if (dy > limit) continue;
      const d = dy + cos * Math.cos(y) * Math.sin((lon[i] / 1e4 - point.lon) * rad / 2) ** 2;
      if (d >= limit) continue;
      best.push({ i, d });
      best.sort((a, b) => a.d - b.d);
      if (best.length > 10) best.pop();
      if (best.length === 10) limit = best[9].d;
    }
    return best.map(({ i, d }) => ({ ...place(i), km: Math.round(12742 * Math.asin(Math.sqrt(d))) }));
  }
  return { search, nearest, codes };
}
