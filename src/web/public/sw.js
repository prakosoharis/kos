/*
 * Service worker Catatan Kos.
 * Hanya menyimpan tampilan aplikasi (HTML, JS, CSS, ikon) supaya aplikasi tetap terbuka saat sinyal
 * hilang. Permintaan ke /api TIDAK pernah disimpan atau diantrekan: saat offline, aplikasi menampilkan
 * pesan jelas dan tidak berpura-pura menyimpan.
 */
const CACHE = 'kos-shell-v1'
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png', '/favicon.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname === '/healthz' || url.pathname === '/readyz') return

  if (req.mode === 'navigate') {
    // Halaman: ambil dari jaringan dulu supaya selalu versi terbaru; kalau offline pakai salinan.
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put('/', copy))
          }
          return res
        })
        .catch(() => caches.match('/').then((r) => r || Response.error())),
    )
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    // Nama file berisi hash, jadi aman disimpan permanen.
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone()
              caches.open(CACHE).then((c) => c.put(req, copy))
            }
            return res
          }),
      ),
    )
  }
})
