/* MV Bichota Admin PWA - sin caché de datos privados ni de Supabase. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
// No se cachean páginas, peticiones autenticadas ni respuestas de Supabase.
// El navegador continúa resolviendo cada recurso con su comportamiento normal.
self.addEventListener('fetch', () => {});
