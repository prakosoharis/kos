import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SlidingWindow } from '../../src/server/auth/ratelimit.ts'
import { defaultLoginLimits } from '../../src/server/auth/routes.ts'
import { createUser, login, ORIGIN, resetDb, setupApp, type TestContext } from './helpers.ts'

let ctx: TestContext
const limits = defaultLoginLimits()

beforeAll(async () => {
  ctx = await setupApp({ loginLimits: limits })
})
afterAll(() => ctx.close())
beforeEach(async () => {
  await resetDb(ctx.pool)
  limits.perIp = new SlidingWindow(10, 15 * 60_000)
  limits.global = new SlidingWindow(100, 60 * 60_000)
  await createUser(ctx.pool, { username: 'ibu', password: 'kopi-susu-panas', role: 'pemilik' })
})

const loginReq = (username: string, password: string, headers: Record<string, string> = {}) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { origin: ORIGIN, ...headers },
    payload: { username, password },
  })

describe('login', () => {
  it('berhasil: cookie HttpOnly + SameSite=Lax, 180 hari, dan me mengembalikan akun', async () => {
    const res = await loginReq('IBU ', 'kopi-susu-panas')
    expect(res.statusCode).toBe(200)
    const cookie = String(res.headers['set-cookie'])
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
    expect(cookie).toMatch(/Max-Age=15552000/)
    const s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    const me = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: s.cookie } })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toMatchObject({ user: { username: 'ibu', role: 'pemilik' } })
  })

  it('token sesi mentah tidak disimpan di database', async () => {
    const s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    const token = s.cookie.split('=')[1]!
    const { rows } = await ctx.pool.query(`select encode(token_hash, 'base64') as h from sessions`)
    expect(JSON.stringify(rows)).not.toContain(token)
  })

  it('password salah dan username tidak dikenal memberi pesan yang sama', async () => {
    const a = await loginReq('ibu', 'salah-sekali')
    const b = await loginReq('tidakada', 'salah-sekali')
    expect(a.statusCode).toBe(401)
    expect(b.statusCode).toBe(401)
    expect(a.json()).toEqual({ error: { code: 'SALAH_MASUK', message: 'Username atau password salah.' } })
    expect(b.json()).toEqual(a.json())
  })

  it('akun nonaktif tidak bisa masuk dan sesinya tidak berlaku', async () => {
    const s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    await ctx.pool.query(`update users set disabled_at = now() where username = 'ibu'`)
    expect((await loginReq('ibu', 'kopi-susu-panas')).statusCode).toBe(401)
    const me = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: s.cookie } })
    expect(me.statusCode).toBe(401)
  })

  it('sesi kedaluwarsa atau dicabut tidak berlaku', async () => {
    const s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    await ctx.pool.query(`update sessions set expires_at = now() - interval '1 second'`)
    const me = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: s.cookie } })
    expect(me.statusCode).toBe(401)
    expect(me.json().error.code).toBe('BELUM_MASUK')
  })

  it('isian kosong ditolak dengan format error seragam', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ORIGIN },
      payload: { username: 'ibu' },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toEqual({ error: { code: 'ISIAN_SALAH', message: expect.any(String) } })
  })
})

describe('pembatasan percobaan login', () => {
  it('per IP: setelah 10 kali gagal, IP itu ditahan; IP lain tidak', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await loginReq('ibu', 'salah', { 'x-forwarded-for': '10.1.1.1' })).statusCode).toBe(401)
    }
    const blocked = await loginReq('ibu', 'kopi-susu-panas', { 'x-forwarded-for': '10.1.1.1' })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().error.code).toBe('TERLALU_SERING')
    expect((await loginReq('ibu', 'kopi-susu-panas', { 'x-forwarded-for': '10.1.1.2' })).statusCode).toBe(200)
  })

  it('global: serangan dari banyak IP menahan login baru tetapi HP yang sudah masuk tetap jalan', async () => {
    const s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    limits.global = new SlidingWindow(5, 60 * 60_000)
    for (let i = 0; i < 5; i++) await loginReq('ibu', 'salah', { 'x-forwarded-for': `10.2.0.${i}` })
    expect((await loginReq('ibu', 'kopi-susu-panas', { 'x-forwarded-for': '10.3.0.1' })).statusCode).toBe(429)
    const me = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: s.cookie } })
    expect(me.statusCode).toBe(200)
  })

  it('X-Forwarded-For dari sumber yang tidak dipercaya diabaikan', async () => {
    for (let i = 0; i < 10; i++) {
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        remoteAddress: '203.0.113.9',
        headers: { origin: ORIGIN, 'x-forwarded-for': `10.9.9.${i}` },
        payload: { username: 'ibu', password: 'salah' },
      })
    }
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '203.0.113.9',
      headers: { origin: ORIGIN, 'x-forwarded-for': '10.9.9.200' },
      payload: { username: 'ibu', password: 'kopi-susu-panas' },
    })
    expect(res.statusCode).toBe(429)
  })
})

describe('CSRF', () => {
  it('permintaan tanpa Origin atau dari Origin lain ditolak, termasuk login', async () => {
    const none = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'ibu', password: 'kopi-susu-panas' },
    })
    expect(none.statusCode).toBe(403)
    expect((await loginReq('ibu', 'kopi-susu-panas', { origin: 'https://jahat.example' })).statusCode).toBe(
      403,
    )
  })

  it('logout tanpa token CSRF ditolak; dengan token berhasil dan sesi dicabut', async () => {
    const s = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    const noToken = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: s.cookie, origin: ORIGIN },
    })
    expect(noToken.statusCode).toBe(403)
    expect(noToken.json().error.code).toBe('TOKEN_TIDAK_SAH')
    const ok = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: s.headers })
    expect(ok.statusCode).toBe(204)
    const me = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: s.cookie } })
    expect(me.statusCode).toBe(401)
  })
})

describe('tanpa login', () => {
  it('me dan logout menolak dengan 401', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401)
    const out = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { origin: ORIGIN },
    })
    expect(out.statusCode).toBe(401)
  })
})

describe('infrastruktur', () => {
  it('healthz dan readyz', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200)
    expect((await ctx.app.inject({ method: 'GET', url: '/readyz' })).statusCode).toBe(200)
  })

  it('header keamanan terpasang dan API tidak di-cache', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me' })
    expect(res.headers['content-security-policy']).toContain("default-src 'self'")
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow')
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('alamat API yang tidak ada memakai format error seragam', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/tidak-ada' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: { code: 'TIDAK_ADA', message: expect.any(String) } })
  })
})

describe('mode produksi', () => {
  it('cookie Secure dengan prefix __Host- dan header HSTS', async () => {
    const { buildApp } = await import('../../src/server/app.ts')
    const { testConfig } = await import('./helpers.ts')
    const app = await buildApp({
      config: testConfig({ secureCookies: true }),
      pool: ctx.pool,
      webDir: '/nonexistent',
    })
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ORIGIN },
      payload: { username: 'ibu', password: 'kopi-susu-panas' },
    })
    expect(res.statusCode).toBe(200)
    expect(String(res.headers['set-cookie'])).toMatch(/^__Host-kos=.*; Secure/)
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000')
    await app.close()
  })
})
