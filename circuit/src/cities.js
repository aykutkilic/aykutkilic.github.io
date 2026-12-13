// The cities on the globe. Each has a look (biome), where its water is on the
// plot (sea on one side, a river through it, a lake, or none), and its
// landmarks – built from simple shapes in landmarks.js. Cities without their
// own landmarks get their biome's generic buildings.
//
// water: 'N' | 'S' | 'E' | 'W' (sea along that edge), 'river', 'lake', 'bay', 'none'

export const CITIES = [
  // Europe
  { id: 'istanbul', name: 'İstanbul', cc: 'TR', lat: 41.01, lon: 28.98, biome: 'med', water: 'river', lm: ['galata', 'domes', 'bridgeSusp'] },
  { id: 'ankara', name: 'Ankara', cc: 'TR', lat: 39.93, lon: 32.86, biome: 'dry', water: 'none', lm: ['tvtower', 'tallTower'] },
  { id: 'izmir', name: 'İzmir', cc: 'TR', lat: 38.42, lon: 27.14, biome: 'med', water: 'W', lm: ['clocktower'] },
  { id: 'antalya', name: 'Antalya', cc: 'TR', lat: 36.9, lon: 30.7, biome: 'med', water: 'S', lm: ['clocktower', 'yachts'] },
  { id: 'london', name: 'London', cc: 'GB', lat: 51.51, lon: -0.13, biome: 'temperate', water: 'river', lm: ['bigben', 'wheel', 'towerBridge'] },
  { id: 'paris', name: 'Paris', cc: 'FR', lat: 48.86, lon: 2.35, biome: 'temperate', water: 'river', lm: ['eiffel', 'arch'] },
  { id: 'rome', name: 'Roma', cc: 'IT', lat: 41.9, lon: 12.5, biome: 'med', water: 'river', lm: ['colosseum', 'domeChurch'] },
  { id: 'milan', name: 'Milano', cc: 'IT', lat: 45.46, lon: 9.19, biome: 'temperate', water: 'none', lm: ['spires', 'tallTower'] },
  { id: 'berlin', name: 'Berlin', cc: 'DE', lat: 52.52, lon: 13.4, biome: 'temperate', water: 'river', lm: ['gate', 'tvtower'] },
  { id: 'munich', name: 'München', cc: 'DE', lat: 48.14, lon: 11.58, biome: 'temperate', water: 'none', lm: ['twinDomes', 'mountains'] },
  { id: 'madrid', name: 'Madrid', cc: 'ES', lat: 40.42, lon: -3.7, biome: 'dry', water: 'none', lm: ['palace', 'arch'] },
  { id: 'barcelona', name: 'Barcelona', cc: 'ES', lat: 41.39, lon: 2.17, biome: 'med', water: 'E', lm: ['spires', 'yachts'] },
  { id: 'lisbon', name: 'Lisboa', cc: 'PT', lat: 38.72, lon: -9.14, biome: 'med', water: 'river', lm: ['belem', 'bridgeSusp'] },
  { id: 'amsterdam', name: 'Amsterdam', cc: 'NL', lat: 52.37, lon: 4.9, biome: 'temperate', water: 'river', lm: ['windmill', 'canalHouses'] },
  { id: 'rotterdam', name: 'Rotterdam', cc: 'NL', lat: 51.92, lon: 4.48, biome: 'temperate', water: 'river', lm: ['bridgeSusp', 'tallTower'] },
  { id: 'brussels', name: 'Bruxelles', cc: 'BE', lat: 50.85, lon: 4.35, biome: 'temperate', water: 'none', lm: ['atomium'] },
  { id: 'vienna', name: 'Wien', cc: 'AT', lat: 48.21, lon: 16.37, biome: 'temperate', water: 'river', lm: ['wheel', 'domeChurch'] },
  { id: 'prague', name: 'Praha', cc: 'CZ', lat: 50.08, lon: 14.44, biome: 'temperate', water: 'river', lm: ['castle', 'spires'] },
  { id: 'budapest', name: 'Budapest', cc: 'HU', lat: 47.5, lon: 19.04, biome: 'temperate', water: 'river', lm: ['parliament', 'bridgeSusp'] },
  { id: 'athens', name: 'Αθήνα', cc: 'GR', lat: 37.98, lon: 23.73, biome: 'med', water: 'S', lm: ['parthenon'] },
  { id: 'moscow', name: 'Москва', cc: 'RU', lat: 55.76, lon: 37.62, biome: 'cold', water: 'river', lm: ['onion', 'kremlin'] },
  { id: 'stpetersburg', name: 'Санкт-Петербург', cc: 'RU', lat: 59.94, lon: 30.31, biome: 'cold', water: 'river', lm: ['domeChurch', 'palace'] },
  { id: 'stockholm', name: 'Stockholm', cc: 'SE', lat: 59.33, lon: 18.07, biome: 'cold', water: 'bay', lm: ['castle'] },
  { id: 'copenhagen', name: 'København', cc: 'DK', lat: 55.68, lon: 12.57, biome: 'temperate', water: 'E', lm: ['canalHouses', 'windmill'] },
  { id: 'monaco', name: 'Monaco', cc: 'MC', lat: 43.74, lon: 7.42, biome: 'med', water: 'S', lm: ['yachts', 'casino', 'mountains'] },
  { id: 'zurich', name: 'Zürich', cc: 'CH', lat: 47.37, lon: 8.54, biome: 'cold', water: 'lake', lm: ['mountains', 'twinDomes'] },
  { id: 'dublin', name: 'Dublin', cc: 'IE', lat: 53.35, lon: -6.26, biome: 'temperate', water: 'river', lm: ['spire'] },
  { id: 'warsaw', name: 'Warszawa', cc: 'PL', lat: 52.23, lon: 21.01, biome: 'temperate', water: 'river', lm: ['palaceTower'] },
  // Middle East & Africa
  { id: 'dubai', name: 'Dubai', cc: 'AE', lat: 25.2, lon: 55.27, biome: 'desert', water: 'N', lm: ['burj', 'sailHotel', 'palms'] },
  { id: 'abudhabi', name: 'Abu Dhabi', cc: 'AE', lat: 24.45, lon: 54.38, biome: 'desert', water: 'W', lm: ['domes', 'yachts'] },
  { id: 'doha', name: 'Doha', cc: 'QA', lat: 25.29, lon: 51.53, biome: 'desert', water: 'E', lm: ['tallTower', 'yachts'] },
  { id: 'riyadh', name: 'الرياض', cc: 'SA', lat: 24.71, lon: 46.68, biome: 'desert', water: 'none', lm: ['ringTower', 'tallTower'] },
  { id: 'cairo', name: 'القاهرة', cc: 'EG', lat: 30.04, lon: 31.24, biome: 'desert', water: 'river', lm: ['pyramids', 'sphinx'] },
  { id: 'marrakech', name: 'Marrakech', cc: 'MA', lat: 31.63, lon: -8.0, biome: 'desert', water: 'none', lm: ['minaret', 'mountains'] },
  { id: 'capetown', name: 'Cape Town', cc: 'ZA', lat: -33.92, lon: 18.42, biome: 'med', water: 'N', lm: ['tableMountain', 'lighthouse'] },
  { id: 'nairobi', name: 'Nairobi', cc: 'KE', lat: -1.29, lon: 36.82, biome: 'savanna', water: 'none', lm: ['acacias', 'tallTower'] },
  { id: 'lagos', name: 'Lagos', cc: 'NG', lat: 6.52, lon: 3.38, biome: 'tropical', water: 'S', lm: ['tallTower', 'palms'] },
  // Asia & Oceania
  { id: 'tokyo', name: '東京', cc: 'JP', lat: 35.68, lon: 139.69, biome: 'temperate', water: 'bay', lm: ['tokyoTower', 'fuji', 'pagoda'] },
  { id: 'osaka', name: '大阪', cc: 'JP', lat: 34.69, lon: 135.5, biome: 'temperate', water: 'W', lm: ['castleJp', 'wheel'] },
  { id: 'beijing', name: '北京', cc: 'CN', lat: 39.9, lon: 116.4, biome: 'dry', water: 'none', lm: ['temple', 'greatWall'] },
  { id: 'shanghai', name: '上海', cc: 'CN', lat: 31.23, lon: 121.47, biome: 'temperate', water: 'river', lm: ['pearlTower', 'tallTower'] },
  { id: 'hongkong', name: '香港', cc: 'HK', lat: 22.32, lon: 114.17, biome: 'tropical', water: 'S', lm: ['skyline', 'junk', 'mountains'] },
  { id: 'seoul', name: '서울', cc: 'KR', lat: 37.57, lon: 126.98, biome: 'temperate', water: 'river', lm: ['seoulTower', 'temple'] },
  { id: 'singapore', name: 'Singapore', cc: 'SG', lat: 1.35, lon: 103.82, biome: 'tropical', water: 'S', lm: ['marinaTowers', 'wheel', 'palms'] },
  { id: 'kualalumpur', name: 'Kuala Lumpur', cc: 'MY', lat: 3.14, lon: 101.69, biome: 'tropical', water: 'none', lm: ['twinTowers', 'palms'] },
  { id: 'bangkok', name: 'กรุงเทพฯ', cc: 'TH', lat: 13.76, lon: 100.5, biome: 'tropical', water: 'river', lm: ['stupa', 'palms'] },
  { id: 'mumbai', name: 'Mumbai', cc: 'IN', lat: 19.08, lon: 72.88, biome: 'tropical', water: 'W', lm: ['gateway', 'palms'] },
  { id: 'delhi', name: 'दिल्ली', cc: 'IN', lat: 28.61, lon: 77.21, biome: 'dry', water: 'none', lm: ['tajDome', 'indiaGate'] },
  { id: 'baku', name: 'Bakı', cc: 'AZ', lat: 40.41, lon: 49.87, biome: 'dry', water: 'E', lm: ['flameTowers'] },
  { id: 'sydney', name: 'Sydney', cc: 'AU', lat: -33.87, lon: 151.21, biome: 'med', water: 'bay', lm: ['operaHouse', 'archBridge'] },
  { id: 'melbourne', name: 'Melbourne', cc: 'AU', lat: -37.81, lon: 144.96, biome: 'temperate', water: 'S', lm: ['tallTower', 'wheel'] },
  { id: 'auckland', name: 'Auckland', cc: 'NZ', lat: -36.85, lon: 174.76, biome: 'temperate', water: 'bay', lm: ['needleTower', 'yachts'] },
  // Americas
  { id: 'newyork', name: 'New York', cc: 'US', lat: 40.71, lon: -74.0, biome: 'temperate', water: 'river', lm: ['liberty', 'skyline', 'bridgeSusp'] },
  { id: 'losangeles', name: 'Los Angeles', cc: 'US', lat: 34.05, lon: -118.24, biome: 'dry', water: 'W', lm: ['palms', 'observatory', 'mountains'] },
  { id: 'sanfrancisco', name: 'San Francisco', cc: 'US', lat: 37.77, lon: -122.42, biome: 'temperate', water: 'bay', lm: ['goldenGate', 'tallTower'] },
  { id: 'lasvegas', name: 'Las Vegas', cc: 'US', lat: 36.17, lon: -115.14, biome: 'desert', water: 'none', lm: ['sphere', 'wheel', 'casino'] },
  { id: 'miami', name: 'Miami', cc: 'US', lat: 25.76, lon: -80.19, biome: 'tropical', water: 'E', lm: ['palms', 'yachts', 'lighthouse'] },
  { id: 'chicago', name: 'Chicago', cc: 'US', lat: 41.88, lon: -87.63, biome: 'temperate', water: 'lake', lm: ['skyline', 'bean'] },
  { id: 'seattle', name: 'Seattle', cc: 'US', lat: 47.61, lon: -122.33, biome: 'temperate', water: 'W', lm: ['needleTower', 'mountains'] },
  { id: 'austin', name: 'Austin', cc: 'US', lat: 30.27, lon: -97.74, biome: 'dry', water: 'river', lm: ['capitol', 'tallTower'] },
  { id: 'toronto', name: 'Toronto', cc: 'CA', lat: 43.65, lon: -79.38, biome: 'cold', water: 'S', lm: ['cnTower', 'skyline'] },
  { id: 'montreal', name: 'Montréal', cc: 'CA', lat: 45.5, lon: -73.57, biome: 'cold', water: 'river', lm: ['domeChurch', 'biosphere'] },
  { id: 'mexicocity', name: 'Ciudad de México', cc: 'MX', lat: 19.43, lon: -99.13, biome: 'dry', water: 'none', lm: ['sunPyramid', 'angel'] },
  { id: 'saopaulo', name: 'São Paulo', cc: 'BR', lat: -23.55, lon: -46.63, biome: 'tropical', water: 'none', lm: ['skyline', 'tallTower'] },
  { id: 'rio', name: 'Rio de Janeiro', cc: 'BR', lat: -22.91, lon: -43.17, biome: 'tropical', water: 'S', lm: ['redeemer', 'sugarloaf', 'palms'] },
  { id: 'buenosaires', name: 'Buenos Aires', cc: 'AR', lat: -34.6, lon: -58.38, biome: 'temperate', water: 'E', lm: ['obelisk'] },
  { id: 'santiago', name: 'Santiago', cc: 'CL', lat: -33.45, lon: -70.67, biome: 'dry', water: 'none', lm: ['mountains', 'tallTower'] },
  { id: 'lima', name: 'Lima', cc: 'PE', lat: -12.05, lon: -77.04, biome: 'dry', water: 'W', lm: ['domeChurch'] },
];

