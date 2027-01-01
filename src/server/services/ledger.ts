import type { Static } from '@fastify/type-provider-typebox'
import type { Queryable } from '../db/pool.ts'
import {
  addMonths,
  type BillingTerms,
  billedPeriods,
  lastBilledPeriod,
  latestPeriod,
  monthStatus,
  type Period,
} from '../domain/billing.ts'
import type { MonthSchema, PaymentSchema, TenancySchema } from '../lib/schemas.ts'

export type Tenancy = Static<typeof TenancySchema> & { cancelledAt: string | null }
export type Payment = Static<typeof PaymentSchema>
export type Month = Static<typeof MonthSchema>

export const toDbPeriod = (p: Period) => `${p}-01`

export const TENANCY_COLS = `t.id, t.room_id, t.name, t.phone, t.move_in, t.planned_move_out, t.moved_out,
  t.billing_start, t.monthly_price, t.cancelled_at`

export interface TenancyRow {
  id: number
  room_id: number
  name: string
  phone: string
  move_in: string
  planned_move_out: string | null
  moved_out: string | null
  billing_start: string
  monthly_price: number
  cancelled_at: Date | null
}

export function toTenancy(r: TenancyRow): Tenancy {
  return {
    id: r.id,
    roomId: r.room_id,
    name: r.name,
    phone: r.phone,
    moveIn: r.move_in,
    plannedMoveOut: r.planned_move_out,
    movedOut: r.moved_out,
    billingStart: r.billing_start.slice(0, 7),
    monthlyPrice: r.monthly_price,
    cancelledAt: r.cancelled_at?.toISOString() ?? null,
  }
}

export const terms = (t: Tenancy): BillingTerms => ({
  moveIn: t.moveIn,
  movedOut: t.movedOut,
  billingStart: t.billingStart,
})

export const PAYMENT_COLS = `p.id, p.tenancy_id, p.period, p.amount, p.paid_on, p.proof_id, p.recorded_at, p.voided_at`

export interface PaymentRow {
  id: number
  tenancy_id: number
  period: string
  amount: number
  paid_on: string | null
  proof_id: number | null
  recorded_at: Date
  voided_at: Date | null
}

export function toPayment(r: PaymentRow): Payment {
  return {
    id: r.id,
    tenancyId: r.tenancy_id,
    period: r.period.slice(0, 7),
    amount: r.amount,
    paidOn: r.paid_on,
    proofId: r.proof_id,
    recordedAt: r.recorded_at.toISOString(),
    voidedAt: r.voided_at?.toISOString() ?? null,
  }
}

export async function getTenancy(db: Queryable, id: number, forUpdate = false): Promise<Tenancy | null> {
  const { rows } = await db.query<TenancyRow>(
    `select ${TENANCY_COLS} from tenancies t where t.id = $1 ${forUpdate ? 'for update' : ''}`,
    [id],
  )
  return rows[0] ? toTenancy(rows[0]) : null
}

/**
 * Daftar bulan ditagih per penghuni beserta statusnya. Penghuni aktif ditampilkan sampai bulan depan
 * (supaya bisa bayar di muka) atau sampai bulan terakhir yang sudah dibayar di muka.
 */
export async function loadMonths(
  db: Queryable,
  tenancies: Tenancy[],
  current: Period,
): Promise<Map<number, Month[]>> {
  const result = new Map<number, Month[]>()
  if (tenancies.length === 0) return result
  const ids = tenancies.map((t) => t.id)
  const roomIds = [...new Set(tenancies.map((t) => t.roomId))]

  const payments = await db.query<{
    id: number
    tenancy_id: number
    period: string
    amount: number
    proof_id: number | null
  }>(
    `select id, tenancy_id, period, amount, proof_id from payments where tenancy_id = any($1) and voided_at is null`,
    [ids],
  )
  const proofs = await db.query<{ id: number; room_id: number; period: string }>(
    `select distinct on (room_id, period) id, room_id, period from proofs
     where room_id = any($1) and status = 'baru' order by room_id, period, created_at`,
    [roomIds],
  )
  const paid = new Map(payments.rows.map((p) => [`${p.tenancy_id}:${p.period.slice(0, 7)}`, p]))
  const pending = new Map(proofs.rows.map((p) => [`${p.room_id}:${p.period.slice(0, 7)}`, p.id]))

  for (const t of tenancies) {
    const last = lastBilledPeriod(terms(t))
    let until: Period
    if (last === null) {
      const paidPeriods = payments.rows.filter((p) => p.tenancy_id === t.id).map((p) => p.period.slice(0, 7))
      until = latestPeriod(addMonths(current, 1), ...paidPeriods)
    } else {
      until = last ?? ''
    }
    const months = billedPeriods(terms(t), until).map((period): Month => {
      const pay = paid.get(`${t.id}:${period}`)
      const proofId = pending.get(`${t.roomId}:${period}`) ?? null
      return {
        period,
        status: monthStatus(period, current, pay !== undefined, proofId !== null),
        amount: pay?.amount ?? t.monthlyPrice,
        paymentId: pay?.id ?? null,
        proofId,
        paymentProofId: pay?.proof_id ?? null,
      }
    })
    result.set(t.id, months)
  }
  return result
}
