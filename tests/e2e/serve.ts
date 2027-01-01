/**
 * Server untuk E2E: buat ulang database kos_e2e, migrasi + seed, buat akun uji, lalu jalankan aplikasi
 * yang melayani hasil build frontend (jalankan `npm run build` dulu).
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { hashPassword } from '../../src/server/auth/password.ts'
import { migrate } from '../../src/server/db/migrate.ts'
import { seed } from '../../src/server/db/seed.ts'
import { E2E_USER } from './fixtures.ts'

const url = new URL(process.env.E2E_DATABASE_URL!)
const dbName = url.pathname.slice(1)
if (!dbName.endsWith('_e2e')) throw new Error('Database E2E harus berakhiran _e2e')
const admin = new URL(url)
admin.pathname = '/postgres'
const c = new pg.Client({ connectionString: admin.toString() })
await c.connect()
await c.query(`drop database if exists ${dbName} with (force)`)
await c.query(`create database ${dbName}`)
await c.end()

const pool = new pg.Pool({ connectionString: url.toString() })
await migrate(pool)
await seed(pool)
await pool.query('insert into users (username, name, role, password_hash) values ($1, $2, $3, $4)', [
  E2E_USER.username,
  'Pemilik Uji',
  'admin',
  await hashPassword(E2E_USER.password),
])
await pool.end()

process.env.DATABASE_URL = url.toString()
process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'kos-e2e-'))
process.env.TRUSTED_PROXIES = '127.0.0.1'
await import('../../src/server/main.ts')
