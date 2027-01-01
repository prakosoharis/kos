import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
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
let tenancyId: number

beforeAll(async () => {
  ctx = await setupApp()
})
afterAll(() => ctx.close())
beforeEach(async () => {
  await resetDb(ctx.pool)
  await createUser(ctx.pool, { username: 'ibu', password: 'kopi-susu-panas' })
  s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${await roomId(ctx.pool, 'gending', 5)}/tenancies`,
    headers: s.headers,
    payload: { name: 'Budi', phone: '081234567890', moveIn: '2027-03-01' },
  })
  tenancyId = res.json().tenancy.id
})

const post = (url: string, payload: object = {}, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { ...s.headers, ...headers }, payload })

async function submitProof(): Promise<number> {
  const photo = await sharp({ create: { width: 50, height: 50, channels: 3, background: '#000' } })
    .jpeg()
    .toBuffer()
  const body = await multipart(
    {
      property: 'gending',
      room: '5',
      name: 'Budi',
      period: '2027-03',
      amount: '550000',
      paidOn: '2027-03-02',
    },
    { data: photo },
  )
  await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/public/proofs',
    payload: body.payload,
    headers: { ...body.headers, origin: ORIGIN },
  })
  const { rows } = await ctx.pool.query<{ id: number }>('select id from proofs order by id desc limit 1')
  return rows[0]!.id
}

const activePayments = async () =>
  (await ctx.pool.query<{ n: number }>('select count(*)::int as n from payments where voided_at is null'))
    .rows[0]!.n

describe('permintaan bersamaan', () => {
  it('tandai lunas 10 kali bersamaan: tepat satu tercatat, sisanya 409', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => post(`/tenancies/${tenancyId}/payments`, { period: '2027-03' })),
    )
    const codes = results.map((r) => r.statusCode).sort()
    expect(codes.filter((c) => c === 201)).toHaveLength(1)
    expect(codes.filter((c) => c === 409)).toHaveLength(9)
    expect(await activePayments()).toBe(1)
  })

  it('tandai lunas bersamaan dengan Idempotency-Key yang sama: satu pembayaran, semua sukses', async () => {
    const key = crypto.randomUUID()
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        post(`/tenancies/${tenancyId}/payments`, { period: '2027-03' }, { 'idempotency-key': key }),
      ),
    )
    expect(results.every((r) => r.statusCode === 201 || r.statusCode === 200)).toBe(true)
    expect(new Set(results.map((r) => r.json().payment.id)).size).toBe(1)
    expect(await activePayments()).toBe(1)
  })

  it('setujui bukti yang sama 5 kali bersamaan: tepat satu pembayaran', async () => {
    const proofId = await submitProof()
    const results = await Promise.all(Array.from({ length: 5 }, () => post(`/proofs/${proofId}/accept`)))
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1)
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(4)
    expect(await activePayments()).toBe(1)
  })

  it('dua bukti berbeda untuk bulan yang sama disetujui bersamaan: hanya satu yang lunas', async () => {
    const a = await submitProof()
    const b = await submitProof()
    const results = await Promise.all([post(`/proofs/${a}/accept`), post(`/proofs/${b}/accept`)])
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409])
    expect(await activePayments()).toBe(1)
    const statuses = await ctx.pool.query<{ status: string }>('select status from proofs order by id')
    expect(statuses.rows.map((r) => r.status).sort()).toEqual(['baru', 'diterima'])
  })

  it('setujui bukti bersamaan dengan tandai lunas manual: hanya satu yang tercatat', async () => {
    const proofId = await submitProof()
    const results = await Promise.all([
      post(`/proofs/${proofId}/accept`),
      post(`/tenancies/${tenancyId}/payments`, { period: '2027-03' }),
    ])
    expect(results.filter((r) => r.statusCode < 300)).toHaveLength(1)
    expect(await activePayments()).toBe(1)
  })
})
