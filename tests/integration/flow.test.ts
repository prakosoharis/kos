import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createUser, type Login, login, resetDb, roomId, setupApp, type TestContext } from './helpers.ts'

let ctx: TestContext
let s: Login

beforeAll(async () => {
  ctx = await setupApp()
})
afterAll(() => ctx.close())
beforeEach(async () => {
  await resetDb(ctx.pool)
  await createUser(ctx.pool, { username: 'ibu', password: 'kopi-susu-panas' })
  s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
})

const api = (
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: object,
  headers: Record<string, string> = {},
) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...s.headers, ...headers },
    ...(payload ? { payload } : {}),
  })

async function newTenant(room: number, body: Record<string, unknown> = {}) {
  const res = await api('POST', `/rooms/${room}/tenancies`, {
    name: 'Budi Santoso',
    phone: '0812-3456-7890',
    moveIn: '2027-03-05',
    ...body,
  })
  expect(res.statusCode, res.body).toBe(201)
  return res.json()
}

const board = async (period?: string) =>
  (await api('GET', `/properties/gending/board${period ? `?period=${period}` : ''}`)).json()

describe('penghuni baru', () => {
  it('harga diambil dari kamar, nomor HP dinormalisasi, tagihan mulai bulan masuk', async () => {
    const room = await roomId(ctx.pool, 'gending', 27)
    const { tenancy, months } = await newTenant(room)
    expect(tenancy).toMatchObject({ phone: '6281234567890', monthlyPrice: 750_000, billingStart: '2027-03' })
    // Bulan ini (Maret) belum bayar, bulan depan belum waktunya.
    expect(months.map((m: { period: string; status: string }) => [m.period, m.status])).toEqual([
      ['2027-03', 'belum_bayar'],
      ['2027-04', 'belum_waktunya'],
    ])
  })

  it('penghuni lama: tagihan mulai default bulan ini sehingga bulan lalu tidak jadi tunggakan', async () => {
    const { tenancy, months } = await newTenant(await roomId(ctx.pool, 'gending', 1), {
      moveIn: '2025-06-10',
    })
    expect(tenancy.billingStart).toBe('2027-03')
    expect(months[0].period).toBe('2027-03')
  })

  it('harga bisa diubah per penghuni; kamar terisi tidak bisa diisi lagi', async () => {
    const room = await roomId(ctx.pool, 'gending', 1)
    const { tenancy } = await newTenant(room, { monthlyPrice: 500_000 })
    expect(tenancy.monthlyPrice).toBe(500_000)
    const again = await api('POST', `/rooms/${room}/tenancies`, {
      name: 'Lain',
      phone: '081299999999',
      moveIn: '2027-03-01',
    })
    expect(again.statusCode).toBe(409)
    expect(again.json().error.code).toBe('KAMAR_TERISI')
  })

  it('kamar penjaga/fasilitas tidak bisa diisi; isian salah dijelaskan', async () => {
    const musala = await roomId(ctx.pool, 'gending', 13)
    const res = await api('POST', `/rooms/${musala}/tenancies`, {
      name: 'X',
      phone: '081234567890',
      moveIn: '2027-03-01',
    })
    expect(res.statusCode).toBe(422)
    const bad = await api('POST', `/rooms/${await roomId(ctx.pool, 'gending', 1)}/tenancies`, {
      name: 'X',
      phone: '12',
      moveIn: '2027-03-01',
    })
    expect(bad.json().error.message).toMatch(/WhatsApp/)
    const badDate = await api('POST', `/rooms/${await roomId(ctx.pool, 'gending', 1)}/tenancies`, {
      name: 'X',
      phone: '081234567890',
      moveIn: '2027-02-30',
    })
    expect(badDate.json().error.message).toMatch(/Tanggal masuk/)
  })
})

