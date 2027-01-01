import type { Queryable } from '../db/pool.ts'
import { isBilled, type Period, periodOf } from '../domain/billing.ts'
import { TENANCY_COLS, type TenancyRow, terms, toDbPeriod, toTenancy } from './ledger.ts'

export type BoardStatus = 'lunas' | 'belum' | 'cek_bukti' | 'kosong' | 'tidak_ditagih' | 'nonsewa'

export interface BoardRoom {
  id: number
  number: number
  kind: 'sewa' | 'penjaga' | 'fasilitas'
  label: string | null
  basePrice: number
  status: BoardStatus
  /** Penghuni yang ditampilkan untuk bulan ini (bisa penghuni lama kalau melihat bulan lalu). */
  tenancyId: number | null
  tenantName: string | null
  /** Tagihan bulan ini: jumlah yang dibayar kalau lunas, selain itu harga per bulan. */
  amount: number
  paidOn: string | null
  /** Penghuni yang sekarang aktif di kamar ini, tidak tergantung bulan yang dilihat. */
  activeTenancyId: number | null
}

export interface BoardSummary {
  rented: number
  occupied: number
  vacant: number
  unpaid: number
  collected: number
  expected: number
  newProofs: number
  newProofsTotal: number
}

export interface Board {
  property: { id: number; slug: string; name: string }
  period: Period
  currentPeriod: Period
  summary: BoardSummary
  rooms: BoardRoom[]
}

export async function computeBoard(
  db: Queryable,
  property: { id: number; slug: string; name: string },
  period: Period,
  currentPeriod: Period,
): Promise<Board> {
  const pDate = toDbPeriod(period)
  const rooms = await db.query<{
    id: number
    number: number
    kind: BoardRoom['kind']
    label: string | null
    base_price: number
  }>('select id, number, kind, label, base_price from rooms where property_id = $1 order by number', [
    property.id,
  ])
  const tenancies = (
    await db.query<TenancyRow>(
      `select ${TENANCY_COLS} from tenancies t join rooms r on r.id = t.room_id
       where r.property_id = $1 and t.cancelled_at is null
         and (t.moved_out is null or (date_trunc('month', t.move_in) <= $2 and t.moved_out >= $2))
       order by t.move_in, t.id`,
      [property.id, pDate],
    )
  ).rows.map(toTenancy)
  const payments = await db.query<{ tenancy_id: number; amount: number; paid_on: string | null }>(
    `select p.tenancy_id, p.amount, p.paid_on from payments p
     where p.tenancy_id = any($1) and p.period = $2 and p.voided_at is null`,
    [tenancies.map((t) => t.id), pDate],
  )
  const proofs = await db.query<{ room_id: number; period: string }>(
    `select pf.room_id, pf.period from proofs pf join rooms r on r.id = pf.room_id
     where r.property_id = $1 and pf.status = 'baru'`,
    [property.id],
  )
  const allNew = await db.query<{ n: number }>(`select count(*)::int as n from proofs where status = 'baru'`)
  const paidBy = new Map(payments.rows.map((p) => [p.tenancy_id, p]))
  const proofRooms = new Set(proofs.rows.filter((p) => p.period.startsWith(period)).map((p) => p.room_id))

  const summary: BoardSummary = {
    rented: 0,
    occupied: 0,
    vacant: 0,
    unpaid: 0,
    collected: 0,
    expected: 0,
    newProofs: proofs.rows.length,
    newProofsTotal: allNew.rows[0]!.n,
  }

  const out = rooms.rows.map((r): BoardRoom => {
    const base = {
      id: r.id,
      number: r.number,
      kind: r.kind,
      label: r.label,
      basePrice: r.base_price,
      activeTenancyId: tenancies.find((t) => t.roomId === r.id && t.movedOut === null)?.id ?? null,
    }
    if (r.kind !== 'sewa') {
      return { ...base, status: 'nonsewa', tenancyId: null, tenantName: null, amount: 0, paidOn: null }
    }
    summary.rented++
    const mine = tenancies.filter((t) => t.roomId === r.id)
    // Kalau dua penghuni sama-sama ditagih di bulan ini (pindahan di tengah bulan, bahkan di hari yang sama),
    // tampilkan yang terbaru. Urutan query: move_in lalu id.
    const billed = mine.filter((t) => isBilled(terms(t), period)).at(-1)
    if (billed) {
      summary.occupied++
      const pay = paidBy.get(billed.id)
      summary.expected += pay?.amount ?? billed.monthlyPrice
      summary.collected += pay?.amount ?? 0
      const status: BoardStatus = pay ? 'lunas' : proofRooms.has(r.id) ? 'cek_bukti' : 'belum'
      if (status !== 'lunas') summary.unpaid++
      return {
        ...base,
        status,
        tenancyId: billed.id,
        tenantName: billed.name,
        amount: pay?.amount ?? billed.monthlyPrice,
        paidOn: pay?.paid_on ?? null,
      }
    }
    const occupant = mine.filter((t) => periodOf(t.moveIn) <= period).at(-1)
    if (occupant) {
      summary.occupied++
      return {
        ...base,
        status: 'tidak_ditagih',
        tenancyId: occupant.id,
        tenantName: occupant.name,
        amount: 0,
        paidOn: null,
      }
    }
    summary.vacant++
    return {
      ...base,
      status: proofRooms.has(r.id) ? 'cek_bukti' : 'kosong',
      tenancyId: null,
      tenantName: null,
      amount: 0,
      paidOn: null,
    }
  })

  return { property, period, currentPeriod, summary, rooms: out }
}
