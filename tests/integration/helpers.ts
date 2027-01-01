import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App, type BuildOptions, buildApp } from '../../src/server/app.ts'
import { hashPassword } from '../../src/server/auth/password.ts'
import type { Config } from '../../src/server/config.ts'
import { createPool, type Pool } from '../../src/server/db/pool.ts'
import { seed } from '../../src/server/db/seed.ts'

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://kos:kos@127.0.0.1:55432/kos_test'
export const ORIGIN = 'http://kos.test'

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    env: 'test',
    port: 0,
    databaseUrl: TEST_DATABASE_URL,
    publicOrigin: ORIGIN,
    appSecret: 'x'.repeat(40),
    uploadDir: mkdtempSync(join(tmpdir(), 'kos-proofs-')),
    trustedProxies: ['127.0.0.1', '::1'],
    secureCookies: false,
    ...overrides,
  }
}

/** Kosongkan semua tabel lalu isi ulang seed kamar. */
export async function resetDb(pool: Pool): Promise<void> {
  await pool.query(
    `truncate audit_log, payments, proofs, tenancies, sessions, users, rooms, properties restart identity cascade`,
  )
  await seed(pool)
}

export interface TestContext {
  app: App
  pool: Pool
  close: () => Promise<void>
}

/** Jam tetap untuk tes: 15 Maret 2027 pukul 10.00 WIB. */
export const NOW = new Date('2027-03-15T03:00:00Z')

export async function setupApp(opts: Partial<BuildOptions> = {}): Promise<TestContext> {
  const pool = createPool(TEST_DATABASE_URL, 10)
  await resetDb(pool)
  const app = await buildApp({ config: testConfig(), pool, webDir: '/nonexistent', now: () => NOW, ...opts })
  await app.ready()
  return {
    app,
    pool,
    close: async () => {
      await app.close()
      await pool.end()
    },
  }
}

export async function createUser(
  pool: Pool,
  u: { username: string; password: string; role?: 'admin' | 'pemilik'; name?: string },
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    'insert into users (username, name, role, password_hash) values ($1, $2, $3, $4) returning id',
    [u.username, u.name ?? u.username, u.role ?? 'pemilik', await hashPassword(u.password)],
  )
  return rows[0]!.id
}

export interface Login {
  cookie: string
  csrf: string
  headers: Record<string, string>
}

export async function login(app: App, username: string, password: string, ip = '10.0.0.1'): Promise<Login> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { origin: ORIGIN, 'x-forwarded-for': ip },
    payload: { username, password },
  })
  if (res.statusCode !== 200) throw new Error(`login gagal ${res.statusCode}: ${res.body}`)
  const setCookie = res.headers['set-cookie']
  const raw = Array.isArray(setCookie) ? setCookie[0]! : setCookie!
  const cookie = raw.split(';')[0]!
  const csrf = res.json<{ csrfToken: string }>().csrfToken
  return { cookie, csrf, headers: { cookie, 'x-csrf-token': csrf, origin: ORIGIN } }
}

export async function roomId(pool: Pool, slug: string, n: number): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    'select r.id from rooms r join properties p on p.id = r.property_id where p.slug = $1 and r.number = $2',
    [slug, n],
  )
  return rows[0]!.id
}

/** Buat body multipart/form-data untuk app.inject. */
export async function multipart(
  fields: Record<string, string>,
  file?: { name?: string; data: Buffer; filename?: string; type?: string },
): Promise<{ payload: Buffer; headers: Record<string, string> }> {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, v)
  if (file) {
    fd.append(
      file.name ?? 'photo',
      new Blob([new Uint8Array(file.data)], { type: file.type ?? 'image/jpeg' }),
      file.filename ?? 'bukti.jpg',
    )
  }
  const req = new Request('http://x/', { method: 'POST', body: fd })
  return {
    payload: Buffer.from(await req.arrayBuffer()),
    headers: { 'content-type': req.headers.get('content-type')! },
  }
}
