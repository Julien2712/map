'use strict';
/* Service worker : permet d'installer le site sur l'écran d'accueil et de l'ouvrir même sans réseau.
   Seul le contenu du site lui-même est mis en cache (jamais la base de données ni les tuiles de carte). */
const CACHE = 'pith-v47';
const SHELL = ['./', 'index.html', 'assets/css/style.css?v=47', 'assets/css/fonts.css', 'assets/vendor/leaflet/leaflet.css',
  'assets/vendor/leaflet/leaflet.js', 'assets/vendor/supabase/supabase.js', 'assets/js/config.js?v=47', 'assets/js/utils.js?v=47', 'assets/js/model.js?v=47', 'assets/js/api-local.js?v=47',
  'assets/js/api-supabase.js?v=47', 'assets/js/captcha.js?v=47', 'assets/js/theme.js?v=47', 'assets/js/api.js?v=47', 'assets/js/maptools.js?v=47', 'assets/js/sketch.js?v=47', 'assets/js/docs.js?v=47', 'assets/js/export.js?v=47', 'assets/js/app.js?v=47', 'assets/img/logo.svg?v=5', 'assets/img/logo-dark.svg?v=5'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
/* Garde une copie. Une page ouverte avec des paramètres (liens reçus par e-mail : code de connexion…) n'est jamais enregistrée. */
const keep = (e, req, url, r) => {
  if (r.ok && !(req.mode === 'navigate' && url.search)) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then(x => x.put(req, c)).catch(() => {})); }
  return r;
};
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;           // tout le reste passe directement par le réseau
  const fresh = req.mode === 'navigate' || /\.(js|css|html|webmanifest)$/.test(url.pathname);
  e.respondWith(fresh
    ? fetch(req).then(r => keep(e, req, url, r)).catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error())))
    : caches.match(req).then(r => r || fetch(req).then(n => keep(e, req, url, n))));
});
