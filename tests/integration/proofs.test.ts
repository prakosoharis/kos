import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SlidingWindow } from '../../src/server/auth/ratelimit.ts'
import { defaultProofLimits } from '../../src/server/routes/public.ts'
import {
  createUser,
  type Login,
  login,
  multipart,
  ORIGIN,
  resetDb,
  roomId,
  setupApp,
  type TestContext,
} from './helpers.ts'

let ctx: TestContext
let s: Login
let photo: Buffer
const limits = defaultProofLimits()

beforeAll(async () => {
  ctx = await setupApp({ proofLimits: limits })
  // Foto 2400x1800 dengan EXIF berisi lokasi GPS dan merek HP.
  photo = await sharp({ create: { width: 2400, height: 1800, channels: 3, background: '#3a7' } })
    .jpeg()
    .withExif({
      IFD0: { Make: 'HPPenghuni', Model: 'X1' },
      IFD3: {
        GPSLatitudeRef: 'S',
        GPSLatitude: '7/1 15/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '112/1 45/1 0/1',
      },
    })
    .toBuffer()
})
afterAll(() => ctx.close())
beforeEach(async () => {
  await resetDb(ctx.pool)
  limits.perIp = new SlidingWindow(20, 60 * 60_000)
  limits.perRoomPerDay = 6
  limits.globalPerDay = 200
  await createUser(ctx.pool, { username: 'ibu', password: 'kopi-susu-panas' })
  s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
})

const api = (method: 'GET' | 'POST', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: s.headers, ...(payload ? { payload } : {}) })

const FIELDS = {
  property: 'gending',
  room: '5',
  name: 'Budi',
  period: '2027-03',
  amount: '550000',
  paidOn: '2027-03-05',
}

async function submit(
  fields: Partial<typeof FIELDS> = {},
  opts: { key?: string; file?: Buffer | null; ip?: string } = {},
) {
  const body = await multipart(
    { ...FIELDS, ...fields },
    opts.file === null ? undefined : { data: opts.file ?? photo },
  )
  return ctx.app.inject({
    method: 'POST',
    url: '/api/v1/public/proofs',
    payload: body.payload,
    headers: {
      ...body.headers,
      origin: ORIGIN,
      'x-forwarded-for': opts.ip ?? '10.0.0.9',
      ...(opts.key ? { 'idempotency-key': opts.key } : {}),
    },
  })
}

async function newTenant(n: number, body: object = {}) {
  const res = await api('POST', `/rooms/${await roomId(ctx.pool, 'gending', n)}/tenancies`, {
    name: 'Budi Santoso',
    phone: '081234567890',
    moveIn: '2027-03-05',
    ...body,
  })
  expect(res.statusCode, res.body).toBe(201)
  return res.json().tenancy
}

const listProofs = async (status = 'baru') => (await api('GET', `/proofs?status=${status}`)).json().proofs

