import { Type } from '@fastify/type-provider-typebox'
import type { App } from '../app.ts'
import { requireRole } from '../auth/session.ts'
import { notFound } from '../lib/errors.ts'
import {
  errors,
  IdParams,
  MonthSchema,
  Nullable,
  PeriodSchema,
  RoomKindSchema,
  TenancySchema,
} from '../lib/schemas.ts'
import { loadMonths, TENANCY_COLS, type TenancyRow, toTenancy } from '../services/ledger.ts'

export const RoomSchema = Type.Object({
  id: Type.Integer(),
  number: Type.Integer(),
  kind: RoomKindSchema,
  label: Nullable(Type.String()),
  basePrice: Type.Integer(),
  property: Type.Object({ slug: Type.String(), name: Type.String() }),
})

const TenancyBlock = Type.Object({
  tenancy: TenancySchema,
  months: Type.Array(MonthSchema),
  unpaidPeriods: Type.Array(PeriodSchema),
  unpaidTotal: Type.Integer(),
})

export async function roomRoutes(app: App): Promise<void> {
  const { pool } = app

  app.get(
    '/rooms/:id',
    {
      onRequest: requireRole('pemilik'),
      schema: {
        tags: ['pemilik'],
        summary: 'Detail kamar: penghuni sekarang, status per bulan, riwayat penghuni, bukti baru',
        params: IdParams,
        response: {
          200: Type.Object({
            room: RoomSchema,
            current: Nullable(TenancyBlock),
            history: Type.Array(TenancyBlock),
            pendingProofs: Type.Array(
              Type.Object({
                id: Type.Integer(),
                period: PeriodSchema,
                amount: Type.Integer(),
                submittedName: Type.String(),
                createdAt: Type.String(),
              }),
            ),
          }),
          ...errors,
        },
      },
    },
    async (req) => {
      const room = await pool.query<{
        id: number
        number: number
        kind: 'sewa' | 'penjaga' | 'fasilitas'
        label: string | null
        base_price: number
        slug: string
        name: string
      }>(
        `select r.id, r.number, r.kind, r.label, r.base_price, p.slug, p.name
         from rooms r join properties p on p.id = r.property_id where r.id = $1`,
        [req.params.id],
      )
      const r = room.rows[0]
      if (!r) throw notFound('Kamar')
      const tenancies = (
        await pool.query<TenancyRow>(
          `select ${TENANCY_COLS} from tenancies t where t.room_id = $1 and t.cancelled_at is null
           order by t.moved_out desc nulls first, t.move_in desc`,
          [r.id],
        )
      ).rows.map(toTenancy)
      const current = app.currentPeriod()
      const months = await loadMonths(pool, tenancies, current)
      const blocks = tenancies.map((t) => {
        const m = months.get(t.id) ?? []
        const unpaid = m.filter((x) => x.status === 'belum_bayar' || x.status === 'cek_bukti')
        return {
          tenancy: t,
          months: m,
          unpaidPeriods: unpaid.map((x) => x.period),
          unpaidTotal: unpaid.reduce((s, x) => s + x.amount, 0),
        }
      })
      const proofs = await pool.query<{
        id: number
        period: string
        amount: number
        submitted_name: string
        created_at: Date
      }>(
        `select id, period, amount, submitted_name, created_at from proofs
         where room_id = $1 and status = 'baru' order by created_at`,
        [r.id],
      )
      return {
        room: {
          id: r.id,
          number: r.number,
          kind: r.kind,
          label: r.label,
          basePrice: r.base_price,
          property: { slug: r.slug, name: r.name },
        },
        current: blocks.find((b) => b.tenancy.movedOut === null) ?? null,
        history: blocks.filter((b) => b.tenancy.movedOut !== null),
        pendingProofs: proofs.rows.map((p) => ({
          id: p.id,
          period: p.period.slice(0, 7),
          amount: p.amount,
          submittedName: p.submitted_name,
          createdAt: p.created_at.toISOString(),
        })),
      }
    },
  )
}
