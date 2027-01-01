import pg from 'pg'
import { migrate } from '../../src/server/db/migrate.ts'
import { TEST_DATABASE_URL } from './helpers.ts'

/** Buat ulang database tes dari nol lalu jalankan semua migrasi. */
export default async function setup(): Promise<void> {
  const url = new URL(TEST_DATABASE_URL)
  const dbName = url.pathname.slice(1)
  if (!/^[a-z0-9_]+_test$/.test(dbName))
    throw new Error(`Nama database tes harus berakhiran _test: ${dbName}`)
  const admin = new URL(url)
  admin.pathname = '/postgres'
  const client = new pg.Client({ connectionString: admin.toString() })
  await client.connect()
  await client.query(`drop database if exists ${dbName} with (force)`)
  await client.query(`create database ${dbName}`)
  await client.end()

  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL })
  await migrate(pool)
  await pool.end()
}
