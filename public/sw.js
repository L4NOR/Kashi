// Kashi — service worker.
// · l'appli s'ouvre même sans réseau (fichiers du site gardés en cache à chaque visite) ;
// · les paroles et timecodes déjà affichés restent disponibles si Genius ou le réseau lâchent ;
// · les paroles Genius déjà lues ne sont pas redemandées pendant une semaine (moins de « trop de requêtes ») ;
// · rien de ce qui touche à Spotify (compte, lecture) ou aux recherches n'est mis en cache.

const VERSION = '2026-12-18.1';
const SHELL = `kashi-shell-${VERSION}`;
const LYRICS = 'kashi-lyrics'; // garde ses paroles d'une version à l'autre
const IMAGES = 'kashi-images';
const MAX_LYRICS = 400;
const MAX_IMAGES = 150;
const GENIUS_FRESH_MS = 7 * 24 * 3600 * 1000; // paroles et fiches Genius : elles changent rarement

const FONTS = ['500', '600', '700', '800', '900'].flatMap((w) => [`assets/fonts/schibsted-grotesk-latin-${w}-normal.woff2`, `assets/fonts/schibsted-grotesk-latin-ext-${w}-normal.woff2`]);
const LIBS = ['backdrop', 'clip', 'clips', 'clock', 'color', 'edge', 'genius', 'kv', 'lrclib', 'netease', 'parts', 'player', 'scene', 'settings', 'share', 'sound', 'spotify-api', 'store', 'sync', 'theme', 'timing'].map((n) => `lib/${n}.js`);
const SHELL_FILES = [
  './',
  'index.html',
  'app.js',
  'app.css',
  'scene.css',
  'config.js',
  'reglages.html',
  'reglages.js',
  'reglages.css',
  'diagnostic.html',
  'diagnostic.js',
  'diagnostic.css',
  'genius-embed.html',
  'genius-embed.js',
  'manifest.webmanifest',
  'assets/theme.css',
  'assets/fonts.css',
  'assets/grain.png',
  'icons/icon32.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  ...FONTS,
  ...LIBS,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      // un fichier manquant ne doit pas empêcher l'installation
      await Promise.allSettled(SHELL_FILES.map((f) => cache.add(new Request(f, { cache: 'reload' }))));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, LYRICS, IMAGES]);
      for (const key of await caches.keys()) if (key.startsWith('kashi-') && !keep.has(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

/** Réseau d'abord ; en cas d'échec (hors ligne, Genius qui bloque…), la dernière version gardée. */
async function networkFirst(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res.ok) {
      await cache.put(request, res.clone());
      trim(cacheName, max);
      return res;
    }
    const cached = await cache.match(request);
    return cached || res;
  } catch (e) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw e;
  }
}

/**
 * Paroles et fiches Genius : la version gardée tant qu'elle a moins d'une semaine (aucune requête
 * vers Genius), sinon le réseau d'abord. « Recharger les paroles » (en-tête X-Kashi-Fresh) passe outre.
 */
async function geniusCached(request, cacheName, max) {
  if (request.headers.has('x-kashi-fresh') || request.cache === 'no-cache') return networkFirst(request, cacheName, max);
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const at = Date.parse(cached?.headers.get('date') || '');
  // le relais peut dire combien de temps une réponse reste bonne (une recherche de clip sans résultat : un jour)
  const freshFor = Number(cached?.headers.get('x-kashi-fresh-for')) * 1000 || GENIUS_FRESH_MS;
  if (cached && Number.isFinite(at) && Date.now() - at < freshFor) return cached;
  return networkFirst(request, cacheName, max);
}

async function cacheFirst(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) {
    await cache.put(request, res.clone());
    trim(cacheName, max);
  }
  return res;
}

/**
 * Fichiers du site : le réseau d'abord (la page et ses scripts restent de la même version),
 * le cache si le réseau ne répond pas en 4 s ou pas du tout.
 */
async function shell(request) {
  const cache = await caches.open(SHELL);
  const url = new URL(request.url);
  url.search = '';
  const key = url.pathname === '/' ? './' : url.href;
  const network = fetch(request).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(key, res.clone());
    return res;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, 4000, null));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch {
    /* hors ligne */
  }
  const cached = (await cache.match(key)) || (request.mode === 'navigate' ? (await cache.match('./')) || (await cache.match('index.html')) : null);
  if (cached) return cached;
  return network.catch(() => Response.error());
}

const isLyricsApi = (p) =>
  /^\/api\/genius\/[^/]+-lyrics$/.test(p) || /^\/api\/genius\/api\/songs\/\d+$/.test(p) || /^\/api\/lrclib\/api\/(get|search)$/.test(p) || /^\/api\/netease\/api\/song\/lyric/.test(p);

// paroles et fiches Genius, clips trouvés sur YouTube : gardés une semaine
const isGeniusDurable = (p) => /^\/api\/genius\/[^/]+-lyrics$/.test(p) || /^\/api\/genius\/api\/songs\/\d+$/.test(p) || p === '/api/clip';

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Spotify, pochettes, lecteur : le navigateur s'en charge
  const p = url.pathname;

  if (p.startsWith('/api/')) {
    if (isGeniusDurable(p)) event.respondWith(geniusCached(request, LYRICS, MAX_LYRICS));
    else if (isLyricsApi(p)) event.respondWith(networkFirst(request, LYRICS, MAX_LYRICS));
    else if (p === '/api/img') event.respondWith(cacheFirst(request, IMAGES, MAX_IMAGES));
    return; // recherches, diagnostic : toujours en direct
  }
  // polices, icônes, grain : ne changent jamais
  if (p.startsWith('/assets/fonts/') || p.startsWith('/icons/') || p === '/assets/grain.png') {
    event.respondWith(cacheFirst(request, SHELL, 1000));
    return;
  }
  event.respondWith(shell(request));
});