describe('papan status', () => {
  it('ringkasan awal: semua kosong, total kamar sesuai seed', async () => {
    const b = await board()
    expect(b.period).toBe('2027-03')
    expect(b.summary).toMatchObject({
      rented: 27,
      occupied: 0,
      vacant: 27,
      unpaid: 0,
      collected: 0,
      expected: 0,
    })
    expect(b.rooms).toHaveLength(30)
    expect(b.rooms.find((r: { number: number }) => r.number === 2).status).toBe('nonsewa')
  })

  it('lunas, belum, dan uang masuk dari total', async () => {
    const a = await newTenant(await roomId(ctx.pool, 'gending', 1))
    await newTenant(await roomId(ctx.pool, 'gending', 27))
    const pay = await api('POST', `/tenancies/${a.tenancy.id}/payments`, { period: '2027-03' })
    expect(pay.statusCode).toBe(201)
    const b = await board()
    expect(b.summary).toMatchObject({
      occupied: 2,
      vacant: 25,
      unpaid: 1,
      collected: 550_000,
      expected: 1_300_000,
    })
    const status = (n: number) => b.rooms.find((r: { number: number }) => r.number === n).status
    expect(status(1)).toBe('lunas')
    expect(status(27)).toBe('belum')
    expect(status(3)).toBe('kosong')
  })

  it('bulan sebelum masuk terlihat kosong; penghuni lama sebelum "tagihan mulai" terlihat tidak ditagih', async () => {
    await newTenant(await roomId(ctx.pool, 'gending', 1))
    await newTenant(await roomId(ctx.pool, 'gending', 3), { moveIn: '2026-10-01' })
    const feb = await board('2027-02')
    const st = (n: number) => feb.rooms.find((r: { number: number }) => r.number === n).status
    expect(st(1)).toBe('kosong')
    expect(st(3)).toBe('tidak_ditagih')
  })
})

describe('pembayaran', () => {
  it('tidak boleh dobel; Idempotency-Key mengembalikan hasil yang sama', async () => {
    const { tenancy } = await newTenant(await roomId(ctx.pool, 'gending', 1))
    const key = crypto.randomUUID()
    const first = await api(
      'POST',
      `/tenancies/${tenancy.id}/payments`,
      { period: '2027-03' },
      { 'idempotency-key': key },
    )
    const replay = await api(
      'POST',
      `/tenancies/${tenancy.id}/payments`,
      { period: '2027-03' },
      { 'idempotency-key': key },
    )
    expect(first.statusCode).toBe(201)
    expect(replay.statusCode).toBe(200)
    expect(replay.json().payment.id).toBe(first.json().payment.id)
    const dup = await api('POST', `/tenancies/${tenancy.id}/payments`, { period: '2027-03' })
    expect(dup.statusCode).toBe(409)
    expect(dup.json().error.code).toBe('SUDAH_LUNAS')
    const otherBody = await api(
      'POST',
      `/tenancies/${tenancy.id}/payments`,
      { period: '2027-04' },
      { 'idempotency-key': key },
    )
    expect(otherBody.statusCode).toBe(422)
  })

  it('bayar bulan depan lebih awal boleh; bulan sebelum masuk tidak', async () => {
    const { tenancy } = await newTenant(await roomId(ctx.pool, 'gending', 1))
    expect((await api('POST', `/tenancies/${tenancy.id}/payments`, { period: '2027-05' })).statusCode).toBe(
      201,
    )
    expect((await api('POST', `/tenancies/${tenancy.id}/payments`, { period: '2027-02' })).statusCode).toBe(
      422,
    )
    const room = (await api('GET', `/rooms/${tenancy.roomId}`)).json()
    // Daftar bulan memanjang sampai bulan yang sudah dibayar di muka.
    expect(room.current.months.map((m: { period: string }) => m.period)).toEqual([
      '2027-03',
      '2027-04',
      '2027-05',
    ])
  })

  it('jumlah disimpan saat dicatat: perubahan harga tidak mengubah pembayaran lama', async () => {
    const { tenancy } = await newTenant(await roomId(ctx.pool, 'gending', 1))
    await api('POST', `/tenancies/${tenancy.id}/payments`, { period: '2027-03' })
    await api('PATCH', `/tenancies/${tenancy.id}`, { monthlyPrice: 600_000 })
    const months = (await api('GET', `/rooms/${tenancy.roomId}`)).json().current.months
    expect(months[0]).toMatchObject({ period: '2027-03', status: 'lunas', amount: 550_000 })
    expect(months[1]).toMatchObject({ period: '2027-04', amount: 600_000 })
  })

  it('batalkan lalu kembalikan; tercatat siapa dan kapan; tidak dihapus', async () => {
    const { tenancy } = await newTenant(await roomId(ctx.pool, 'gending', 1))
    const p = (await api('POST', `/tenancies/${tenancy.id}/payments`, { period: '2027-03' })).json().payment
    const voided = await api('POST', `/payments/${p.id}/void`)
    expect(voided.json().payment.voidedAt).not.toBeNull()
    const row = await ctx.pool.query('select voided_by from payments where id = $1', [p.id])
    expect(row.rows[0].voided_by).toBeTypeOf('number')
    expect((await board()).rooms.find((r: { number: number }) => r.number === 1).status).toBe('belum')
    const restored = await api('POST', `/payments/${p.id}/restore`)
    expect(restored.json().payment.voidedAt).toBeNull()
    const audit = await ctx.pool.query(`select action from audit_log where entity = 'payment' order by id`)
    expect(audit.rows.map((r) => r.action)).toEqual(['payment.create', 'payment.void', 'payment.restore'])
  })

  it('restore ditolak kalau bulan itu sudah dibayar lagi', async () => {
    const { tenancy } = await newTenant(await roomId(ctx.pool, 'gending', 1))
    const p = (await api('POST', `/tenancies/${tenancy.id}/payments`, { period: '2027-03' })).json().payment
    await api('POST', `/payments/${p.id}/void`)
    await api('POST', `/tenancies/${tenancy.id}/payments`, { period: '2027-03' })
    const res = await api('POST', `/payments/${p.id}/restore`)
    expect(res.statusCode).toBe(409)
  })
})

