# Runbook Catatan Kos

Server `13.140.147.40` (Ubuntu 24.04) dipakai bersama banyak aplikasi lain. **Jangan menyentuh container,
vhost, atau port milik aplikasi lain.** Semua perintah di bawah dijalankan sebagai root, kecuali
disebutkan lain.

## Peta

| Komponen | Lokasi |
|---|---|
| Domain | `kos.deluwang.my.id` → Cloudflare (proxied, SSL Full) → nginx host :443 |
| nginx | `/etc/nginx/sites-available/kos.conf`, disymlink sebagai `sites-enabled/zz-kos.conf`, ditambah `snippets/kos-proxy.conf` |
| Sertifikat | Let's Encrypt `/etc/letsencrypt/live/kos.deluwang.my.id/` (webroot `/var/www/certbot`, renew hook reload nginx). Cadangan self-signed di `/etc/nginx/ssl/kos-deluwang-my-id.*` |
| Aplikasi | `/var/www/kos/compose.yml`: `kos-app-1` (127.0.0.1:3300) dan `kos-db-1` (tanpa port publik) |
| Secret | `/var/www/kos/.env` (600): `DB_PASSWORD`, `APP_SECRET`, `PUBLIC_ORIGIN` |
| Data | `/var/www/kos/data/postgres` (uid 70), `/var/www/kos/data/proofs` (uid 10001, foto bukti) |
| Dump DB | `/var/www/kos/backups/pre-deploy-*.dump`, dibuat otomatis sebelum setiap deploy (5 terakhir disimpan) |
| Script deploy | `/usr/local/sbin/kos-deploy` (sumber: `deploy/kos-deploy.sh`) |
| User CD | `kos-deploy`: tanpa password, tidak di grup docker; hanya forced command `sudo -n /usr/local/sbin/kos-deploy` |

Karena dipakai bersama, semua perintah compose di bawah memakai:

```bash
cd /var/www/kos
```

## Cek kesehatan

```bash
curl -s https://kos.deluwang.my.id/readyz      # {"ok":true} = app dan DB sehat
kos-deploy status                               # versi aktif dan status container
docker compose logs --tail 100 app              # log JSON; tidak berisi password, token, atau nomor HP
docker compose logs --tail 100 db
```

## Deploy dan rollback

- **Normal:** push atau merge ke `main`. Pantau di GitHub Actions. Job "Deploy ke server" merah berarti
  deploy gagal dan versi lama tetap jalan (rollback otomatis).
- **Downtime:** ±7 detik per deploy (satu instance; Node butuh ±6 detik untuk start dengan batas 1 CPU).
- **Rollback manual** ke versi sebelumnya (hanya mengganti image; skema DB tidak dibalik):

  ```bash
  kos-deploy rollback
  ```

- **Deploy manual tanpa CI** (misalnya GitHub sedang gangguan), dari commit tertentu:

  ```bash
  SHA=<commit 40 karakter>
  docker build -t ghcr.io/prakosoharis/kos:$SHA "https://github.com/prakosoharis/kos.git#$SHA"
  kos-deploy deploy-local ghcr.io/prakosoharis/kos:$SHA
  ```

- **Aturan migrasi:** harus bisa dipakai versi aplikasi sebelumnya (expand/contract). Tambah kolom dengan
  nullable/default dulu, dan hapus kolom lama di rilis berikutnya. Alasannya, rollback tidak membalik skema.

## Akun dan sesi

- **Ganti password** (semua sesi akun itu dicabut). Password dibaca dari stdin:

  ```bash
  printf '%s\n' 'password-baru' | docker compose run --rm --no-deps -T app node src/server/cli.ts set-password ical
  ```

  Bisa juga lewat `/admin` → Akun → Ubah.
- **HP hilang:** `/admin` → "HP yang sedang masuk" → Cabut.
- **Login ditahan** ("Terlalu banyak percobaan"): batasnya di memori aplikasi (10 gagal per IP per 15
  menit, 100 gagal global per jam). HP yang sudah login tidak terpengaruh. Tunggu, atau restart app untuk
  me-reset: `docker compose restart app`.

