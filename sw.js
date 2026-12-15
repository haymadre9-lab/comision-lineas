/* Guarda la app en el móvil para que funcione sin cobertura.
   Los datos NO pasan por aquí: viven en el almacenamiento del navegador. */
const CACHE = "comision-lineas-v11";
const FICHEROS = ["./","./index.html","./app.js","./sync.js","./vendor-xlsx.js",
  "./manifest.webmanifest","./icono-192.png","./icono-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHEROS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if(e.request.method !== "GET" || u.origin !== location.origin) return;   // Supabase nunca se cachea
  e.respondWith(
    fetch(e.request)
      .then(r => { const copia = r.clone();
                   caches.open(CACHE).then(c => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match("./index.html")))
  );
});