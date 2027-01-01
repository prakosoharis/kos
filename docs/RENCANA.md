# Catatan Kos: Rencana (Tahap 1)

Status: draf, menunggu persetujuan. Belum ada kode aplikasi yang ditulis.

## 0. Keputusan setelah tahap 1 (jawaban pemilik, 2027-01-01)

Keputusan ini menggantikan bagian terkait di bawah maupun di dokumen awal.

| Topik | Keputusan |
|---|---|
| Kamar terakhir Kalisari | 28 (26 kamar disewakan, Rp 14.050.000) |
| Backup terjadwal + salinan offsite | **Tidak dibuat.** §3.17 batal. Deploy tetap membuat `pg_dump` lokal sebelum migrasi (5 terakhir disimpan) sebagai pengaman migrasi |
| Notifikasi/alert | **Tidak dibuat.** §3.18 batal |
| Repo | Publik, push langsung ke `main` tanpa PR |
| Login | **Username + password** (bukan PIN). Satu akun saja dengan peran admin. Halaman admin tidak ditautkan dari tampilan pemilik. §3.9 diganti: password minimal 8 karakter, ditolak kalau sama dengan username atau ada di daftar password populer |
| TLS origin | Let's Encrypt lewat certbot webroot |
| Perubahan server di §8 | Disetujui |

## 1. Kondisi server (dicek 2027-01-01, hanya baca)

| Item                      | Temuan                                                                                                                              | Dampak                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| OS                        | Ubuntu 24.04.5, kernel 6.8, 6 vCPU, RAM 11 GiB (9,4 GiB tersedia), swap 4 GiB                                                       | Cukup lega                                                                                     |
| Disk                      | `/` 193 GB, terpakai 24%, sisa 148 GB                                                                                               | Cukup lega                                                                                     |
| Docker                    | Engine 29.10, Compose v5.8. `daemon.json`: bind default `127.0.0.1`, log json-file 20m×5                                            | Port container otomatis hanya ke localhost, rotasi log sudah ada secara global                 |
| Container lain            | 25 container: vod, vod-short, viking, gajikini, sniper-xau, 3× Postgres (5432, 5433, internal), Mongo, Redis, MinIO                 | Tidak disentuh. Catatan Kos memakai project, network, dan Postgres sendiri                     |
| Port terpakai (localhost) | 3000-3002, 3006, 3010, 3120-3122, 3200-3202, 4100, 5000, 5432, 5433, 6380, 8089, 8188, 9000-9003, 13000, 13001, 18080, 27017        | **Catatan Kos di `127.0.0.1:3300`** (kosong)                                                   |
| Port publik               | 22 (sshd), 80/443 (nginx)                                                                                                           | Tetap begitu                                                                                   |
| Reverse proxy             | nginx 1.24 (paket Ubuntu), vhost di `sites-available` + symlink `sites-enabled`, tidak ada `real_ip` global                         | Tambah **satu file baru** `kos.conf`. File lain tidak disentuh                                 |
| TLS                       | certbot terpasang (timer renew jalan) dan webroot `/var/www/certbot` ada. `trade.deluwang.my.id` memakai sertifikat self-signed     | Lihat §3                                                                                       |
| DNS                       | `kos.deluwang.my.id` → IP Cloudflare (proxied, oranye). NS Cloudflare. Menurut komentar di `trade-deluwang.conf`, SSL zona = "Full" | IP asli harus dari `CF-Connecting-IP`, hanya dipercaya kalau datang dari rentang IP Cloudflare |
| Firewall                  | ufw nonaktif, `INPUT ACCEPT`                                                                                                        | Aman untuk kita karena semua port container hanya di 127.0.0.1. Tidak saya ubah                |
| SSH                       | root hanya pubkey, tetapi `PasswordAuthentication yes` berlaku untuk user lain                                                      | Bukan ranah saya. User deploy nanti tanpa password. Saran: matikan password auth               |
| `/var/www`                | certbot, gajikini, html, sniper-xau, viking, vod, vod-short                                                                         | Tambah `/var/www/kos`                                                                          |
| Alat backup               | gpg, zstd. Tidak ada restic, rclone, atau aws-cli                                                                                   | restic dijalankan sebagai **container** (image di-pin), jadi tidak ada paket baru di host      |
| Cron                      | hanya sistem + certbot, root tanpa crontab                                                                                          | Tambah `/etc/cron.d/kos-*`                                                                     |

