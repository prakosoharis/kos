import { expect, type Page, test } from '@playwright/test'
import { loginAs } from './fixtures.ts'

const shots = process.env.E2E_SCREENSHOTS

const MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
]
/** Nama bulan ini di Jakarta, misalnya "Januari 2027". */
function thisMonthName(): string {
  const [y, m] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .split('-')
    .map(Number) as [number, number]
  return `${MONTHS[m - 1]} ${y}`
}
const monthRow = (page: Page) =>
  page.getByRole('list', { name: 'Daftar bulan' }).getByRole('listitem').filter({ hasText: thisMonthName() })

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true })
}

test.describe.configure({ mode: 'serial' })

test('pemilik: isi penghuni, tandai lunas, batal, keluar, penghuni baru masuk', async ({ page }) => {
  await loginAs(page)
  await expect(page.getByText('Belum ada kamar terisi.')).toBeVisible()
  await expect(page.getByText('0 kamar terisi')).toBeVisible()
  await expect(page.getByText('27 kosong')).toBeVisible()
  // Kamar penjaga dan musala tampil tetapi bukan tombol.
  await expect(page.getByText('Penjaga')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Kamar 2,/ })).toHaveCount(0)
  await shot(page, '01-beranda-kosong')

  // Kamar kosong -> form penghuni baru dengan harga dari kamar.
  await page.getByRole('button', { name: 'Kamar 27, Kosong' }).click()
  await expect(page.getByRole('heading', { name: 'Kamar 27' })).toBeVisible()
  await expect(page.getByLabel('Harga per bulan')).toHaveValue('750000')
  await page.getByLabel('Nama penghuni').fill('Budi Santoso')
  await page.getByLabel('Nomor WhatsApp').fill('0812 3456 7890')
  await shot(page, '02-form-penghuni')
  await page.getByRole('button', { name: 'Simpan penghuni' }).click()
  await expect(page.getByText('Budi Santoso sudah dicatat sebagai penghuni kamar 27.')).toBeVisible()
  await expect(page.getByText('WhatsApp: 0812-3456-7890')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Tagih lewat WhatsApp' })).toHaveAttribute(
    'href',
    /^https:\/\/wa\.me\/6281234567890\?text=.*bayar%3Fk%3Dgending-27/,
  )
  await shot(page, '03-kamar-terisi')

  // Tandai lunas bulan ini (ketukan ke-2 dari beranda), lalu batalkan lewat tombol Batal.
  const thisMonth = monthRow(page)
  // Bulan ini ada di urutan paling atas.
  await expect(page.getByRole('list', { name: 'Daftar bulan' }).getByRole('listitem').first()).toContainText(
    thisMonthName(),
  )
  await thisMonth.getByRole('button', { name: 'Sudah bayar' }).click()
  await expect(thisMonth.getByText('Lunas', { exact: true })).toBeVisible()
  await expect(page.getByText(/sudah ditandai lunas/)).toBeVisible()
  await shot(page, '04-sudah-lunas')
  await page.getByRole('status').getByRole('button', { name: 'Batal' }).click()
  await expect(thisMonth.getByText('Belum bayar')).toBeVisible()

  // Tandai lunas lagi, kembali ke beranda: kamar 27 hijau "Lunas".
  await thisMonth.getByRole('button', { name: 'Sudah bayar' }).click()
  await expect(thisMonth.getByText('Lunas', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Kembali', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Kamar 27, Lunas, Budi Santoso' })).toBeVisible()
  await expect(page.getByText('Semua kamar terisi sudah lunas.')).toBeVisible()
  await shot(page, '05-beranda-lunas')

  // Penghuni keluar (dengan konfirmasi), lalu batal keluar lewat tombol Batal.
  await page.getByRole('button', { name: 'Kamar 27, Lunas, Budi Santoso' }).click()
  await page.getByRole('button', { name: 'Sudah keluar, kosongkan kamar' }).click()
  await expect(page.getByRole('dialog', { name: 'Penghuni sudah keluar?' })).toBeVisible()
  await page.getByRole('button', { name: 'Ya, kosongkan kamar' }).click()
  await expect(page.getByText('Kamar ini kosong.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Penghuni sebelumnya' })).toBeVisible()
  await page.getByRole('status').getByRole('button', { name: 'Batal' }).click()
  await expect(page.getByText('WhatsApp: 0812-3456-7890')).toBeVisible()

  // Keluar sungguhan, lalu penghuni baru masuk dan tidak mewarisi status lunas.
  await page.getByRole('button', { name: 'Sudah keluar, kosongkan kamar' }).click()
  await page.getByRole('button', { name: 'Ya, kosongkan kamar' }).click()
  await expect(page.getByText('Kamar ini kosong.')).toBeVisible()
  await page.getByLabel('Nama penghuni').fill('Citra Lestari')
  await page.getByLabel('Nomor WhatsApp').fill('081298765432')
  await page.getByRole('button', { name: 'Simpan penghuni' }).click()
  await expect(page.getByText('WhatsApp: 0812-9876-5432')).toBeVisible()
  const citraMonth = monthRow(page)
  await expect(citraMonth.getByText('Belum bayar')).toBeVisible()
  await expect(page.getByText('Budi Santoso')).toBeVisible()
  await shot(page, '06-penghuni-baru')
  await page.getByRole('button', { name: 'Kembali', exact: true }).click()
  await expect(page.getByText('1 kamar belum bayar')).toBeVisible()
  // Nomor kamar di ringkasan bisa langsung diketuk.
  await expect(page.getByRole('button', { name: 'Kamar 27 belum bayar' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Kamar 27, Belum, Citra Lestari' })).toBeVisible()
})

test('tombol besar dan huruf cukup besar di HP 360px', async ({ page }) => {
  await loginAs(page)
  const sizes = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button.btn, a.btn')].map(
      (b) => b.getBoundingClientRect().height,
    )
    return {
      minButton: Math.min(...buttons),
      body: Number.parseFloat(getComputedStyle(document.body).fontSize),
      scrollX: document.documentElement.scrollWidth - window.innerWidth,
    }
  })
  expect(sizes.minButton).toBeGreaterThanOrEqual(52)
  expect(sizes.body).toBeGreaterThanOrEqual(18)
  expect(sizes.scrollX).toBeLessThanOrEqual(0)
})

test('offline: tampil pesan jelas dan tombol simpan tidak bisa ditekan', async ({ page, context }) => {
  await loginAs(page)
  await page.getByRole('button', { name: /^Kamar 1,/ }).click()
  await expect(page.getByRole('button', { name: 'Simpan penghuni' })).toBeEnabled()
  await context.setOffline(true)
  await expect(page.getByText('Tidak ada internet. Perubahan tidak bisa disimpan')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Simpan penghuni' })).toBeDisabled()
  await shot(page, '07-offline')
  await context.setOffline(false)
  await expect(page.getByRole('button', { name: 'Simpan penghuni' })).toBeEnabled()
})
