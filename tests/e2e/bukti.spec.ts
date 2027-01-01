import { expect, type Page, test } from '@playwright/test'
import sharp from 'sharp'
import { loginAs } from './fixtures.ts'

const shots = process.env.E2E_SCREENSHOTS
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true })
}

test.describe.configure({ mode: 'serial' })

async function photo(): Promise<Buffer> {
  return sharp({ create: { width: 1200, height: 1800, channels: 3, background: '#4a90d9' } })
    .jpeg()
    .toBuffer()
}

test('penghuni kirim bukti tanpa akun; sinyal putus setelah server menyimpan tidak membuat dobel', async ({
  browser,
}) => {
  const tenant = await browser.newPage()
  const started = Date.now()
  await tenant.goto('/bayar?k=kalisari-5')
  await expect(tenant.getByRole('heading', { name: 'Kirim bukti bayar kos' })).toBeVisible()
  // Link sudah mengisi lokasi, kamar, dan jumlah sesuai harga kamar.
  await expect(tenant.getByLabel('Kos')).toHaveValue('kalisari')
  await expect(tenant.getByLabel('Nomor kamar')).toHaveValue('5')
  await expect(tenant.getByLabel('Jumlah yang ditransfer')).toHaveValue('550000')
  await tenant.getByLabel('Nama Anda').fill('Dewi Anggraini')
  await tenant.getByLabel('Pilih foto bukti').setInputFiles({
    name: 'bukti.jpg',
    mimeType: 'image/jpeg',
    buffer: await photo(),
  })
  await expect(tenant.getByAltText('Foto yang akan dikirim')).toBeVisible()
  await shot(tenant, '10-form-bayar')

  // Kiriman pertama sampai di server, tetapi jawabannya hilang di jalan.
  let sent = 0
  await tenant.route('**/api/v1/public/proofs', async (route) => {
    sent++
    if (sent === 1) {
      await route.fetch()
      await route.abort('connectionreset')
    } else {
      await route.continue()
    }
  })
  await tenant.getByRole('button', { name: 'Kirim bukti' }).click()
  await expect(tenant.getByText(/Isian Anda tidak hilang/)).toBeVisible()
  await expect(tenant.getByLabel('Nama Anda')).toHaveValue('Dewi Anggraini')
  await shot(tenant, '11-form-bayar-gagal')

  // Kirim ulang: memakai kunci yang sama sehingga server tidak menyimpan dua kali.
  await tenant.getByRole('button', { name: 'Kirim bukti' }).click()
  await expect(tenant.getByRole('heading', { name: 'Bukti sudah terkirim' })).toBeVisible()
  await expect(tenant.getByText('Kalisari, kamar 5')).toBeVisible()
  expect(sent).toBe(2)
  expect(Date.now() - started).toBeLessThan(60_000)
  await shot(tenant, '12-bukti-terkirim')

  // Membuka form lagi: nama dan kamar sudah diingat.
  await tenant.goto('/bayar')
  await expect(tenant.getByLabel('Nama Anda')).toHaveValue('Dewi Anggraini')
  await expect(tenant.getByLabel('Nomor kamar')).toHaveValue('5')
  await tenant.close()
})

