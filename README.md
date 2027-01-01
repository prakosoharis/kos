# Catatan Kos

Aplikasi web untuk mencatat penghuni dan pembayaran dua kos (Gending dan Kalisari). Dipakai pemilik
kos lewat HP, sementara penghuni mengirim bukti transfer lewat link tanpa akun.

- Produksi: https://kos.deluwang.my.id (form penghuni: `/bayar`, pengaturan admin: `/admin`)
- Panduan untuk pemilik kos (satu halaman, siap cetak atau kirim WA): [`docs/panduan/panduan-orang-tua.pdf`](docs/panduan/panduan-orang-tua.pdf)
- Operasional server: [`docs/RUNBOOK.md`](docs/RUNBOOK.md)
- Keputusan desain dan aturan bisnis: [`docs/RENCANA.md`](docs/RENCANA.md), [`CLAUDE.md`](CLAUDE.md)

## Fitur

- Papan status per bulan: kamar Lunas, Belum, Cek bukti, atau Kosong, beserta uang masuk dari total.
- Tandai lunas dalam 2 ketukan. Setiap tindakan bisa dibatalkan 8 detik lewat tombol "Batal".
- Tagih lewat WhatsApp dengan pesan yang sudah berisi bulan tertunggak, total, dan link form.
- Form `/bayar` untuk penghuni: foto diperkecil di HP, dan kiriman ulang tidak membuat data dobel.
- Cek bukti dengan peringatan (jumlah beda, nama beda, sudah lunas, kamar kosong).
- Riwayat penghuni per kamar, rekap bulanan (teks untuk WA dan CSV), serta halaman admin untuk kamar/harga,
  akun, dan sesi.
- PWA: bisa dipasang di layar utama HP. Saat offline tampil pesan jelas dan tidak ada yang pura-pura tersimpan.

## Stack

Node 26 (TypeScript dijalankan langsung dengan type stripping), Fastify 5 + TypeBox (validasi dan
OpenAPI), PostgreSQL 18 dengan SQL mentah dan migrasi SQL berversi, Vite + Preact, sharp untuk foto,
Vitest + Playwright, Biome, Docker Compose, GitHub Actions ke GHCR lalu deploy lewat SSH.

```
src/server/   API (routes/, domain/billing.ts, services/, auth/, db/)
src/web/      tampilan (pages/, components/, public/ untuk PWA)
migrations/   SQL berversi (jangan ubah file yang sudah di-merge)
tests/        unit/, integration/ (Postgres asli), e2e/ (Playwright 360px)
deploy/       compose produksi, vhost nginx, script kos-deploy
docs/         rencana, runbook, panduan pemilik
```

## Menjalankan di lokal

Butuh Node 26 dan Docker.

```bash
npm ci
npm run db:up                       # Postgres di 127.0.0.1:55432
cp .env.example .env
npm run migrate                     # skema + data kamar
printf 'password-lokal-panjang\n' | npm run cli -- create-user admin "Admin" admin
npm run build && npm run dev        # http://localhost:3000
```

Untuk frontend dengan hot reload: jalankan `npm run dev` dan `npm run dev:web` bersamaan (Vite di port
5173 dengan proxy ke `/api`). Perlu `PUBLIC_ORIGIN=http://localhost:5173` di `.env` supaya cek Origin lolos.

## Tes

```bash
npm test            # unit + integrasi (butuh npm run db:up)
npm run test:e2e    # build + Playwright di viewport HP 360x740
npm run lint
npm run typecheck
```

Gambar layar untuk panduan dibuat ulang dengan `PANDUAN=1 npm run test:e2e -- tests/e2e/panduan.spec.ts`,
lalu `node scripts/make-panduan-pdf.ts` untuk PDF-nya.

## Konfigurasi

| Variabel | Keterangan |
|---|---|
| `DATABASE_URL` | Koneksi Postgres |
| `APP_SECRET` | Rahasia acak ≥ 32 karakter (HMAC IP untuk rate limit) |
| `PUBLIC_ORIGIN` | URL publik persis; dipakai untuk cek Origin (CSRF) |
| `UPLOAD_DIR` | Folder foto bukti (di luar folder publik) |
| `TRUSTED_PROXIES` | IP/CIDR proxy yang dipercaya untuk `X-Forwarded-For` |
| `NODE_ENV` | `production` mengaktifkan cookie Secure `__Host-` dan HSTS |

Secret hanya ada di `/var/www/kos/.env` di server (mode 600) dan di GitHub Secrets (`DEPLOY_SSH_KEY`).

## Deploy

Push ke `main` → CI (lint, typecheck, tes, E2E, audit, gitleaks, build image) → job deploy push
`ghcr.io/prakosoharis/kos:<sha>` → SSH ke server sebagai `kos-deploy` → backup DB, migrasi, ganti
container, cek `/readyz`, dan rollback otomatis kalau gagal. Detail dan prosedur darurat ada di
[`docs/RUNBOOK.md`](docs/RUNBOOK.md).
