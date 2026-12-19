/* NetMods — service worker
   - rend le site installable (icône d'écran d'accueil)
   - garde la page, mods.json et les bibliothèques en cache pour ouvrir le site hors ligne
   - garde en mémoire les images de tes favoris (la page les envoie avec le message « cache-favs ») */

const V = 'v1';
const SHELL = 'netmods-shell-' + V;
const RUNTIME = 'netmods-runtime-' + V;
const FAVS = 'netmods-favs';              // sans numéro de version : on garde les images des favoris d'une mise à jour à l'autre
const MAX_FAV_IMAGES = 150;
const MAX_OPAQUE = 40;                    // images « opaques » (sans CORS) : chacune compte lourd dans le quota du navigateur
const SCOPE = self.registration.scope;
const LIB_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'unpkg.com'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.allSettled([SCOPE, 'manifest.json', 'ico.png?v=1'].map(u => c.add(new Request(u, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = [SHELL, RUNTIME, FAVS];
    for (const k of await caches.keys()) if (/^netmods-/.test(k) && !keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

const isIndexPath = p => {
  const root = new URL(SCOPE).pathname;
  return p === root || p === root + 'index.html';
};

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  const url = new URL(req.url);
  if (!/^https?:$/.test(url.protocol)) return;
  if (url.hostname.endsWith('.supabase.co') || url.hostname.endsWith('.supabase.in')) return;   // comptes, notes, etc. : toujours en direct
  const same = url.origin === self.location.origin;
  if (same && /\/admin(\/|$)/i.test(url.pathname)) return;                                      // l'espace admin n'est pas touché
  if (same && /\/m\/[^/]+\.html$/i.test(url.pathname)) return;                                  // pages de partage Discord

  if (req.mode === 'navigate') {
    if (same && isIndexPath(url.pathname)) e.respondWith(page(req));
    return;
  }
  if (/\.json$/i.test(url.pathname) && (same || url.hostname === 'raw.githubusercontent.com')) {
    e.respondWith(networkFirst(req, url));
    return;
  }
  if (req.destination === 'image' && !same) { e.respondWith(favImage(req)); return; }
  if (same) { e.respondWith(swr(req, SHELL)); return; }
  if (LIB_HOSTS.includes(url.hostname)) { e.respondWith(swr(req, RUNTIME)); return; }
});

/* Page d'accueil : le réseau d'abord (3,5 s max), sinon la dernière version gardée */
async function page(req) {
  const cache = await caches.open(SHELL);
  const net = fetch(req);
  net.then(res => { if (res && res.ok && res.type === 'basic') cache.put(SCOPE, res.clone()); }).catch(() => {});
  try {
    return await Promise.race([net, new Promise((_, no) => setTimeout(() => no(new Error('lent')), 3500))]);
  } catch (_) {
    const hit = await cache.match(SCOPE);
    if (hit) return hit;
    return net.catch(() => Response.error());
  }
}

/* mods.json, playlists.json… : le réseau d'abord, sinon la dernière copie (clé sans « ?t=… ») */
async function networkFirst(req, url) {
  const key = url.origin + url.pathname;
  const cache = await caches.open(RUNTIME);
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(key, res.clone());
    return res;
  } catch (_) {
    const hit = await cache.match(key);
    return hit || Response.error();
  }
}

/* Fichiers du site et bibliothèques : on sert la copie gardée et on la met à jour en arrière-plan */
async function swr(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const net = fetch(req).then(res => {
    if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
    return res;
  }).catch(() => null);
  return hit || (await net) || Response.error();
}

/* Images venues d'ailleurs : servies depuis la mémoire si c'est un favori, sinon en direct */
async function favImage(req) {
  const c = await caches.open(FAVS);
  const hit = await c.match(req.url);
  return hit || fetch(req);
}

self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'cache-favs' && Array.isArray(d.urls)) e.waitUntil(syncFavs(d.urls));
  if (d.type === 'skip-waiting') self.skipWaiting();
});

async function fetchImage(u, allowOpaque) {
  const opts = { credentials: 'omit', referrerPolicy: 'no-referrer' };
  try { const r = await fetch(u, Object.assign({ mode: 'cors' }, opts)); if (r.ok) return r; } catch (_) {}
  try {
    const p = 'https://wsrv.nl/?w=800&output=jpg&url=' + encodeURIComponent(u.replace(/^https?:\/\//, ''));
    const r = await fetch(p, Object.assign({ mode: 'cors' }, opts)); if (r.ok) return r;
  } catch (_) {}
  if (allowOpaque) { try { const r = await fetch(u, Object.assign({ mode: 'no-cors' }, opts)); if (r.type === 'opaque') return r; } catch (_) {} }
  return null;
}

async function syncFavs(list) {
  const urls = [];
  for (const u of list) { try { const h = new URL(u).href; if (!urls.includes(h)) urls.push(h); } catch (_) {} }
  urls.length = Math.min(urls.length, MAX_FAV_IMAGES);
  const cache = await caches.open(FAVS);
  const want = new Set(urls);
  let opaque = 0;
  for (const r of await cache.keys()) {
    if (!want.has(r.url)) { await cache.delete(r); continue; }
    const hit = await cache.match(r);
    if (hit && hit.type === 'opaque') opaque++;
  }
  for (const u of urls) {
    if (await cache.match(u)) continue;
    const res = await fetchImage(u, opaque < MAX_OPAQUE);
    if (!res) continue;
    if (res.type === 'opaque') opaque++;
    try { await cache.put(u, res); } catch (_) {}
  }
}