test('pemilik: cek bukti di kamar kosong, isi penghuni, setujui, batal, setujui lagi, batalkan pembayaran', async ({
  page,
}) => {
  await loginAs(page)
  await page.getByRole('button', { name: 'Kalisari' }).click()
  // Hanya satu bukti walaupun penghuni menekan Kirim dua kali.
  await page.getByRole('button', { name: '1 bukti bayar baru, ketuk untuk cek' }).click()
  const card = page.getByRole('article', { name: 'Bukti Kalisari kamar 5' })
  await expect(card.getByText('Dewi Anggraini')).toBeVisible()
  await expect(card.getByText(/Kamar ini sedang kosong/)).toBeVisible()
  await expect(card.getByRole('button', { name: 'Benar, tandai lunas' })).toHaveCount(0)
  await shot(page, '13-cek-bukti-kamar-kosong')

  await card.getByRole('button', { name: 'Isi data penghuni dulu' }).click()
  await expect(page.getByText(/Ada 1 bukti bayar untuk kamar ini/)).toBeVisible()
  await page.getByLabel('Nama penghuni').fill('Dewi Anggraini')
  await page.getByLabel('Nomor WhatsApp').fill('085712345678')
  await page.getByRole('button', { name: 'Simpan penghuni' }).click()
  await page.getByRole('button', { name: 'Cek bukti' }).click()

  await expect(card.getByText('Dewi Anggraini (Rp 550.000 per bulan)')).toBeVisible()
  await expect(card.getByText(/Perhatian/)).toHaveCount(0)
  await shot(page, '14-cek-bukti')
  await card.getByRole('button', { name: 'Benar, tandai lunas' }).click()
  await expect(page.getByText(/Kalisari kamar 5, .* sudah ditandai lunas/)).toBeVisible()
  await expect(page.getByText('Tidak ada bukti baru. Semua sudah dicek.')).toBeVisible()

  // Batal lewat tombol Batal: bukti kembali ke daftar.
  await page.getByRole('status').getByRole('button', { name: 'Batal' }).click()
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Benar, tandai lunas' }).click()
  await expect(page.getByText('Tidak ada bukti baru. Semua sudah dicek.')).toBeVisible()

  // Di beranda kamar 5 Kalisari sudah lunas.
  await page.goto('/?lokasi=kalisari')
  await expect(page.getByRole('button', { name: 'Kamar 5, Lunas, Dewi Anggraini' })).toBeVisible()

  // Batalkan pembayaran dari halaman kamar: bukti kembali perlu dicek, foto bukti masih bisa dibuka sebelumnya.
  await page.getByRole('button', { name: 'Kamar 5, Lunas, Dewi Anggraini' }).click()
  await page.getByRole('button', { name: 'Bukti', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Foto bukti bayar' }).getByRole('img')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Tutup', exact: true }).click()
  await page.getByRole('button', { name: 'Batalkan' }).click()
  await expect(page.getByText('Ada bukti, perlu dicek')).toBeVisible()
})

test('admin: ubah harga kamar dipakai untuk penghuni baru', async ({ page }) => {
  await loginAs(page)
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible()
  await page.getByLabel('Pilih kos').selectOption('kalisari')
  await expect(page.getByText('26 kamar disewakan, potensi Rp 14.050.000 per bulan')).toBeVisible()
  const row = page.getByRole('listitem').filter({ hasText: 'Kamar 28' })
  await row.getByRole('button', { name: 'Ubah' }).click()
  await page.getByLabel('Harga dasar per bulan').fill('600000')
  await page.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(page.getByText('26 kamar disewakan, potensi Rp 14.100.000 per bulan')).toBeVisible()
  await expect(page.getByText('HP yang sedang masuk')).toBeVisible()
  await expect(page.getByText('(HP ini)')).toBeVisible()
  await shot(page, '15-admin')

  await page.goto('/?lokasi=kalisari')
  await page.getByRole('button', { name: 'Kamar 28, Kosong' }).click()
  await expect(page.getByLabel('Harga per bulan')).toHaveValue('600000')
})

test('PWA: manifest, service worker, dan aplikasi tetap terbuka saat offline tanpa pura-pura menyimpan', async ({
  page,
  context,
}) => {
  const manifest = await page.request.get('/manifest.webmanifest')
  expect(manifest.ok()).toBe(true)
  expect((await manifest.json()).display).toBe('standalone')
  await loginAs(page)
  const active = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    return !!reg.active
  })
  expect(active).toBe(true)
  await page.reload()
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText(/Tidak ada internet|Tidak bisa terhubung/).first()).toBeVisible()
  await shot(page, '16-offline-pwa')
  await context.setOffline(false)
})