describe('endpoint publik', () => {
  it('daftar kamar hanya berisi nomor dan harga dasar kamar sewa, tanpa status atau nama', async () => {
    await newTenant(5)
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/public/rooms' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.properties.map((p: { slug: string }) => p.slug)).toEqual(['gending', 'kalisari'])
    expect(body.properties[0].rooms).toHaveLength(27)
    expect(body.properties[0].rooms[0]).toEqual({ number: 1, basePrice: 550_000 })
    expect(res.body).not.toMatch(/Budi|6281|kosong|lunas|tenan/i)
  })

  it('kirim bukti: tersimpan sebagai "baru", foto diperkecil, di-encode ulang, EXIF dan GPS dibuang', async () => {
    const res = await submit()
    expect(res.statusCode, res.body).toBe(201)
    expect(res.json().message).toMatch(/terkirim/)
    const { rows } = await ctx.pool.query('select status, file_key, file_bytes from proofs')
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe('baru')
    const stored = await readFile(join(ctx.app.config.uploadDir, rows[0].file_key))
    const meta = await sharp(stored).metadata()
    expect(meta.format).toBe('jpeg')
    expect(Math.max(meta.width!, meta.height!)).toBe(1600)
    expect(meta.exif).toBeUndefined()
    expect(stored.includes(Buffer.from('HPPenghuni'))).toBe(false)
    expect(rows[0].file_bytes).toBe(stored.length)
  })

  it('respons sama untuk kamar kosong dan kamar terisi (tidak membocorkan kamar kosong)', async () => {
    await newTenant(5)
    const occupied = await submit({ room: '5' })
    const vacant = await submit({ room: '6' })
    expect(occupied.statusCode).toBe(vacant.statusCode)
    expect(occupied.body).toBe(vacant.body)
  })

  it('kirim ulang dengan Idempotency-Key yang sama tidak menjadi dobel', async () => {
    const key = crypto.randomUUID()
    const filesBefore = (await readdir(ctx.app.config.uploadDir)).length
    expect((await submit({}, { key })).statusCode).toBe(201)
    expect((await submit({}, { key })).statusCode).toBe(200)
    const { rows } = await ctx.pool.query<{ n: number }>('select count(*)::int as n from proofs')
    expect(rows[0]!.n).toBe(1)
    expect(await readdir(ctx.app.config.uploadDir)).toHaveLength(filesBefore + 1)
  })

  it('file yang bukan gambar ditolak walaupun namanya .jpg', async () => {
    const res = await submit({}, { file: Buffer.from('<?php echo 1; ?>') })
    expect(res.statusCode).toBe(422)
    expect(res.json().error.message).toMatch(/foto/i)
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>')
    expect((await submit({}, { file: svg })).statusCode).toBe(422)
  })

  it('foto wajib; kamar penjaga/fasilitas/tidak ada ditolak; bulan dan tanggal divalidasi', async () => {
    expect((await submit({}, { file: null })).json().error.message).toMatch(/Foto/)
    expect((await submit({ room: '13' })).json().error.message).toMatch(/tidak ditemukan/)
    expect((await submit({ room: '99' })).statusCode).toBe(422)
    expect((await submit({ period: '2027-13' })).statusCode).toBe(422)
    expect((await submit({ paidOn: '2027-03-16' })).statusCode).toBe(422)
  })

  it('file terlalu besar ditolak dengan 413', async () => {
    const res = await submit({}, { file: Buffer.alloc(11 * 1024 * 1024, 1) })
    expect(res.statusCode).toBe(413)
    expect(res.json().error.code).toBe('TERLALU_BESAR')
  })

  it('tanpa Origin yang benar ditolak', async () => {
    const body = await multipart(FIELDS, { data: photo })
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/public/proofs',
      payload: body.payload,
      headers: { ...body.headers, origin: 'https://jahat.example' },
    })
    expect(res.statusCode).toBe(403)
  })

  it('batas per kamar, per IP, dan total', async () => {
    limits.perRoomPerDay = 2
    expect((await submit({}, { ip: '10.0.0.1' })).statusCode).toBe(201)
    expect((await submit({}, { ip: '10.0.0.2' })).statusCode).toBe(201)
    expect((await submit({}, { ip: '10.0.0.3' })).statusCode).toBe(429)
    expect((await submit({ room: '6' }, { ip: '10.0.0.3' })).statusCode).toBe(201)

    limits.perIp = new SlidingWindow(2, 60 * 60_000)
    expect((await submit({ room: '7' }, { ip: '10.0.0.4' })).statusCode).toBe(201)
    expect((await submit({ room: '8' }, { ip: '10.0.0.4' })).statusCode).toBe(201)
    expect((await submit({ room: '9' }, { ip: '10.0.0.4' })).statusCode).toBe(429)

    limits.globalPerDay = 6
    expect((await submit({ room: '10' }, { ip: '10.0.0.5' })).statusCode).toBe(201)
    expect((await submit({ room: '11' }, { ip: '10.0.0.6' })).statusCode).toBe(429)
  })
})