Repo `github.com/prakosoharis/kos` sudah ada, masih kosong, dan **publik** (anonim dapat HTTP 200). Dokumen meminta private. Lihat pertanyaan.

## 2. Arsitektur

```
HP ──HTTPS──> Cloudflare ──HTTPS (Full)──> nginx host :443 (kos.conf)
                                             │  real_ip dari CF-Connecting-IP (hanya dari rentang CF)
                                             ▼
                                  127.0.0.1:3300 ─> container app (Fastify, non-root)
                                                      │  network kos_internal (subnet tetap)
                                                      ├─> container db (postgres:18-alpine, tanpa port publik)
                                                      └─> volume /var/www/kos/data/proofs (foto)
```

- **Satu container app** melayani API `/api/v1` dan file statis hasil build Vite (Preact). Tidak perlu container frontend terpisah. Satu image berarti satu tag SHA, dan rollback cukup satu langkah.
- **Node 26** (LTS aktif per Januari 2027), TypeScript strict, Fastify 5.
- **Validasi dan OpenAPI:** TypeBox + `@fastify/swagger`. Schema yang sama dipakai untuk validasi, tipe TS, dan dokumen di `/api/docs` (khusus admin).
- **DB:** `pg` dengan SQL mentah, tanpa ORM. Migrasi berupa file SQL berversi (`migrations/NNNN_nama.sql`), dijalankan runner kecil sendiri: tabel `schema_migrations` + checksum + `pg_advisory_lock`.
- **Gambar:** `sharp` (libvips). Deteksi format dari isi file, lalu rotate sesuai EXIF, resize maksimal 1600px, encode ulang ke JPEG, dan buang semua metadata (termasuk GPS).
- **Frontend:** Vite + Preact, tanpa router besar (hash/route sederhana), service worker untuk PWA.
- **Tes:** Vitest (unit dan integrasi dengan Postgres asli via Testcontainers atau service CI), Playwright (E2E viewport 360×740).
- **Lint dan format:** Biome (satu alat untuk lint + format), `tsc --noEmit`.

### Struktur repo

```
src/server/      Fastify: routes/, domain/ (aturan tagihan murni), db/, auth/, uploads/
src/web/         Preact: halaman pemilik, /bayar, admin
migrations/      SQL berversi
seed/            data kamar (idempotent)
deploy/          compose.prod.yml, nginx/kos.conf, scripts/ (deploy, rollback, backup, restore)
tests/           unit/, integration/, e2e/
docs/            rencana, runbook, panduan orang tua
CLAUDE.md
```

## 3. Keputusan yang perlu Anda ketahui (dan bagian dokumen yang saya sesuaikan)

