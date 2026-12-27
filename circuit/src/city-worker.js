// Keep both decompression and searches off the globe's render thread.
import { cityIndex } from './city-index.js?v=9d8f270.12271950';

async function load() {
  const url = new URL('../vendor/cities.json.gz', import.meta.url);
  url.search = location.search;
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw Error('No city directory');
  const body = r.body.pipeThrough(new DecompressionStream('gzip'));
  return cityIndex(await new Response(body).json());
}

const ready = load();
let latest;
self.onmessage = async ({ data }) => {
  latest = data;
  try {
    const index = await ready;
    if (latest !== data) return;
    const { seq, point, query } = data;
    const hits = point ? index.nearest(point) : index.search(query);
    self.postMessage({ seq, hits, codes: point ? index.codes : null });
  } catch {
    self.postMessage({ seq: data.seq, failed: true });
  }
};
