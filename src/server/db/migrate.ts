import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Pool } from './pool.ts'

export const MIGRATIONS_DIR = new URL('../../../migrations/', import.meta.url).pathname
// Angka acak tetap untuk pg_advisory_lock supaya dua proses migrasi tidak jalan bersamaan.
const LOCK_KEY = 727_001

export interface MigrationResult {
  applied: string[]
}

/**
 * Menjalankan file migrations/NNNN_*.sql yang belum tercatat, masing-masing dalam transaksi.
 * File yang sudah dijalankan tidak boleh diubah: checksum yang berbeda menghentikan proses.
 */
export async function migrate(pool: Pool, dir = MIGRATIONS_DIR): Promise<MigrationResult> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort()
  const client = await pool.connect()
  const applied: string[] = []
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY])
    await client.query(`create table if not exists schema_migrations (
      version    text primary key,
      checksum   text not null,
      applied_at timestamptz not null default now()
    )`)
    const { rows } = await client.query<{ version: string; checksum: string }>(
      'select version, checksum from schema_migrations',
    )
    const done = new Map(rows.map((r) => [r.version, r.checksum]))

    for (const file of files) {
      const sql = await readFile(join(dir, file), 'utf8')
      const checksum = createHash('sha256').update(sql).digest('hex')
      const prev = done.get(file)
      if (prev !== undefined) {
        if (prev !== checksum) throw new Error(`Migrasi ${file} sudah dijalankan tetapi isinya berubah`)
        continue
      }
      await client.query('begin')
      try {
        await client.query(sql)
        await client.query('insert into schema_migrations (version, checksum) values ($1, $2)', [
          file,
          checksum,
        ])
        await client.query('commit')
      } catch (e) {
        await client.query('rollback')
        throw new Error(`Migrasi ${file} gagal: ${(e as Error).message}`)
      }
      applied.push(file)
    }
    return { applied }
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {})
    client.release()
  }
}
