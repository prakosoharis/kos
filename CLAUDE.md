# Catatan Kos

Aplikasi web untuk mencatat penghuni dan pembayaran dua kos (Gending, Kalisari). Pengguna utamanya
orang tua pemilik repo yang sangat awam teknologi dan memakai HP, jadi **kalau harus memilih antara
fitur lebih banyak dan tampilan lebih sederhana, pilih yang sederhana.** Semua teks UI dan pesan error
ditulis dalam bahasa Indonesia sehari-hari tanpa istilah teknis.

Rencana lengkap dan alasan keputusan: `docs/RENCANA.md`. Operasional server: `docs/RUNBOOK.md`.
Panduan pemilik: `docs/panduan/` (gambar layar dibuat ulang lewat `tests/e2e/panduan.spec.ts`,
PDF lewat `scripts/make-panduan-pdf.ts`). Kalau tampilan berubah, perbarui gambar dan PDF panduan.

## Perintah

```bash
npm run db:up          # Postgres dev/tes di 127.0.0.1:55432 (tmpfs, data hilang saat container mati)
npm test               # unit + integrasi (butuh db:up); TEST_DATABASE_URL untuk override
npm run test:unit
npm run test:int
npm run test:e2e       # build + Playwright di viewport 360x740 (butuh db:up; DB kos_e2e dibuat ulang)
npm run lint           # biome; npm run format untuk memperbaiki
npm run typecheck      # tsc server + web
npm run build          # build frontend ke dist/web
npm run dev            # server dengan .env
npm run migrate        # migrasi + seed kamar (idempotent)
npm run cli -- create-user <username> <nama> <admin|pemilik>   # password dari stdin
npm run cli -- set-password <username>                         # password dari stdin, mencabut semua sesi
docker build -t kos:local .
```

## Stack dan keputusan arsitektur

- Node 26. Server TypeScript dijalankan **langsung** dengan type stripping bawaan Node (tanpa langkah
  build). Karena itu: hanya sintaks yang bisa dihapus (`erasableSyntaxOnly`: tanpa enum, namespace,
  parameter property), dan import relatif wajib memakai ekstensi `.ts`.
- Fastify 5 + TypeBox (`@fastify/type-provider-typebox`). Schema route = validasi = OpenAPI.
- PostgreSQL 18, `pg` dengan SQL mentah, tanpa ORM. Tipe `date` dikembalikan sebagai string.
- Migrasi: `migrations/NNNN_nama.sql`, runner sendiri di `src/server/db/migrate.ts` (checksum +
  advisory lock). **Jangan pernah mengubah file migrasi yang sudah di-merge.** Tambah file baru.
  Migrasi harus kompatibel dengan versi aplikasi sebelumnya (expand/contract), karena rollback hanya
  mengganti image dan tidak membalik skema.
- Hash password: `crypto.argon2` bawaan Node (argon2id, format PHC). Tidak ada dependency native.
- Frontend: Vite + Preact di `src/web`, dilayani oleh container yang sama dari `dist/web`.
- Satu image, satu container app + satu container Postgres. Foto bukti di volume `/data/proofs`
  dengan nama acak, tidak di DB dan tidak di folder publik.
- Login memakai username + password (bukan PIN seperti di dokumen awal, atas permintaan pemilik
  repo). Produksi hanya punya satu akun dengan peran admin. Halaman admin tidak ditautkan dari
  tampilan pemilik.
- Rate limit disimpan di memori (satu instance). Login: 10 gagal per IP per 15 menit, 100 gagal
  global per jam. Batas ini hanya menahan login baru; sesi yang sudah ada tidak terpengaruh.
- CSRF: cek header `Origin` == `PUBLIC_ORIGIN` untuk semua POST/PUT/PATCH/DELETE di `/api`, ditambah
  header `X-CSRF-Token` yang cocok dengan sesi untuk route yang butuh login. Cookie `SameSite=Lax`.
- Sesi: token acak di cookie (`__Host-kos` di produksi), di DB hanya `sha256(token)`, berlaku 180 hari.
- Format error API selalu `{ "error": { "code", "message" } }`, dengan message siap tampil.
- Jangan log password, token, cookie, nomor HP, atau isi foto.

## API (`/api/v1`, OpenAPI di `/api/docs` khusus admin)

- Route ada di `src/server/routes/*.ts`, logika tagihan murni di `src/server/domain/billing.ts`,
  perhitungan papan/bulan di `src/server/services/{board,ledger}.ts`.
