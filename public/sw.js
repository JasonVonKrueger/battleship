'use strict';

// Network first, so updates show up straight away; the cache is only for playing offline.
const CACHE = 'battleship-v5';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/styles.css',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/engine.js', 'js/ai.js', 'js/storage.js', 'js/ui.js', 'js/online-game.js', 'js/ship-art.js', 'js/pwa.js',
  'js/components/battle-board.js', 'js/components/fleet-status.js', 'js/components/start-menu.js',
  'js/components/ship-placement.js', 'js/components/pass-screen.js', 'js/components/room-lobby.js', 'js/components/battle-view.js',
  'js/components/battleship-game.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith('battleship-') && key !== CACHE).map((key) => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/api/')) return; // saves are never cached
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(event.request);
      if (response.ok) event.waitUntil(cache.put(event.request, response.clone()));
      return response;
    } catch {
      return (await cache.match(event.request, { ignoreSearch: true })) ?? Response.error();
    }
  })());
});
