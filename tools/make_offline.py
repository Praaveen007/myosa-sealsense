"""Writes sw.js, the small program that lets the website work without internet
after the first visit. Run it before every push:  python tools/make_offline.py"""
import hashlib, pathlib

root = pathlib.Path(__file__).resolve().parent.parent
files = ["index.html", "manifest.webmanifest", "courier/index.html", "myosa-sealsense.md"]
files += sorted(p.relative_to(root).as_posix() for p in (root / "site").rglob("*")
                if p.is_file() and not {"esp-web-tools", "licenses"} & set(p.parts) and p.name not in ("package.json", "cover.jpg"))
digest = hashlib.sha256()
for f in files:
    digest.update(f.encode() + b"\0" + (root / f).read_bytes())
version = digest.hexdigest()[:12]
size = sum((root / f).stat().st_size for f in files)

(root / "sw.js").write_text("""// Written by tools/make_offline.py. Don't edit.
// New files come from the network. If there is no network, or it takes more than
// 4 seconds, the copy from the last visit is used.
const NAME = 'sealsense-%s';
const FILES = %s;

self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(['./', 'courier/', ...FILES].map((f) => new Request(f, { cache: 'no-cache' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('sealsense-') && n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url), home = new URL('./', self.location).href;
  if (e.request.method !== 'GET' || !url.href.startsWith(home) || /^(firmware|cad)\\/|\\.mp4$/.test(url.pathname.slice(new URL(home).pathname.length))) return;
  e.respondWith(answer(e.request));
});

async function answer(request) {
  const cache = await caches.open(NAME), old = await cache.match(request, { ignoreSearch: true });
  const fresh = fetch(request).then((r) => { if (r.ok) cache.put(request, r.clone()); return r; });
  if (!old) return fresh;
  const late = new Promise((done) => setTimeout(done, 4000, old));
  return Promise.race([fresh.catch(() => old), late]);
}
""" % (version, "[\n" + "".join("  '%s',\n" % f for f in files) + "]"))
print(f"sw.js: {len(files)} files, {size / 1e6:.2f} MB, version {version}")