describe('penghuni keluar dan masuk', () => {
  it('keluar: pindah ke riwayat, pembayaran lama tersimpan, penghuni baru tidak mewarisi lunas', async () => {
    const room = await roomId(ctx.pool, 'gending', 1)
    const a = await newTenant(room, { moveIn: '2027-03-05' })
    await api('POST', `/tenancies/${a.tenancy.id}/payments`, { period: '2027-03' })
    const out = await api('POST', `/tenancies/${a.tenancy.id}/checkout`, { movedOut: '2027-03-10' })
    expect(out.statusCode, out.body).toBe(200)
    expect((await board()).rooms.find((r: { number: number }) => r.number === 1).status).toBe('lunas')

    const b = await newTenant(room, { name: 'Citra', moveIn: '2027-03-12' })
    const detail = (await api('GET', `/rooms/${room}`)).json()
    expect(detail.current.tenancy.id).toBe(b.tenancy.id)
    expect(detail.current.months[0]).toMatchObject({ period: '2027-03', status: 'belum_bayar' })
    expect(detail.history).toHaveLength(1)
    expect(detail.history[0].months).toEqual([
      expect.objectContaining({ period: '2027-03', status: 'lunas', amount: 550_000 }),
    ])
    // Papan menampilkan penghuni terbaru untuk bulan yang sama.
    const r1 = (await board()).rooms.find((r: { number: number }) => r.number === 1)
    expect(r1).toMatchObject({ status: 'belum', tenantName: 'Citra' })
  })

  it('keluar dan masuk di hari yang sama: papan menampilkan penghuni baru', async () => {
    const room = await roomId(ctx.pool, 'gending', 1)
    const a = await newTenant(room, { moveIn: '2027-03-15' })
    await api('POST', `/tenancies/${a.tenancy.id}/payments`, { period: '2027-03' })
    await api('POST', `/tenancies/${a.tenancy.id}/checkout`, { movedOut: '2027-03-15' })
    await newTenant(room, { name: 'Citra', moveIn: '2027-03-15' })
    const r1 = (await board()).rooms.find((r: { number: number }) => r.number === 1)
    expect(r1).toMatchObject({ status: 'belum', tenantName: 'Citra' })
  })

  it('tanggal keluar tidak boleh di masa depan atau sebelum masuk', async () => {
    const a = await newTenant(await roomId(ctx.pool, 'gending', 1))
    expect(
      (await api('POST', `/tenancies/${a.tenancy.id}/checkout`, { movedOut: '2027-03-16' })).statusCode,
    ).toBe(422)
    expect(
      (await api('POST', `/tenancies/${a.tenancy.id}/checkout`, { movedOut: '2027-03-01' })).statusCode,
    ).toBe(422)
  })

  it('keluar ditolak kalau ada pembayaran di muka di bulan yang jadi di luar masa sewa', async () => {
    const a = await newTenant(await roomId(ctx.pool, 'gending', 1))
    await api('POST', `/tenancies/${a.tenancy.id}/payments`, { period: '2027-04' })
    const res = await api('POST', `/tenancies/${a.tenancy.id}/checkout`, { movedOut: '2027-03-15' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('PEMBAYARAN_DI_LUAR_MASA_SEWA')
  })

  it('batalkan keluar; ditolak kalau kamar sudah diisi orang lain', async () => {
    const room = await roomId(ctx.pool, 'gending', 1)
    const a = await newTenant(room)
    await api('POST', `/tenancies/${a.tenancy.id}/checkout`, { movedOut: '2027-03-10' })
    expect((await api('POST', `/tenancies/${a.tenancy.id}/reopen`)).statusCode).toBe(200)
    await api('POST', `/tenancies/${a.tenancy.id}/checkout`, { movedOut: '2027-03-10' })
    await newTenant(room, { name: 'Citra' })
    const res = await api('POST', `/tenancies/${a.tenancy.id}/reopen`)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('KAMAR_TERISI')
  })

  it('batal isi penghuni: hanya kalau belum ada pembayaran; kamar kembali kosong', async () => {
    const room = await roomId(ctx.pool, 'gending', 1)
    const a = await newTenant(room)
    await api('POST', `/tenancies/${a.tenancy.id}/payments`, { period: '2027-03' })
    expect((await api('POST', `/tenancies/${a.tenancy.id}/cancel`)).statusCode).toBe(409)
    const b = await newTenant(await roomId(ctx.pool, 'gending', 3))
    expect((await api('POST', `/tenancies/${b.tenancy.id}/cancel`)).statusCode).toBe(200)
    const detail = (await api('GET', `/rooms/${b.tenancy.roomId}`)).json()
    expect(detail.current).toBeNull()
    expect(detail.history).toEqual([])
  })

  it('ubah data: hanya field yang dikirim berubah dan tercatat di audit', async () => {
    const a = await newTenant(await roomId(ctx.pool, 'gending', 1))
    const res = await api('PATCH', `/tenancies/${a.tenancy.id}`, {
      name: 'Budi S.',
      plannedMoveOut: '2027-09-01',
    })
    expect(res.json().tenancy).toMatchObject({
      name: 'Budi S.',
      plannedMoveOut: '2027-09-01',
      phone: '6281234567890',
    })
    const log = await ctx.pool.query(`select data from audit_log where action = 'tenancy.update'`)
    expect(log.rows[0].data.before).toEqual({ name: 'Budi Santoso', plannedMoveOut: null })
  })
})

describe('rekap bulanan', () => {
  it('JSON berisi dua lokasi; CSV siap dibuka Excel dan aman dari formula', async () => {
    const a = await newTenant(await roomId(ctx.pool, 'gending', 1), { name: '=HYPERLINK("x")' })
    await api('POST', `/tenancies/${a.tenancy.id}/payments`, { period: '2027-03', paidOn: '2027-03-06' })
    const json = (await api('GET', '/reports/monthly?period=2027-03')).json()
    expect(json.boards.map((b: { property: { slug: string } }) => b.property.slug)).toEqual([
      'gending',
      'kalisari',
    ])
    const csv = await api('GET', '/reports/monthly?period=2027-03&format=csv')
    expect(csv.headers['content-type']).toMatch(/text\/csv/)
    expect(csv.body.charCodeAt(0)).toBe(0xfeff)
    const lines = csv.body.trim().split('\r\n')
    expect(lines).toHaveLength(1 + 27 + 26)
    expect(lines[1]).toBe(`Gending,1,"'=HYPERLINK(""x"")",Lunas,550000,550000,2027-03-06`)
  })
})
