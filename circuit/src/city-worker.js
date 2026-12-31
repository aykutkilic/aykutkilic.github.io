// Keep both decompression and searches off the globe's render thread.
import { cityIndex } from './city-index.js?v=7411b98.12311324';

async function load() {
  const url = new URL('../vendor/cities.json.gz', import.meta.url);
  url.search = location.search;
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw Error('No city directory');
  const body = r.body.pipeThrough(new DecompressionStream('gzip'));
  return cityIndex(await new Response(body).json());
}

const PAGE = 40;
const ready = load();
let latest;
self.onmessage = async ({ data }) => {
  latest = data;
  try {
    const index = await ready;
    if (latest !== data) return;
    const { seq, point, query, offset } = data;
    const hits = point ? index.nearest(point) : index.search(query, offset, PAGE + 1);
    self.postMessage({ seq, offset, hits: hits.slice(0, PAGE), more: hits.length > PAGE, codes: point ? index.codes : null });
  } catch {
    self.postMessage({ seq: data.seq, failed: true });
  }
};
