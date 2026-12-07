'use strict';
/* Service worker : permet d'installer le site sur l'écran d'accueil et de l'ouvrir même sans réseau.
   Seul le contenu du site lui-même est mis en cache (jamais la base de données ni les tuiles de carte). */
const CACHE = 'pith-v17';
const SHELL = ['./', 'index.html', 'assets/css/style.css', 'assets/css/fonts.css', 'assets/vendor/leaflet/leaflet.css',
  'assets/vendor/leaflet/leaflet.js', 'assets/js/config.js', 'assets/js/utils.js', 'assets/js/model.js', 'assets/js/api-local.js',
  'assets/js/api-supabase.js', 'assets/js/captcha.js', 'assets/js/theme.js', 'assets/js/api.js', 'assets/js/app.js', 'assets/img/logo.svg'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;           // tout le reste passe directement par le réseau
  const fresh = req.mode === 'navigate' || /\.(js|css|html|webmanifest)$/.test(url.pathname);
  e.respondWith(fresh
    ? fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(req, c)); } return r; }).catch(() => caches.match(req).then(r => r || caches.match('index.html')))
    : caches.match(req).then(r => r || fetch(req).then(n => { if (n.ok) { const c = n.clone(); caches.open(CACHE).then(x => x.put(req, c)); } return n; })));
});