1. **TLS origin.** Cloudflare sudah menangani HTTPS di sisi pengunjung. Untuk jalur Cloudflare ke origin, saya usul **Let's Encrypt lewat `certbot --webroot /var/www/certbot`** khusus `kos.deluwang.my.id`, diperpanjang otomatis oleh timer certbot yang sudah jalan. Sertifikatnya valid, jadi host ini bisa dinaikkan ke "Full (strict)" lewat Configuration Rule per-hostname tanpa mengubah mode zona (trade.* yang self-signed tidak ikut terpengaruh). Alternatifnya self-signed seperti trade.*, yang rentan MITM antara CF dan origin.
2. **IP asli.** Di `kos.conf` saja: `set_real_ip_from <rentang CF>; real_ip_header CF-Connecting-IP;`. nginx menimpa (bukan menambah) `X-Forwarded-For` dengan `$remote_addr`. Fastify `trustProxy` hanya mempercayai gateway subnet network compose. Siapa pun yang menembak IP origin langsung dengan header palsu tetap tercatat dengan IP aslinya.
3. **HSTS** `max-age=31536000` **tanpa** `includeSubDomains`, supaya subdomain deluwang.my.id lain tidak ikut terkunci ke HTTPS.
4. **Cloudflare:** Rocket Loader, Email Obfuscation, dan Auto Minify perlu mati untuk host ini karena menyisipkan script yang akan diblok CSP. Respons API dan foto memakai `Cache-Control: no-store`.
5. **Tombol "Batal" beberapa detik = operasi kebalikan di server**, bukan menunda penyimpanan di HP. Menunda berarti data hilang kalau aplikasi ditutup, dan itu sama dengan "pura-pura menyimpan". Pasangannya: lunas ↔ void, void ↔ restore, checkout ↔ reopen, setujui/tolak bukti ↔ reset, ubah data ↔ PATCH nilai lama. Untuk **penghuni baru** belum ada kebalikannya, jadi saya tambah endpoint `POST /tenancies/:id/cancel` (soft: `cancelled_at`, hanya boleh kalau belum ada pembayaran aktif).
6. **Periode disimpan sebagai `date` tanggal 1**, bukan text. Ini memudahkan range query dan constraint.
7. **Rencana keluar yang sudah lewat tapi belum di-checkout: tetap ditagih.** Orangnya secara fakta masih menempati kamar. Kamar diberi tulisan "Rencana keluar sudah lewat". Yang menentukan tagihan hanya `moved_out` (tanggal keluar sebenarnya). Checkout dengan tanggal di masa depan ditolak.
8. **Bukti untuk kamar yang sekarang ditempati orang lain:** saat disetujui, pembayaran ditautkan ke penghuni aktif _saat itu_. Peringatan tambahan muncul kalau bulan bukti di luar masa tagih penghuni tersebut (mis. bukti bulan lalu milik penghuni lama).
9. **PIN unik + login hanya dengan PIN** (tanpa pilih nama, paling sederhana untuk orang tua). Login berarti argon2 verify ke semua akun aktif, dan dengan kurang dari 10 akun itu paling lama sekitar 1 detik. Hanya admin yang mengatur PIN, jadi pesan "PIN sudah dipakai" tidak membocorkan apa pun ke pemilik. PIN ditolak kalau berurutan, berulang, pola tanggal lahir umum (DDMMYY/YYMMDD pada rentang yang masuk akal), atau ada di daftar PIN populer.
10. **Rate limit login:** per IP (5 gagal per 15 menit) + global (misalnya 50 gagal per jam untuk semua IP, lalu login baru dijeda). Session yang sudah ada **tidak pernah** terpengaruh, jadi HP orang tua yang sudah login tetap jalan saat diserang. Limiter disimpan di memori karena hanya ada satu instance. Reset saat deploy bisa diterima.
11. **Rate limit kirim bukti:** per IP (misalnya 10 per jam, longgar karena WiFi bersama), per kamar (misalnya 6 per hari), dan global (misalnya 200 per hari). Per kamar dihitung dari tabel `proofs`, jadi tetap berlaku setelah restart. Risiko yang tersisa: orang iseng bisa menghabiskan kuota satu kamar. Kalau terjadi, pesan errornya menyuruh penghuni kirim lewat WA seperti biasa.
12. **CSRF:** cookie `SameSite=Lax` (bukan Strict, karena link dari WhatsApp ke `/` akan tampak "belum login" kalau Strict), ditambah token sinkron per session di header `X-CSRF-Token`, ditambah cek `Origin`. Endpoint publik `/public/proofs` tidak butuh session. Perlindungannya dari Idempotency-Key + rate limit.
13. **Idempotency-Key** disimpan sebagai kolom unik di `proofs` dan `payments`. Kalau key sama dengan isi sama, server mengembalikan hasil yang lama. Kalau key sama tapi isi beda, server menjawab 422. Tidak perlu tabel idempotency generik.
14. **Publik tidak bocor:** `/public/rooms` hanya mengembalikan `{slug, nama, kamar:[{nomor, harga_dasar}]}` untuk kamar jenis sewa, tanpa status. Respons `/public/proofs` selalu sama ("Bukti sudah terkirim") baik kamarnya kosong maupun terisi.
15. **Deploy user berhak minimal:** user `kos-deploy` **tidak** masuk grup docker (itu setara root). Di `authorized_keys` dipasang `restrict,command="sudo /usr/local/sbin/kos-deploy"`, dan sudoers hanya mengizinkan script itu. Script membaca `SSH_ORIGINAL_COMMAND` (`deploy <sha40>` atau `rollback`) dan memvalidasinya dengan regex. Token GHCR **tidak disimpan di server**: CI mengirim `GITHUB_TOKEN` (packages:read, berlaku selama job) lewat stdin, lalu dipakai login di `DOCKER_CONFIG` sementara dan dihapus setelah pull.
16. **Alur deploy:** pull image SHA baru, backup DB, migrasi (dengan image baru, `run --rm`), ganti container app, cek `/readyz` sampai 60 detik, dan kalau gagal otomatis kembali ke image sebelumnya. Migrasi wajib expand/contract: kolom baru nullable/default, hapus kolom baru di rilis berikutnya. Downtime saat ganti container kira-kira 2-5 detik (satu instance). Untuk skala ini saya anggap wajar. Image lama tidak di-prune (simpan 3 terakhir) supaya rollback tidak butuh registry.
17. **Backup:** container `restic` (image di-pin) ke **dua repo**, lokal `/var/backups/kos-restic` dan offsite. Enkripsi bawaan restic (AES-256), password di `/var/www/kos/.env.backup` mode 600, dengan salinan yang **harus Anda simpan di password manager** (tanpa itu backup tidak bisa dibuka). Isinya `pg_dump -Fc` + folder foto. Retensi `--keep-daily 7 --keep-weekly 4`. Script restore ke DB sementara + verifikasi jumlah baris dan checksum foto, lalu diuji sungguhan di tahap 6.
18. **Alert (usulan paling sederhana):** **healthchecks.io** (gratis), dua check:
    - `kos-backup`: script backup ping `/start`, ping sukses, atau `/fail`. Kalau tidak ada ping lebih dari 26 jam, ada alert.
    - `kos-up`: cron server tiap 5 menit `curl https://kos.deluwang.my.id/readyz` (menguji rantai penuh CF → nginx → app → DB) dan ping hanya kalau OK. Server mati berarti tidak ada ping, dan itu juga memicu alert. Satu layanan menangkap app mati, DB mati, server mati, dan backup gagal.

    Notifikasi ke email atau Telegram Anda.
