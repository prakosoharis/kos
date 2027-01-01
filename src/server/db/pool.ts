import pg from 'pg'

// date/timestamp dikembalikan apa adanya sebagai string supaya tidak ada konversi zona waktu diam-diam.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v)

export type Pool = pg.Pool
export type PoolClient = pg.PoolClient
export type Queryable = Pick<pg.Pool, 'query'>

export function createPool(connectionString: string, max = 10): pg.Pool {
  return new pg.Pool({ connectionString, max, application_name: 'catatan-kos' })
}

/** Jalankan `fn` di dalam satu transaksi; rollback kalau melempar error. */
export async function withTx<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (e) {
    await client.query('rollback').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}
