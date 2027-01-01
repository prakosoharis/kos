import { Type } from '@fastify/type-provider-typebox'
import type { App } from '../app.ts'
import { requireRole } from '../auth/session.ts'
import { withTx } from '../db/pool.ts'
import { audit } from '../lib/audit.ts'
import { conflict, isPgError, notFound, PG_UNIQUE_VIOLATION } from '../lib/errors.ts'
import { errors, IdParams, PaymentSchema } from '../lib/schemas.ts'
import { PAYMENT_COLS, type PaymentRow, toPayment } from '../services/ledger.ts'

export async function paymentRoutes(app: App): Promise<void> {
  const { pool } = app
  const schema = (summary: string) => ({
    tags: ['pemilik'],
    summary,
    params: IdParams,
    response: { 200: Type.Object({ payment: PaymentSchema }), ...errors },
  })

  app.post(
    '/payments/:id/void',
    { onRequest: requireRole('pemilik'), schema: schema('Batalkan pembayaran (tidak dihapus)') },
    async (req) => {
      const user = req.session!.user
      const payment = await withTx(pool, async (c) => {
        const { rows } = await c.query<PaymentRow>(
          `select ${PAYMENT_COLS} from payments p where p.id = $1 for update`,
          [req.params.id],
        )
        const before = rows[0]
        if (!before) throw notFound('Pembayaran')
        if (before.voided_at) return toPayment(before)
        const updated = await c.query<PaymentRow>(
          `update payments p set voided_at = now(), voided_by = $2 where id = $1 returning ${PAYMENT_COLS}`,
          [before.id, user.id],
        )
        // Pembayaran dari bukti: buktinya kembali menunggu dicek supaya tidak "diterima" tanpa pembayaran.
        if (before.proof_id) {
          await c.query(
            `update proofs set status = 'baru', reviewed_by = null, reviewed_at = null
             where id = $1 and status = 'diterima'`,
            [before.proof_id],
          )
        }
        await audit(c, user.id, 'payment.void', 'payment', before.id, { proofId: before.proof_id })
        return toPayment(updated.rows[0]!)
      })
      return { payment }
    },
  )

  app.post(
    '/payments/:id/restore',
    { onRequest: requireRole('pemilik'), schema: schema('Kembalikan pembayaran yang dibatalkan') },
    async (req) => {
      const user = req.session!.user
      const payment = await withTx(pool, async (c) => {
        const { rows } = await c.query<PaymentRow & { cancelled_at: Date | null }>(
          `select ${PAYMENT_COLS}, t.cancelled_at from payments p join tenancies t on t.id = p.tenancy_id
           where p.id = $1 for update of p`,
          [req.params.id],
        )
        const before = rows[0]
        if (!before || before.cancelled_at) throw notFound('Pembayaran')
        if (!before.voided_at) return toPayment(before)
        if (before.proof_id) {
          const proof = await c.query<{ status: string }>(
            'select status from proofs where id = $1 for update',
            [before.proof_id],
          )
          if (proof.rows[0]?.status !== 'baru') {
            throw conflict('BUKTI_SUDAH_DITINJAU', 'Bukti untuk pembayaran ini sudah ditinjau ulang.')
          }
        }
        try {
          const updated = await c.query<PaymentRow>(
            `update payments p set voided_at = null, voided_by = null where id = $1 returning ${PAYMENT_COLS}`,
            [before.id],
          )
          if (before.proof_id) {
            await c.query(
              `update proofs set status = 'diterima', reviewed_by = $2, reviewed_at = now() where id = $1`,
              [before.proof_id, user.id],
            )
          }
          await audit(c, user.id, 'payment.restore', 'payment', before.id)
          return toPayment(updated.rows[0]!)
        } catch (e) {
          if (isPgError(e, PG_UNIQUE_VIOLATION, 'payments_one_active')) {
            throw conflict('SUDAH_LUNAS', 'Bulan ini sudah tercatat lunas dengan pembayaran lain.')
          }
          throw e
        }
      })
      return { payment }
    },
  )
}