## Restore database dari dump

Prosedur ini sudah diuji 2027-01-02 ke database sementara, dan hasilnya identik dengan database asli.

Uji dulu tanpa menyentuh data asli:

```bash
DUMP=$(ls -1 backups/pre-deploy-*.dump | sort | tail -1)
docker compose exec -T db createdb -U kos kos_restore_test
docker compose exec -T db pg_restore -U kos -d kos_restore_test --no-owner --exit-on-error < "$DUMP"
docker compose exec -T db psql -U kos -d kos_restore_test -c 'select count(*) from tenancies'
docker compose exec -T db dropdb -U kos kos_restore_test
```

Restore sungguhan (menimpa data, dan perubahan setelah dump hilang):

```bash
docker compose stop app
docker compose exec -T db dropdb -U kos kos
docker compose exec -T db createdb -U kos kos
docker compose exec -T db pg_restore -U kos -d kos --no-owner --exit-on-error < "$DUMP"
docker compose start app
curl -s http://127.0.0.1:3300/readyz
```

**Batasan:** tidak ada backup terjadwal, tidak ada salinan di luar server, dan foto bukti tidak di-backup
(keputusan pemilik repo, 2027-01-01). Kalau disk server rusak, data hilang.

## Sertifikat

```bash
certbot certificates -d kos.deluwang.my.id
certbot renew --cert-name kos.deluwang.my.id --dry-run
```

Timer `certbot.timer` memperpanjang otomatis, dan renew hook menjalankan `systemctl reload nginx`.

## nginx

Selalu cek dulu: `nginx -t && systemctl reload nginx`. Nama symlink `zz-kos.conf` **wajib**: nginx
memakai blok 443 pertama (urutan abjad) sebagai server default, dan kos tidak boleh mengambil peran itu
dari aplikasi lain.

Rentang IP Cloudflare untuk `set_real_ip_from` ditulis manual di `kos.conf` (diambil 2027-01-02). Periksa
sesekali di https://www.cloudflare.com/ips/. Kalau ada rentang baru yang belum masuk, pengunjung dari
rentang itu akan tercatat dengan IP Cloudflare, dan batas kiriman per IP jadi kurang akurat.

## Rotasi secret

- **Deploy key:** buat key baru (`ssh-keygen -t ed25519`), ganti baris di
  `/home/kos-deploy/.ssh/authorized_keys` dengan awalan
  `restrict,command="sudo -n /usr/local/sbin/kos-deploy"`, lalu perbarui secret `DEPLOY_SSH_KEY` di GitHub.
- **`APP_SECRET`:** ubah di `.env`, lalu `docker compose up -d app`. Dampaknya hanya hash IP untuk rate
  limit bukti; sesi tidak terpengaruh.
- **`DB_PASSWORD`:** ubah password di Postgres (`ALTER USER kos PASSWORD '...'`), ubah juga di `.env`, lalu
  `docker compose up -d app`.

## Masalah umum

| Gejala | Periksa |
|---|---|
| 502 dari Cloudflare | `kos-deploy status`; `docker compose logs app`; `docker compose up -d app` |
| `/readyz` 503 | DB mati (`docker compose ps db`) atau folder foto tidak bisa ditulis (pemilik harus uid 10001) |
| Job deploy merah di "migrasi gagal" | Versi lama tetap jalan. Lihat log job, perbaiki migrasi di commit baru (jangan ubah migrasi lama) |
| Server reboot | Container punya `restart: unless-stopped` dan menyala sendiri. Cek dengan `kos-deploy status` |
| Disk penuh | `df -h /`; dump lama di `backups/` otomatis dibatasi 5; log container dirotasi 10 MB × 5 |
| Penghuni tidak bisa kirim bukti (429) | Batas 6 kiriman per kamar per hari, 20 per IP per jam, 200 total per hari. Minta kirim lewat WA dulu |