19. **Repo:** nama `prakosoharis/kos` (bukan `catatan-kos`). GitHub Actions di-pin ke commit SHA, base image di-pin ke digest, dan Dependabot memperbarui keduanya.
20. **Secret scanning:** gitleaks (binary di-pin, dijalankan langsung, bukan action berlisensi) di CI + pre-commit opsional. **Audit dependency:** `npm audit --omit=dev --audit-level=high` + `actions/dependency-review-action` di PR.

## 4. Aturan tagihan (akan jadi fungsi murni + unit test)

- `today` = tanggal hari ini di Asia/Jakarta. Server tidak pernah memakai `new Date()` mentah untuk logika tanggal.
- `anniv(bulan) = min(hari(move_in), jumlah_hari(bulan))`.
- Bulan **B ditagih** kalau `B ≥ billing_start` dan `B ≥ bulan(move_in)` dan (belum keluar, atau `B < bulan(moved_out)`, atau (`B = bulan(moved_out)` dan (`B = bulan(move_in)` atau `hari(moved_out) > anniv(B)`))).
- Default `billing_start` = `max(bulan_ini_jakarta, bulan(move_in))`. Bisa diubah.
- Status per bulan: **Lunas** (ada pembayaran aktif) / **Cek bukti** (ada bukti `baru`) / **Belum bayar** (bulan ditagih dan ≤ bulan ini) / **Belum waktunya** (bulan ditagih dan > bulan ini) / tidak ditampilkan (tidak ditagih).
- Status kotak di papan untuk periode P: **Kosong** kalau tidak ada tenancy yang menempati P, selain itu status bulan P milik tenancy tersebut. Prioritasnya Lunas > Cek bukti > Belum.

