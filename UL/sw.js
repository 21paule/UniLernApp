const CACHE_NAME = 'uni-lernapp-monet-v1';

const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icon.svg',
  './data/subjects.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL);
      // Alle in subjects.json registrierten Fach-Dateien direkt mit-cachen
      try {
        const res = await fetch('./data/subjects.json');
        if (res.ok) {
          const subjects = await res.json();
          if (Array.isArray(subjects)) {
            const urls = subjects.map((s) => (s.file.startsWith('./') ? s.file : `./${s.file}`));
            await Promise.allSettled(urls.map((u) => cache.add(u)));
          }
        }
      } catch (_) {}
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Eigene App- & Fach-Dateien: Network-First (Updates landen sofort, offline Fallback aus Cache)
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Externe Assets (KaTeX CSS, JS, Fonts): Cache-First
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      });
    })
  );
});