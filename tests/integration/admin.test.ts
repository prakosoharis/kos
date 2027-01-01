import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createUser, type Login, login, resetDb, roomId, setupApp, type TestContext } from './helpers.ts'

let ctx: TestContext
let admin: Login
let adminId: number

beforeAll(async () => {
  ctx = await setupApp()
})
afterAll(() => ctx.close())
beforeEach(async () => {
  await resetDb(ctx.pool)
  adminId = await createUser(ctx.pool, { username: 'anak', password: 'teh-manis-dingin', role: 'admin' })
  admin = await login(ctx.app, 'anak', 'teh-manis-dingin')
})

const api = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object, as: Login = admin) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: as.headers, ...(payload ? { payload } : {}) })

describe('admin: kamar', () => {
  it('ubah harga dasar; seed berikutnya tidak menimpa; penghuni baru memakai harga baru', async () => {
    const room = await roomId(ctx.pool, 'kalisari', 28)
    const res = await api('PATCH', `/admin/rooms/${room}`, { basePrice: 575_000 })
    expect(res.json().room).toMatchObject({ number: 28, basePrice: 575_000, property: { slug: 'kalisari' } })
    const t = await api('POST', `/rooms/${room}/tenancies`, {
      name: 'Eko',
      phone: '081234567890',
      moveIn: '2027-03-01',
    })
    expect(t.json().tenancy.monthlyPrice).toBe(575_000)
  })

  it('kamar berpenghuni tidak bisa diubah jadi fasilitas; kamar non-sewa selalu harga 0', async () => {
    const room = await roomId(ctx.pool, 'gending', 1)
    await api('POST', `/rooms/${room}/tenancies`, {
      name: 'Eko',
      phone: '081234567890',
      moveIn: '2027-03-01',
    })
    expect((await api('PATCH', `/admin/rooms/${room}`, { kind: 'fasilitas' })).statusCode).toBe(409)
    const empty = await roomId(ctx.pool, 'gending', 3)
    const res = await api('PATCH', `/admin/rooms/${empty}`, { kind: 'fasilitas', label: 'Gudang' })
    expect(res.json().room).toMatchObject({ kind: 'fasilitas', label: 'Gudang', basePrice: 0 })
  })
})

describe('admin: akun', () => {
  it('buat akun pemilik; password lemah dan username dobel ditolak', async () => {
    const res = await api('POST', '/admin/users', {
      username: 'ibu',
      name: 'Ibu',
      role: 'pemilik',
      password: 'kopi-susu-panas',
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().user).toMatchObject({ username: 'ibu', role: 'pemilik', activeSessions: 0 })
    expect(JSON.stringify(res.json())).not.toMatch(/hash|kopi/)
    const weak = await api('POST', '/admin/users', {
      username: 'bapak',
      name: 'B',
      role: 'pemilik',
      password: '12345678',
    })
    expect(weak.statusCode).toBe(422)
    const dup = await api('POST', '/admin/users', {
      username: 'ibu',
      name: 'I',
      role: 'pemilik',
      password: 'kopi-susu-dingin',
    })
    expect(dup.statusCode).toBe(409)
  })

  it('ganti password mencabut semua sesi akun itu; password baru bisa dipakai', async () => {
    const id = await createUser(ctx.pool, { username: 'ibu', password: 'kopi-susu-panas' })
    const ibu = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    await api('PATCH', `/admin/users/${id}`, { password: 'wedang-jahe-hangat' })
    expect(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: ibu.cookie } }))
        .statusCode,
    ).toBe(401)
    await expect(login(ctx.app, 'ibu', 'kopi-susu-panas')).rejects.toThrow()
    await expect(login(ctx.app, 'ibu', 'wedang-jahe-hangat')).resolves.toBeDefined()
  })

  it('admin terakhir tidak bisa dinonaktifkan atau diturunkan', async () => {
    expect((await api('PATCH', `/admin/users/${adminId}`, { disabled: true })).statusCode).toBe(409)
    expect((await api('PATCH', `/admin/users/${adminId}`, { role: 'pemilik' })).statusCode).toBe(409)
  })

  it('nonaktifkan akun mencabut sesinya', async () => {
    const id = await createUser(ctx.pool, { username: 'ibu', password: 'kopi-susu-panas' })
    const ibu = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    const res = await api('PATCH', `/admin/users/${id}`, { disabled: true })
    expect(res.json().user.disabledAt).not.toBeNull()
    expect(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: ibu.cookie } }))
        .statusCode,
    ).toBe(401)
  })
})

describe('admin: sesi', () => {
  it('daftar sesi menandai sesi sendiri; cabut sesi HP yang hilang', async () => {
    await createUser(ctx.pool, { username: 'ibu', password: 'kopi-susu-panas' })
    const ibu = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    const list = (await api('GET', '/admin/sessions')).json().sessions
    expect(list).toHaveLength(2)
    const mine = list.find((x: { current: boolean }) => x.current)
    expect(mine.user.username).toBe('anak')
    const other = list.find((x: { current: boolean }) => !x.current)
    const res = await api('POST', `/admin/sessions/${other.id}/revoke`)
    expect(res.statusCode).toBe(204)
    expect(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: ibu.cookie } }))
        .statusCode,
    ).toBe(401)
    expect((await api('POST', `/admin/sessions/${other.id}/revoke`)).statusCode).toBe(404)
  })
})