export const CITY = Object.fromEntries(CITIES.map((c) => [c.id, c]));

// the flag emoji of a two-letter country code
export const flagOf = (cc) => String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

// what each biome grows and how it looks
export const BIOMES = {
  temperate: { ground: '#7cc95a', ground2: '#69b64b', tree: 'round', sky: ['#7fd0ff', '#d9f3ff'], roof: ['#d9534f', '#8a5a44', '#4a6fa5'] },
  med: { ground: '#9fd16a', ground2: '#c9c47a', tree: 'cypress', sky: ['#5fc3ff', '#e2f6ff'], roof: ['#e07b4c', '#d96c3a', '#ffffff'] },
  dry: { ground: '#c8c06f', ground2: '#d8b97a', tree: 'round', sky: ['#7ec8f0', '#f4ecd8'], roof: ['#c97b4a', '#e6d3a8', '#8a5a44'] },
  desert: { ground: '#f0d58a', ground2: '#e8c070', tree: 'palm', sky: ['#62c0ff', '#fff2d6'], roof: ['#f5e6c4', '#e9d3a0', '#ffffff'] },
  tropical: { ground: '#5fcf5a', ground2: '#3fb85a', tree: 'palm', sky: ['#4fc2ff', '#e0fbff'], roof: ['#ff7a59', '#ffd166', '#ffffff'] },
  savanna: { ground: '#d6c36a', ground2: '#b8b05a', tree: 'acacia', sky: ['#6cc7ff', '#fff0cc'], roof: ['#a0522d', '#e6d3a8', '#ffffff'] },
  cold: { ground: '#9fd68a', ground2: '#eef6ff', tree: 'pine', sky: ['#8fc9f0', '#eef6ff'], roof: ['#3a6ea5', '#7a3b3b', '#2f4f4f'] },
};
