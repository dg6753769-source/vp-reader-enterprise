/* ============================================================================
   VP Reader Enterprise — Offline Desktop & Mobile PWA Service Worker (sw.js)
   Caches core application shell and local vendor bundles for 100% air-gapped
   offline installation and instant startup.
============================================================================ */
'use strict';

const CACHE_NAME = 'vp-reader-enterprise-v3.0.0';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './js/icons-and-state.js',
  './js/annotator.js',
  './js/enterprise-suite.js',
  './workers/ocr-worker.js',
  './manifest.json',
  './src/core-engine.js',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
  './vendor/pdf-lib.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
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
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).catch(() => caches.match('./index.html', { ignoreSearch: true }));
    })
  );
});