- Hak akses dipasang sebagai hook `onRequest: requireRole('pemilik' | 'admin')` di setiap route (bukan
  preHandler), supaya 401/403 selalu keluar sebelum validasi body. `tests/integration/access.test.ts`
  membaca semua endpoint dari spesifikasi OpenAPI dan memastikan setiap endpoint non-publik menjawab
  401 tanpa login dan 403 tanpa token CSRF. Endpoint baru otomatis ikut dites; kalau menambah endpoint
  publik, daftarkan di set `PUBLIC` di tes itu.
- Endpoint tambahan di luar dokumen awal: `POST /tenancies/:id/cancel` (undo penghuni baru) dan
  `GET /admin/sessions`, `POST /admin/sessions/:id/revoke`.
- POST tanpa body diperlakukan sebagai `{}`. Error validasi menyebut nama kolom dalam bahasa Indonesia
  (`FIELD_LABELS` di `app.ts`).
- Invarian pembayaran: setiap pembayaran aktif harus jatuh di bulan yang ditagih. PATCH dan checkout
  ditolak (409 `PEMBAYARAN_DI_LUAR_MASA_SEWA`) kalau akan melanggarnya.
- Bukti ↔ pembayaran: `accept` membuat pembayaran dengan `proof_id`. `reset` bukti yang diterima me-void
  pembayarannya. `void` pembayaran dari bukti mengembalikan bukti ke `baru`, dan `restore` menerimanya
  lagi. Satu bukti paling banyak punya satu pembayaran aktif (`payments_one_active_per_proof`).
- Upload: `sharp` mengecek format dari isi file (hanya jpeg/png/webp), rotate, resize ≤1600px, encode
  ulang ke JPEG tanpa metadata. File disimpan di `UPLOAD_DIR/<32 hex>` dengan mode 600.
- Rate limit bukti: per IP 20/jam (memori), per kamar 6/hari dan total 200/hari (dihitung dari tabel).
- `app.today()` / `app.currentPeriod()` memakai jam yang bisa diganti (`BuildOptions.now`). Tes integrasi
  memakai 15 Maret 2027 10.00 WIB.

## Frontend (`src/web`)

- Preact tanpa library state/router: `router.ts` (History API), `store.ts` (pesan "Batal", status online,
  event `kos:changed` untuk memuat ulang setelah undo), `api.ts` (fetch + CSRF + pesan error siap tampil).
- Halaman: `/` papan, `/kamar/:id`, `/bukti` (cek bukti, `?status=ditolak`, `?id=` untuk fokus),
  `/bayar` (publik, tanpa login, `?k=gending-5` mengisi kos dan kamar), dan `/admin` (kamar/harga, akun,
  sesi; tidak ditautkan dari tampilan pemilik, dibuka lewat URL).
- `/bayar`: foto diperkecil di HP (`image.ts`, ≤1600px JPEG 0,8) lalu diunggah lewat XHR supaya ada
  progres. Idempotency-Key dibuat sekali per isian dan hanya diganti kalau isian berubah, jadi kiriman
  ulang setelah gagal tidak dobel. Nama, kos, dan kamar diingat di localStorage setelah berhasil.
- PWA: `public/manifest.webmanifest`, ikon dari `scripts/make-icons.ts`, dan `public/sw.js`. Service
  worker hanya meng-cache tampilan aplikasi (navigasi: network-first; `/assets`: cache-first). `/api`
  tidak pernah di-cache atau diantrekan. Kalau logika cache di `sw.js` berubah, naikkan konstanta `CACHE`.
- Tidak ada inline style/script di HTML (CSP `'self'`). Semua gaya ada di `styles.css` dengan token warna di
  `:root`. Satu-satunya nilai dinamis adalah lebar progress bar lewat `style={{ width }}` (CSSOM, diizinkan CSP).
- Bahasa visual: kartu putih tanpa bingkai dengan bayangan halus, dan satu warna utama (`--primary`). Hanya hal
  yang perlu tindakan yang berwarna kuat: kamar belum bayar merah solid, cek bukti kuning. Yang sudah beres
  memakai warna lembut (lunas hijau muda, kosong putih bergaris). Ikon SVG ada di `components/Icon.tsx`.
- Gaya tombol: utama (biru), `btn-secondary` (biru muda), `btn-neutral` (abu-abu, untuk "Tidak jadi" dan
  "Batalkan"), `btn-danger` (merah muda, tindakan yang mengosongkan atau menolak), `btn-wa`, dan `btn-warn`.
- Aturan tampilan: huruf isi >= 18px, tombol >= 52px, tanpa scroll horizontal di 360px (dicek E2E),
  dan status selalu ditulis dengan kata.
- Tidak ada optimistic update: tampilan berubah hanya setelah server menjawab sukses. Saat offline,
  tombol simpan dinonaktifkan dan muncul banner.
