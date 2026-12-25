/* Lucky Hardwares service worker.
   Caches ONLY the app shell (page, JS/CSS bundles, logo, icons) so the
   app is installable and opens fast on Android/iOS.
   Stock and bill data is NEVER cached: every Supabase request (and every
   cross-origin or non-GET request) goes straight to the network, so the
   app always shows the latest cloud data. */
const CACHE = 'lucky-hardwares-shell-v1';
const scope = self.registration.scope;
const SHELL = [
  scope,
  `${scope}index.html`,
  `${scope}manifest.webmanifest`,
  `${scope}logo.jpg`,
  `${scope}icons/icon-192.png`,
  `${scope}icons/icon-512.png`,
  `${scope}icons/icon-maskable-512.png`,
  `${scope}icons/apple-touch-icon.png`,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept data traffic: non-GET, cross-origin (Supabase Auth/REST),
  // or anything that is not a static shell asset type.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const isShellAsset = /\.(?:js|css|png|jpg|jpeg|svg|ico|webmanifest|woff2?)$/.test(url.pathname);
  if (request.mode !== 'navigate' && !isShellAsset) return;

  if (request.mode === 'navigate') {
    // Network first for the page itself; fall back to the cached shell
    // only when offline (data screens will then show a load error).
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(`${scope}index.html`, copy));
          return response;
        })
        .catch(() => caches.match(`${scope}index.html`))
    );
    return;
  }

  // Static assets (hashed bundles, icons): cache first, then network.
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
    )
  );
});