describe('cek bukti', () => {
  it('peringatan: jumlah beda, nama beda, sudah lunas', async () => {
    const t = await newTenant(5, { name: 'Citra Lestari' })
    await api('POST', `/tenancies/${t.id}/payments`, { period: '2027-03' })
    await submit({ amount: '500000', name: 'Dewi' })
    const [p] = await listProofs()
    expect(p.tenant).toMatchObject({ name: 'Citra Lestari', monthlyPrice: 550_000 })
    expect(p.warnings.map((w: { code: string }) => w.code).sort()).toEqual([
      'JUMLAH_BEDA',
      'NAMA_BEDA',
      'SUDAH_LUNAS',
    ])
    expect(p.warnings.find((w: { code: string }) => w.code === 'JUMLAH_BEDA').message).toMatch(/Rp 500\.000/)
  })

  it('setujui: pembayaran tercatat dengan jumlah dan tanggal dari bukti; papan jadi lunas', async () => {
    const t = await newTenant(5)
    await submit()
    let board = (await api('GET', '/properties/gending/board')).json()
    expect(board.rooms.find((r: { number: number }) => r.number === 5).status).toBe('cek_bukti')
    expect(board.summary.newProofs).toBe(1)
    const [p] = await listProofs()
    expect(p.warnings).toEqual([])
    const res = await api('POST', `/proofs/${p.id}/accept`)
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().payment).toMatchObject({
      tenancyId: t.id,
      period: '2027-03',
      amount: 550_000,
      paidOn: '2027-03-05',
    })
    board = (await api('GET', '/properties/gending/board')).json()
    expect(board.rooms.find((r: { number: number }) => r.number === 5).status).toBe('lunas')
    expect((await api('POST', `/proofs/${p.id}/accept`)).statusCode).toBe(409)
  })

  it('kamar kosong: bukti tidak bisa disetujui sampai penghuni diisi', async () => {
    await submit({ room: '6' })
    const [p] = await listProofs()
    expect(p.tenant).toBeNull()
    expect(p.warnings[0].code).toBe('KAMAR_KOSONG')
    const res = await api('POST', `/proofs/${p.id}/accept`)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('KAMAR_KOSONG')
    await newTenant(6)
    expect((await api('POST', `/proofs/${p.id}/accept`)).statusCode).toBe(200)
  })

  it('tolak lalu reset: tidak dihapus, siapa yang meninjau tercatat', async () => {
    await newTenant(5)
    await submit()
    const [p] = await listProofs()
    expect((await api('POST', `/proofs/${p.id}/reject`)).json().proof.status).toBe('ditolak')
    const row = await ctx.pool.query('select reviewed_by, reviewed_at from proofs where id = $1', [p.id])
    expect(row.rows[0].reviewed_by).toBeTypeOf('number')
    expect(await listProofs('ditolak')).toHaveLength(1)
    expect((await api('POST', `/proofs/${p.id}/reset`)).json().proof.status).toBe('baru')
  })

  it('reset bukti yang sudah disetujui membatalkan pembayarannya dalam transaksi yang sama', async () => {
    await newTenant(5)
    await submit()
    const [p] = await listProofs()
    const paymentId = (await api('POST', `/proofs/${p.id}/accept`)).json().payment.id
    const res = await api('POST', `/proofs/${p.id}/reset`)
    expect(res.json().payment).toMatchObject({ id: paymentId, voidedAt: expect.any(String) })
    expect(res.json().proof.status).toBe('baru')
    // Setujui lagi berhasil karena pembayaran lama sudah batal.
    expect((await api('POST', `/proofs/${p.id}/accept`)).statusCode).toBe(200)
  })

  it('batalkan pembayaran dari bukti mengembalikan bukti ke "baru"; restore menyetujuinya lagi', async () => {
    await newTenant(5)
    await submit()
    const [p] = await listProofs()
    const paymentId = (await api('POST', `/proofs/${p.id}/accept`)).json().payment.id
    await api('POST', `/payments/${paymentId}/void`)
    expect((await listProofs()).map((x: { id: number }) => x.id)).toEqual([p.id])
    await api('POST', `/payments/${paymentId}/restore`)
    expect(await listProofs()).toEqual([])
    expect((await listProofs('diterima'))[0].paymentId).toBe(paymentId)
  })

  it('foto hanya bisa dibuka setelah login', async () => {
    await submit()
    const [p] = await listProofs()
    const anon = await ctx.app.inject({ method: 'GET', url: `/api/v1/proofs/${p.id}/image` })
    expect(anon.statusCode).toBe(401)
    const img = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/proofs/${p.id}/image`,
      headers: { cookie: s.cookie },
    })
    expect(img.statusCode).toBe(200)
    expect(img.headers['content-type']).toBe('image/jpeg')
    expect(img.headers['cache-control']).toBe('private, no-store')
    expect(img.rawPayload.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
  })
})
