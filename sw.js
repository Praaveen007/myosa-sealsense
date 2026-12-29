// Written by tools/make_offline.py. Don't edit.
// New files come from the network. If there is no network, or it takes more than
// 4 seconds, the copy from the last visit is used.
const NAME = 'sealsense-b5c3579d4ae0';
const FILES = [
  'index.html',
  'manifest.webmanifest',
  'courier/index.html',
  'myosa-sealsense.md',
  'site/css/site.css',
  'site/data/box.bin.gz',
  'site/data/emulator.log',
  'site/data/emulator_device.json',
  'site/data/route.json',
  'site/data/wires.json',
  'site/data/wiring.json',
  'site/img/carrier.webp',
  'site/img/film.webp',
  'site/img/icon-512.png',
  'site/img/icon.svg',
  'site/img/lid-card.webp',
  'site/img/wiring/all.webp',
  'site/img/wiring/ap.webp',
  'site/img/wiring/b2.webp',
  'site/img/wiring/base.webp',
  'site/img/wiring/bm.webp',
  'site/img/wiring/bz.webp',
  'site/img/wiring/led.webp',
  'site/img/wiring/mp.webp',
  'site/img/wiring/o4.webp',
  'site/img/wiring/o7.webp',
  'site/img/wiring/sw.webp',
  'site/js/app.js',
  'site/js/core/attacks.js',
  'site/js/core/bytes.js',
  'site/js/core/firmware.js',
  'site/js/core/otp.js',
  'site/js/core/seal.js',
  'site/js/core/sha256.js',
  'site/js/core/trip.js',
  'site/js/core/twin.js',
  'site/js/courier.js',
  'site/js/links/ble.js',
  'site/js/links/channel.js',
  'site/js/links/mqtt.js',
  'site/js/links/usb.js',
  'site/js/pages/attack.js',
  'site/js/pages/build.js',
  'site/js/pages/crypto.js',
  'site/js/pages/model.js',
  'site/js/pages/report.js',
  'site/js/pages/start.js',
  'site/js/pages/track.js',
  'site/js/session.js',
  'site/js/source.js',
  'site/js/ui/carrier.js',
  'site/js/ui/chart.js',
  'site/js/ui/dom.js',
  'site/js/ui/map.js',
  'site/js/ui/oled.js',
  'site/js/ui/qr.js',
  'site/js/ui/stage.js',
  'site/js/ui/wiring.js',
  'site/vendor/fonts/archivo.woff2',
  'site/vendor/fonts/atkinson-mono.woff2',
  'site/vendor/leaflet/leaflet.css',
  'site/vendor/leaflet/leaflet.js',
  'site/vendor/marked.js',
  'site/vendor/qrcode.js',
  'site/vendor/three.js',
  'site/wasm/seal.wasm',
];

self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(['./', 'courier/', ...FILES].map((f) => new Request(f, { cache: 'no-cache' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('sealsense-') && n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url), home = new URL('./', self.location).href;
  if (e.request.method !== 'GET' || !url.href.startsWith(home) || /^(firmware|cad)\/|\.mp4$/.test(url.pathname.slice(new URL(home).pathname.length))) return;
  e.respondWith(answer(e.request));
});

async function answer(request) {
  const cache = await caches.open(NAME), old = await cache.match(request, { ignoreSearch: true });
  const fresh = fetch(request).then((r) => { if (r.ok) cache.put(request, r.clone()); return r; });
  if (!old) return fresh;
  const late = new Promise((done) => setTimeout(done, 4000, old));
  return Promise.race([fresh.catch(() => old), late]);
}
