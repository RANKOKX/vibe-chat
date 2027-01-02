// VibeChat : service worker.
// Il ouvre l'app sans réseau et affiche les notifications. En ligne, les fichiers viennent
// toujours du site (réseau d'abord) : une mise à jour publiée est visible au
// prochain chargement, sans vider le cache. Firebase n'est jamais intercepté.
//
// À chaque publication, augmente VERSION : l'ancien cache est supprimé.

const VERSION = '2.0.1';
const CACHE = `vibechat-${VERSION}`;
const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';

const SHELL = [
  './', './index.html', './style.css', './app.js', './calls.js', './push.js', './admin.js', './extras.js', './firebase.js', './drive.js',
  './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png',
  './apple-touch-icon.png',
];
const PATIENCE = 5000; // au-delà, on sert la copie locale plutôt qu'une page blanche
const LIBS = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map((f) => SDK + f);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })));
    // Le SDK est utile hors connexion, mais son absence ne bloque pas l'installation.
    await Promise.allSettled(LIBS.map((url) => cache.add(url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('vibechat-') && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.url.startsWith(SDK)) event.respondWith(cacheFirst(request));
  else if (request.url.startsWith(self.registration.scope)) event.respondWith(networkFirst(event));
  // Tout le reste (Auth, Firestore, photos Google) passe sans intervention.
});

// ── Notifications ──

const validCid = (cid) => (typeof cid === 'string' && /^[A-Za-z0-9_-]{1,300}$/.test(cid) ? cid : '');

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data.json() || {}; } catch { /* contenu illisible : message générique */ }
  const cid = validCid(d.c);
  event.waitUntil((async () => {
    // Toujours affichée : iPhone retire l'autorisation à une app qui reste muette.
    await self.registration.showNotification(String(d.t || 'VibeChat').slice(0, 80), {
      body: String(d.b || 'Nouveau message').slice(0, 160),
      tag: cid || 'vibechat', // une seule notification par conversation
      renotify: true,
      icon: './icon-192.png',
      badge: './icon-192.png',
      data: { cid },
    });
    const waiting = await self.registration.getNotifications();
    if (navigator.setAppBadge) await navigator.setAppBadge(waiting.length).catch(() => {});
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const cid = validCid(event.notification.data?.cid);
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = pages.find((p) => p.visibilityState === 'visible') || pages[0];
    if (!page) return self.clients.openWindow(new URL(cid ? `./#c/${cid}` : './', self.registration.scope).href);
    page.postMessage({ open: cid });
    return page.focus();
  })());
});

/** Le SDK est figé à une version : son contenu ne change jamais. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request.url, response.clone());
  return response;
}

// Pages ouvertes depuis la copie locale : tous leurs fichiers en viennent aussi,
// pour ne jamais mélanger deux versions.
const fromCopy = new Set();

async function networkFirst(event) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  const page = request.mode === 'navigate';
  const key = page ? './index.html' : request.url;
  const copy = await cache.match(key, { ignoreSearch: true });
  if (copy && fromCopy.has(event.clientId)) return copy;
  const network = fromNetwork(request, cache, page, key);
  if (!copy || !page) return network;
  // Réseau trop lent : la copie locale s'affiche.
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => { fromCopy.add(event.resultingClientId); resolve(copy); }, PATIENCE);
  });
  network.finally(() => clearTimeout(timer));
  return Promise.race([network, slow]);
}

async function fromNetwork(request, cache, page, key) {
  try {
    // no-cache : on revérifie auprès du site au lieu de croire le cache HTTP.
    const response = page
      ? await fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' })
      : await fetch(request, { cache: 'no-cache' });
    if (response.ok && !response.redirected) await cache.put(key, response.clone());
    // Une réponse redirigée ne peut pas servir telle quelle à une navigation.
    return page && response.redirected
      ? new Response(response.body, { status: response.status, headers: response.headers })
      : response;
  } catch (error) {
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    throw error;
  }
}
