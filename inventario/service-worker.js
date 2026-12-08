'use strict';
const CACHE='mv-inventario-shell-v1';
const SHELL=['./','./index.html','./css/app.css','./js/app.js','./manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.includes('/rest/v1/')||url.pathname.includes('/auth/v1/'))return;
 if(request.mode==='navigate'){event.respondWith(fetch(request).then(response=>{const copy=response.clone();caches.open(CACHE).then(cache=>cache.put('./index.html',copy));return response;}).catch(()=>caches.match('./index.html')));return;}
 if(SHELL.some(path=>url.pathname.endsWith(path.replace('./','/inventario/'))))event.respondWith(caches.match(request).then(cached=>cached||fetch(request)));
});