Kasus tes wajib: masuk 5, keluar 5 Mar → Mar tidak ditagih. Keluar 6 Mar → ditagih. Masuk dan keluar di bulan yang sama → ditagih. Masuk 31, keluar 28 Feb 2027 → tidak ditagih (anniv = 28). Masuk 31, keluar 29 Feb 2028 → tidak ditagih (anniv = 29). Masuk 28, keluar 29 Feb 2028 → ditagih. Pergantian tahun Des→Jan. `today` pukul 23:30 WIB 31 Jan (masih 16:30 UTC) dibandingkan 00:30 WIB 1 Feb (masih 17:30 UTC 31 Jan).

## 5. Seed kamar

- File `seed/rooms.ts` berisi deklarasi data. Perintahnya `INSERT ... ON CONFLICT (property_id, number) DO NOTHING`, jadi idempotent dan tidak menimpa harga atau label yang diubah lewat admin.
- Gending 1-30: 27 sewa, Rp 15.650.000. Kalisari 1-28: 26 sewa, Rp 14.050.000.
- Tes: seed dijalankan dua kali pada DB kosong, lalu dicek jumlah dan total sesuai angka di atas. Ada juga tes bahwa seed tidak menimpa harga yang sudah diubah.
- Akun admin pertama **tidak** di-seed dengan PIN default. Dibuat dengan `docker compose run --rm app node dist/cli.js create-admin` (PIN dimasukkan interaktif, tidak muncul di history shell atau log).

## 6. Perubahan model data dibanding dokumen

| Dokumen   | Draf saya                                                                          | Alasan                                                                        |
| --------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `periode` | `date` tanggal 1 + CHECK                                                           | Range query, constraint                                                       |
| tenancies | + `cancelled_at/by`, `created_by`, `updated_by/at`                                 | Undo penghuni baru, jejak perubahan                                           |
| payments  | + `proof_id unique`, `idempotency_key unique`, `voided_by`, `recorded_at`          | Satu bukti jadi paling banyak satu pembayaran; idempotency; siapa membatalkan |
| proofs    | + `file_sha256`, `file_bytes`, `submitter_ip_hash`, `reviewed_at`; `room_id` wajib | Verifikasi restore, rate limit tanpa menyimpan IP mentah                      |
| sessions  | `token_hash` (sha256) sebagai PK, `csrf_token`, `revoked_by`, `user_agent`         | Token mentah tidak pernah ada di DB; cabut dari admin                         |
| users     | `role` enum, `disabled_at`                                                         | Admin vs pemilik; nonaktifkan tanpa hapus                                     |

Skema lengkap: [`migrations/0001_init.sql`](../migrations/0001_init.sql).

## 7. Tambahan API di luar tabel dokumen

- `POST /tenancies/:id/cancel`: undo penghuni baru (lihat §3.5).
- `GET /admin/sessions` dan `POST /admin/sessions/:id/revoke`: dokumen meminta session bisa dicabut dari halaman admin.

## 8. Tahapan

1. **Rencana** (dokumen ini) ← sekarang
2. **Fondasi:** git init, push, CI (lint, typecheck, test, build image, audit, gitleaks), migrasi 0001, seed + tes, login PIN/session/CSRF, CLAUDE.md
3. **API:** semua endpoint, tes integrasi + hak akses per endpoint + tes konkurensi, OpenAPI
4. **Tampilan pemilik**
5. **Form penghuni + cek bukti**, PWA
6. **Deploy:** (minta izin dulu) vhost nginx, sertifikat, user deploy, compose, CD, backup, alert, uji restore, uji rollback
7. **Serah terima:** README, runbook, panduan satu halaman dengan gambar layar

Perubahan di server yang akan saya minta izinnya di tahap 6 (belum dilakukan apa pun):
`/var/www/kos/`, `/etc/nginx/sites-available/kos.conf` + symlink (file baru, `nginx -t` sebelum reload), sertifikat LE untuk `kos.deluwang.my.id`, user `kos-deploy` + `/etc/sudoers.d/kos-deploy` + `/usr/local/sbin/kos-deploy`, `/etc/cron.d/kos-backup` dan `kos-uptime`, `/var/backups/kos-restic`. Firewall dan DNS tidak diubah.
