// Offline: the game's own files, cached per release (scripts/build-site.mjs
// stamps the version); network first for pages so a new release shows up.
const VERSION = '3ebeea7.01011127';
const CACHE = 'circuit-' + VERSION;
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('circuit-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// A pack file shared to the installed game ("share_target" in the manifest): kept until the page takes it (main.js, fromOutside).
async function shared(req) {
  try {
    const f = (await req.formData()).get('pack');
    if (f && f.size && f.size <= 4e6) await (await caches.open('shared-circuit')).put(new URL('shared-pack', self.registration.scope).href, new Response(f, { headers: { 'X-Name': encodeURIComponent(f.name || '') } }));
  } catch (err) { console.warn(err); }
  return Response.redirect(new URL('./?shared', self.registration.scope).href, 303);
}
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.href === new URL('share', self.registration.scope).href) { e.respondWith(shared(e.request)); return; }
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request))
  );
});
