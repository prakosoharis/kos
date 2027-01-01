import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { migrate } from '../../src/server/db/migrate.ts'
import { createPool, type Pool } from '../../src/server/db/pool.ts'
import { seed } from '../../src/server/db/seed.ts'
import { createUser, resetDb, TEST_DATABASE_URL } from './helpers.ts'

let pool: Pool
let userId: number

beforeAll(() => {
  pool = createPool(TEST_DATABASE_URL, 3)
})
afterAll(() => pool.end())
beforeEach(async () => {
  await resetDb(pool)
  userId = await createUser(pool, { username: 'tester', password: 'kopi-susu-panas' })
})

async function roomId(slug: string, n: number): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    'select r.id from rooms r join properties p on p.id = r.property_id where p.slug = $1 and r.number = $2',
    [slug, n],
  )
  return rows[0]!.id
}

async function addTenancy(room: number, moved_out: string | null = null): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `insert into tenancies (room_id, name, phone, move_in, moved_out, billing_start, monthly_price, created_by)
     values ($1, 'Budi', '6281234567890', '2027-01-05', $2, '2027-01-01', 550000, $3) returning id`,
    [room, moved_out, userId],
  )
  return rows[0]!.id
}

describe('migrasi', () => {
  it('menjalankan ulang migrasi tidak melakukan apa-apa', async () => {
    expect((await migrate(pool)).applied).toEqual([])
  })
})

describe('seed kamar', () => {
  it('jumlah kamar dan potensi per lokasi sesuai dokumen', async () => {
    const { rows } = await pool.query<{ slug: string; total: number; rented: number; potential: number }>(
      `select p.slug, count(*)::int as total,
              count(*) filter (where r.kind = 'sewa')::int as rented,
              coalesce(sum(r.base_price) filter (where r.kind = 'sewa'), 0)::int as potential
       from rooms r join properties p on p.id = r.property_id group by p.slug order by p.slug`,
    )
    expect(rows).toEqual([
      { slug: 'gending', total: 30, rented: 27, potential: 15_650_000 },
      { slug: 'kalisari', total: 28, rented: 26, potential: 14_050_000 },
    ])
  })

  it('idempotent dan tidak menimpa perubahan dari aplikasi', async () => {
    const id = await roomId('gending', 5)
    await pool.query(`update rooms set base_price = 600000, label = 'Pojok' where id = $1`, [id])
    await pool.query(`delete from rooms where id = $1`, [await roomId('kalisari', 28)])
    await seed(pool)
    await seed(pool)
    const { rows } = await pool.query('select base_price, label from rooms where id = $1', [id])
    expect(rows[0]).toEqual({ base_price: 600_000, label: 'Pojok' })
    const count = await pool.query<{ n: number }>('select count(*)::int as n from rooms')
    expect(count.rows[0]!.n).toBe(58)
  })
})

describe('constraint database', () => {
  it('satu kamar hanya boleh punya satu penghuni aktif', async () => {
    const room = await roomId('gending', 1)
    await addTenancy(room)
    await expect(addTenancy(room)).rejects.toMatchObject({
      code: '23505',
      constraint: 'tenancies_one_active_per_room',
    })
  })

  it('penghuni yang sudah keluar tidak menghalangi penghuni baru', async () => {
    const room = await roomId('gending', 1)
    await addTenancy(room, '2027-03-05')
    await expect(addTenancy(room)).resolves.toBeTypeOf('number')
  })

  it('satu pembayaran aktif per penghuni per bulan; yang dibatalkan tidak menghalangi', async () => {
    const t = await addTenancy(await roomId('gending', 1))
    const pay = () =>
      pool.query(
        `insert into payments (tenancy_id, period, amount, recorded_by) values ($1, '2027-01-01', 550000, $2) returning id`,
        [t, userId],
      )
    const first = await pay()
    await expect(pay()).rejects.toMatchObject({ code: '23505', constraint: 'payments_one_active' })
    await pool.query('update payments set voided_at = now(), voided_by = $2 where id = $1', [
      first.rows[0].id,
      userId,
    ])
    await expect(pay()).resolves.toBeDefined()
  })

  it('periode wajib tanggal 1 dan nomor kamar unik per lokasi', async () => {
    const t = await addTenancy(await roomId('gending', 1))
    await expect(
      pool.query(
        `insert into payments (tenancy_id, period, amount, recorded_by) values ($1, '2027-01-15', 1, $2)`,
        [t, userId],
      ),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      pool.query(
        `insert into rooms (property_id, number, kind) select id, 1, 'sewa' from properties where slug = 'gending'`,
      ),
    ).rejects.toMatchObject({ code: '23505' })
  })
})
