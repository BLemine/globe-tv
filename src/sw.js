// Keeps the app itself on the device, so it opens at once and without a connection.
// Video, playlists and logos come from other sites and are never touched or stored.
const PREFIX = 'globe-tv-'; // Globe Radio shares this origin, so only ever clean up our own caches
const SHELL = PREFIX + 'shell-__VERSION__', DATA = PREFIX + 'data', FILES = __SHELL__;

self.addEventListener('install', e => e.waitUntil(Promise.all([
  caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))),
  // On a first visit the page loaded the list before this worker was running, so store it now.
  caches.open(DATA).then(async c => (await c.match('tv.json')) || c.add('tv.json')).catch(() => {}),
])));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== SHELL && k !== DATA) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), base = new URL('./', self.location).href;
  if (e.request.method !== 'GET' || !url.href.startsWith(base)) return;
  const file = url.origin + url.pathname === base ? 'index.html' : url.pathname.slice(new URL(base).pathname.length);
  if (file === 'tv.json') e.respondWith(channels(e));
  else if (FILES.includes(file)) e.respondWith(caches.open(SHELL).then(c => c.match(file)).then(r => r || fetch(e.request)));
});

// Newest list if it arrives within 4 seconds, otherwise the last one we have.
async function channels(e) {
  const cache = await caches.open(DATA), old = await cache.match('tv.json');
  const fresh = fetch(e.request, { cache: 'no-cache' }).then(async r => { if (r.ok) await cache.put('tv.json', r.clone()); return r; });
  e.waitUntil(fresh.catch(() => {}));
  if (!old) return fresh;
  const late = new Promise(r => setTimeout(r, 4000, old));
  return Promise.race([fresh.then(r => (r.ok ? r : old), () => old), late]);
}
