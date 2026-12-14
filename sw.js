/* MV Bichota Admin PWA - sin caché de datos privados ni de Supabase. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
// Paso de red sin almacenamiento: no cachea páginas privadas ni respuestas de Supabase.
self.addEventListener('fetch', event => {
  event.respondWith(fetch(event.request));
});
