import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createUser, type Login, login, ORIGIN, setupApp, type TestContext } from './helpers.ts'

let ctx: TestContext
let owner: Login
let admin: Login

const PUBLIC = new Set(['POST /api/v1/auth/login', 'GET /api/v1/public/rooms', 'POST /api/v1/public/proofs'])
// Dites terpisah karena mencabut sesi yang sedang dipakai loop.
const ENDS_SESSION = new Set(['POST /api/v1/auth/logout', 'POST /api/v1/admin/sessions/{id}/revoke'])
const loggedInTargets = () =>
  endpoints().filter(
    (x) => !PUBLIC.has(`${x.method} ${x.path}`) && !ENDS_SESSION.has(`${x.method} ${x.path}`),
  )

interface Endpoint {
  method: string
  path: string
  url: string
}

/** Semua endpoint dibaca dari spesifikasi OpenAPI, jadi endpoint baru otomatis ikut dites. */
function endpoints(): Endpoint[] {
  const spec = ctx.app.swagger() as { paths: Record<string, Record<string, unknown>> }
  const out: Endpoint[] = []
  for (const [path, ops] of Object.entries(spec.paths)) {
    if (!path.startsWith('/api/v1/')) continue
    for (const method of Object.keys(ops)) {
      const url = path.replace('{id}', '1').replace('{slug}', 'gending')
      out.push({ method: method.toUpperCase(), path, url })
    }
  }
  return out
}

const call = (e: Endpoint, headers: Record<string, string> = {}) =>
  ctx.app.inject({
    method: e.method as 'GET',
    url: e.url,
    headers: { origin: ORIGIN, ...headers },
    ...(e.method === 'GET' ? {} : { payload: {} }),
  })

beforeAll(async () => {
  ctx = await setupApp()
  await createUser(ctx.pool, { username: 'ibu', password: 'kopi-susu-panas', role: 'pemilik' })
  await createUser(ctx.pool, { username: 'anak', password: 'teh-manis-dingin', role: 'admin' })
  owner = await login(ctx.app, 'ibu', 'kopi-susu-panas')
  admin = await login(ctx.app, 'anak', 'teh-manis-dingin')
})
afterAll(() => ctx.close())

describe('hak akses setiap endpoint', () => {
  it('spesifikasi OpenAPI memuat semua endpoint di dokumen', () => {
    const list = endpoints().map((e) => `${e.method} ${e.path}`)
    expect(list.length).toBe(28)
    for (const expected of [
      'GET /api/v1/properties/{slug}/board',
      'POST /api/v1/tenancies/{id}/payments',
      'POST /api/v1/proofs/{id}/accept',
      'POST /api/v1/proofs/{id}/reset',
      'GET /api/v1/reports/monthly',
      'PATCH /api/v1/admin/users/{id}',
      'POST /api/v1/admin/sessions/{id}/revoke',
    ]) {
      expect(list).toContain(expected)
    }
  })

  it('tanpa login: semua endpoint selain publik menjawab 401', async () => {
    const protectedEps = endpoints().filter((e) => !PUBLIC.has(`${e.method} ${e.path}`))
    expect(protectedEps.length).toBe(25)
    for (const e of protectedEps) {
      const res = await call(e)
      expect(res.statusCode, `${e.method} ${e.path}`).toBe(401)
      expect(res.json().error.code).toBe('BELUM_MASUK')
    }
  })

  it('pemilik: endpoint admin menjawab 403, endpoint pemilik tidak', async () => {
    for (const e of loggedInTargets()) {
      const res = await call(e, owner.headers)
      if (e.path.startsWith('/api/v1/admin/')) expect(res.statusCode, `${e.method} ${e.path}`).toBe(403)
      else expect([401, 403], `${e.method} ${e.path}`).not.toContain(res.statusCode)
    }
  })

  it('admin: boleh membuka semua endpoint', async () => {
    for (const e of loggedInTargets()) {
      const res = await call(e, admin.headers)
      expect([401, 403], `${e.method} ${e.path}`).not.toContain(res.statusCode)
    }
  })

  it('tanpa token CSRF: semua endpoint pengubah data menjawab 403 walaupun sudah login', async () => {
    const mutating = endpoints().filter((e) => e.method !== 'GET' && !PUBLIC.has(`${e.method} ${e.path}`))
    for (const e of mutating) {
      const res = await call(e, { cookie: admin.cookie })
      expect(res.statusCode, `${e.method} ${e.path}`).toBe(403)
      expect(res.json().error.code).toBe('TOKEN_TIDAK_SAH')
    }
  })
})

describe('dokumentasi API', () => {
  it('/api/docs hanya untuk admin', async () => {
    owner = await login(ctx.app, 'ibu', 'kopi-susu-panas')
    admin = await login(ctx.app, 'anak', 'teh-manis-dingin')
    for (const url of ['/api/docs', '/api/docs/json']) {
      expect((await ctx.app.inject({ method: 'GET', url })).statusCode).toBe(401)
      expect(
        (await ctx.app.inject({ method: 'GET', url, headers: { cookie: owner.cookie } })).statusCode,
      ).toBe(403)
    }
    const json = await ctx.app.inject({
      method: 'GET',
      url: '/api/docs/json',
      headers: { cookie: admin.cookie },
    })
    expect(json.statusCode).toBe(200)
    expect(json.json().openapi).toMatch(/^3\./)
    const ui = await ctx.app.inject({ method: 'GET', url: '/api/docs/', headers: { cookie: admin.cookie } })
    expect([200, 302]).toContain(ui.statusCode)
  })
})