- Setiap tindakan pemilik menampilkan tombol "Batal" selama 8 detik, yang memanggil operasi kebalikan.

## Aturan bisnis (ringkas, detail di docs/RENCANA.md §4)

- Satu kamar hanya punya satu penghuni aktif. Dijaga partial unique index `tenancies_one_active_per_room`.
- Tagihan per bulan kalender, zona Asia/Jakarta (`src/server/lib/time.ts`). Bulan masuk ditagih penuh.
- Bulan keluar hanya ditagih kalau hari keluar > hari masuk. Hari masuk yang tidak ada di bulan itu
  dipotong ke hari terakhir bulan. Masuk dan keluar di bulan yang sama tetap ditagih.
- `billing_start` ("tagihan mulai bulan") default = max(bulan ini, bulan masuk).
- Rencana keluar yang sudah lewat tapi belum di-checkout tetap ditagih. Yang menentukan hanya `moved_out`.
- Satu pembayaran aktif per penghuni per bulan (`payments_one_active`). Bayar di muka boleh.
- Jumlah pembayaran disalin saat dicatat. Perubahan harga tidak mengubah pembayaran lama.
- Bukti dari penghuni tidak pernah otomatis jadi lunas.
- Tidak ada hard delete untuk data bisnis. Pembatalan memakai `*_at` + `*_by`, dan semua tindakan
  dicatat di `audit_log`.
- Uang = integer rupiah. Periode = `date` tanggal 1.
- "Batal" di UI = operasi kebalikan di server (void/restore, checkout/reopen, accept/reset, cancel tenancy).

## Data awal

Gending 1-30 (27 disewakan, Rp 15.650.000) dan Kalisari 1-28 (26 disewakan, Rp 14.050.000), di
`src/server/db/seed-data.ts`. Seed memakai `ON CONFLICT DO NOTHING`, jadi tidak menimpa perubahan
dari admin. Tes: `tests/unit/seed-data.test.ts`, `tests/integration/schema.test.ts`.

## Repo dan deploy

- Repo publik `prakosoharis/kos`. Pemilik memilih push langsung ke `main` (tanpa PR). **Jangan pernah
  commit secret atau data penghuni.** gitleaks berjalan di CI.
- GitHub Actions dan base image di-pin ke SHA/digest. Dependabot memperbaruinya.
- Server: Ubuntu 24.04, banyak aplikasi lain berjalan di sana. **Jangan menyentuh container, vhost,
  atau port milik aplikasi lain.** App: `/var/www/kos`, `127.0.0.1:3300`, nginx vhost
  `/etc/nginx/sites-available/kos.conf`, domain `kos.deluwang.my.id` di belakang Cloudflare (proxied,
  SSL Full). IP asli diambil dari `CF-Connecting-IP`, dan hanya dipercaya dari rentang IP Cloudflare.
- Deploy (lihat `deploy/`): push ke `main` → semua job CI lulus → job `deploy` build dan push
  `ghcr.io/prakosoharis/kos:<sha>` → SSH sebagai `kos-deploy` (forced command `sudo /usr/local/sbin/kos-deploy`,
  tanpa shell, tanpa grup docker, token GHCR sementara lewat stdin). Script: `pg_dump` ke
  `/var/www/kos/backups` (5 terakhir disimpan) → migrasi dengan image baru → retag `:current` → `up -d app`
  → `/readyz` sampai 30 detik → rollback otomatis ke `:previous` kalau gagal.
- Di server (sebagai root): `kos-deploy status`, `kos-deploy rollback`, `kos-deploy deploy-local <image>`.
  Compose ada di `/var/www/kos/compose.yml` (salinan `deploy/compose.prod.yml`), secret di `/var/www/kos/.env` (600).
- nginx: `/etc/nginx/sites-available/kos.conf` disymlink sebagai `sites-enabled/zz-kos.conf`. Nama `zz-` wajib
  supaya blok 443 kos tidak menjadi server default untuk hostname lain. Sertifikat Let's Encrypt lewat webroot
  `/var/www/certbot`, dengan renew hook `systemctl reload nginx`. Snippet proxy: `/etc/nginx/snippets/kos-proxy.conf`.
- Data: `/var/www/kos/data/postgres` (milik uid 70) dan `/var/www/kos/data/proofs` (milik uid 10001).
- Minta izin sebelum mengubah firewall, DNS, konfigurasi proxy, atau menghapus apa pun di server.
- Tanpa backup terjadwal dan tanpa notifikasi (keputusan pemilik repo, 2027-01-01).

## Tidak dikerjakan

Payment gateway, WhatsApp API otomatis, aplikasi native, akun penghuni, laporan pajak, OCR. Jangan
membangun persiapan untuk fitur-fitur ini.
