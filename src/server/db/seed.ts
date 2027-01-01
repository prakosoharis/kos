import type { Queryable } from './pool.ts'
import { SEED_PROPERTIES, type SeedProperty } from './seed-data.ts'

/**
 * Idempotent: hanya menambah lokasi/kamar yang belum ada. Harga, jenis, dan label yang sudah
 * diubah lewat halaman admin tidak pernah ditimpa.
 */
export async function seed(db: Queryable, properties: SeedProperty[] = SEED_PROPERTIES): Promise<void> {
  for (const p of properties) {
    await db.query('insert into properties (slug, name) values ($1, $2) on conflict (slug) do nothing', [
      p.slug,
      p.name,
    ])
    await db.query(
      `insert into rooms (property_id, number, kind, label, base_price)
       select pr.id, r.number, r.kind::room_kind, r.label, r.base_price
       from properties pr,
            jsonb_to_recordset($2::jsonb) as r(number smallint, kind text, label text, base_price integer)
       where pr.slug = $1
       on conflict (property_id, number) do nothing`,
      [
        p.slug,
        JSON.stringify(
          p.rooms.map((r) => ({ number: r.number, kind: r.kind, label: r.label, base_price: r.basePrice })),
        ),
      ],
    )
  }
}
