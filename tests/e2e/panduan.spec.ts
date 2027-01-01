/**
 * Bukan tes: membuat gambar layar untuk docs/panduan dengan data contoh (nama fiktif).
 * Jalankan: PANDUAN=1 npm run test:e2e -- tests/e2e/panduan.spec.ts
 */
import { type APIRequestContext, expect, type Page, test } from '@playwright/test'
import sharp from 'sharp'
import { loginAs } from './fixtures.ts'

const OUT = 'docs/panduan/img'
const ORIGIN = 'http://127.0.0.1:3311'

const TENANTS: [number, string, boolean][] = [
  [1, 'Agus Setiawan', true],
  [3, 'Rina Marlina', true],
  [4, 'Dedi Kurniawan', false],
  [5, 'Sri Wahyuni', true],
  [6, 'Joko Prasetyo', true],
  [7, 'Fitri Handayani', false],
  [8, 'Bambang Sutrisno', true],
  [9, 'Wulan Sari', true],
  [10, 'Eko Saputra', true],
  [11, 'Dian Permata', true],
  [12, 'Hendra Gunawan', false],
  [14, 'Yuni Astuti', true],
  [15, 'Rizky Ramadhan', true],
  [16, 'Nurul Hidayah', true],
  [17, 'Slamet Riyadi', true],
  [19, 'Ayu Lestari', true],
  [20, 'Taufik Hidayat', true],
  [21, 'Maya Anggraini', true],
  [27, 'Budi Santoso', false],
  [28, 'Lina Kartika', true],
]

async function receipt(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1000">
    <rect width="720" height="1000" fill="#ffffff"/>
    <rect width="720" height="160" fill="#0a3d8f"/>
    <text x="360" y="100" font-family="Arial, Helvetica, sans-serif" font-size="48" fill="#fff" text-anchor="middle">Transfer Berhasil</text>
    <circle cx="360" cy="290" r="70" fill="#1e7b3a"/>
    <path d="M325 292 l25 25 l48 -55" stroke="#fff" stroke-width="14" fill="none"/>
    <text x="360" y="450" font-family="Arial, Helvetica, sans-serif" font-size="64" font-weight="bold" fill="#111" text-anchor="middle">Rp 550.000</text>
    <text x="60" y="570" font-family="Arial, Helvetica, sans-serif" font-size="32" fill="#555">Penerima</text>
    <text x="60" y="615" font-family="Arial, Helvetica, sans-serif" font-size="36" fill="#111">PEMILIK KOS GENDING</text>
    <text x="60" y="700" font-family="Arial, Helvetica, sans-serif" font-size="32" fill="#555">Berita</text>
    <text x="60" y="745" font-family="Arial, Helvetica, sans-serif" font-size="36" fill="#111">Kos kamar 7</text>
    <text x="60" y="830" font-family="Arial, Helvetica, sans-serif" font-size="32" fill="#555">Contoh bukti transfer</text>
  </svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer()
}

async function seedDemo(request: APIRequestContext) {
  const me = await (await request.get('/api/v1/auth/me')).json()
  const h = { 'x-csrf-token': me.csrfToken, origin: ORIGIN }
  const board = await (await request.get('/api/v1/properties/gending/board')).json()
  const period = board.period as string
  const roomId = (n: number) => board.rooms.find((r: { number: number }) => r.number === n).id
  for (const [n, name, paid] of TENANTS) {
    const res = await request.post(`/api/v1/rooms/${roomId(n)}/tenancies`, {
      headers: h,
      data: {
        name,
        phone: `0812${String(10000000 + n * 7919).slice(0, 8)}`,
        moveIn: `${period.slice(0, 4)}-01-01`,
      },
    })
    expect(res.status()).toBe(201)
    if (paid) {
      const t = (await res.json()).tenancy
      await request.post(`/api/v1/tenancies/${t.id}/payments`, { headers: h, data: { period } })
    }
  }
  const proof = await request.post('/api/v1/public/proofs', {
    headers: { origin: ORIGIN },
    multipart: {
      property: 'gending',
      room: '7',
      name: 'Fitri Handayani',
      period,
      amount: '550000',
      paidOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()),
      photo: { name: 'bukti.jpg', mimeType: 'image/jpeg', buffer: await receipt() },
    },
  })
  expect(proof.status()).toBe(201)
}

const snap = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png` })

test('gambar layar untuk panduan orang tua', async ({ page }) => {
  await loginAs(page)
  await seedDemo(page.request)
  await page.goto('/?lokasi=gending')
  await expect(page.getByText('1 bukti bayar baru, ketuk untuk cek')).toBeVisible()
  await snap(page, '1-beranda')

  await page.getByRole('button', { name: /^Kamar 4,/ }).click()
  await page.getByRole('heading', { name: 'Pembayaran' }).scrollIntoViewIfNeeded()
  await snap(page, '2-kamar')

  await page.getByRole('button', { name: 'Sudah bayar' }).first().click()
  await expect(page.getByRole('status').getByRole('button', { name: 'Batal' })).toBeVisible()
  await snap(page, '3-sudah-bayar')
  await page.getByRole('status').getByRole('button', { name: 'Batal' }).click()
  await expect(page.getByText('Sudah dibatalkan.')).toBeVisible()

  await page.goto('/bukti')
  const card = page.getByRole('article').first()
  await card.getByRole('img').waitFor()
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))
  await card.getByText('Penghuni kamar').scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollBy(0, 120))
  await snap(page, '4-cek-bukti')
})
