/* Funciona sin conexión: guarda la app y los sonidos que ya se usaron. */
const V = 'estudio-cover-v8';
const SHELL = ['./', 'index.html', 'js/app.js', 'js/arranger.js', 'js/prompt.js', 'js/sounds.js', 'js/dsp.js', 'js/worker.js', 'js/voz.js', 'js/cloud.js', 'js/rec-worklet.js', 'js/neural.js', 'js/separar.js', 'js/vendor/lame.min.js', 'sonidos/manifest.json', 'img/icon-192.png', 'manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/sonidos/') && !u.pathname.endsWith('manifest.json')) {
    // sonidos: primero caché
    e.respondWith(caches.open(V).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
  } else {
    // app: primero red (para recibir actualizaciones), caché si no hay conexión
    e.respondWith(fetch(e.request).then(r => { if (r.ok) caches.open(V).then(c => c.put(e.request, r.clone())); return r; }).catch(() => caches.match(e.request)));
  }
});
