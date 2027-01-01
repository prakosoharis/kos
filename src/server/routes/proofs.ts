import { createReadStream } from 'node:fs'
import { access } from 'node:fs/promises'
import { Type } from '@fastify/type-provider-typebox'
import type { App } from '../app.ts'
import { requireRole } from '../auth/session.ts'
import { type PoolClient, withTx } from '../db/pool.ts'
import { isBilled } from '../domain/billing.ts'
import { audit } from '../lib/audit.ts'
import { conflict, isPgError, notFound, PG_UNIQUE_VIOLATION } from '../lib/errors.ts'
import { formatRupiah, namesSimilar } from '../lib/format.ts'
import { DateSchema, errors, IdParams, Nullable, PaymentSchema, PeriodSchema } from '../lib/schemas.ts'
import {
  PAYMENT_COLS,
  type PaymentRow,
  TENANCY_COLS,
  type Tenancy,
  type TenancyRow,
  terms,
  toPayment,
  toTenancy,
} from '../services/ledger.ts'
import { proofPath } from '../services/uploads.ts'

type ProofStatus = 'baru' | 'diterima' | 'ditolak'
const StatusSchema = Type.Union([Type.Literal('baru'), Type.Literal('diterima'), Type.Literal('ditolak')])

const ProofSchema = Type.Object({
  id: Type.Integer(),
  status: StatusSchema,
  submittedName: Type.String(),
  period: PeriodSchema,
  amount: Type.Integer(),
  paidOn: DateSchema,
  createdAt: Type.String(),
  reviewedAt: Nullable(Type.String()),
})

const ProofListItem = Type.Object({
  ...ProofSchema.properties,
  room: Type.Object({
    id: Type.Integer(),
    number: Type.Integer(),
    property: Type.Object({ slug: Type.String(), name: Type.String() }),
  }),
  tenant: Nullable(
    Type.Object({ tenancyId: Type.Integer(), name: Type.String(), monthlyPrice: Type.Integer() }),
  ),
  paymentId: Nullable(Type.Integer()),
  warnings: Type.Array(Type.Object({ code: Type.String(), message: Type.String() })),
})

interface ProofRow {
  id: number
  room_id: number
  status: ProofStatus
  submitted_name: string
  period: string
  amount: number
  paid_on: string
  file_key: string
  created_at: Date
  reviewed_at: Date | null
}

const PROOF_COLS = `pf.id, pf.room_id, pf.status, pf.submitted_name, pf.period, pf.amount, pf.paid_on, pf.file_key,
  pf.created_at, pf.reviewed_at`

const toProof = (r: ProofRow) => ({
  id: r.id,
  status: r.status,
  submittedName: r.submitted_name,
  period: r.period.slice(0, 7),
  amount: r.amount,
  paidOn: r.paid_on,
  createdAt: r.created_at.toISOString(),
  reviewedAt: r.reviewed_at?.toISOString() ?? null,
})

/** Peringatan untuk pemilik sebelum menyetujui bukti. */
export function proofWarnings(
  proof: { submittedName: string; period: string; amount: number },
  tenant: Tenancy | null,
  alreadyPaid: boolean,
): { code: string; message: string }[] {
  if (!tenant) {
    return [
      {
        code: 'KAMAR_KOSONG',
        message: 'Kamar ini sedang kosong. Isi data penghuni dulu sebelum menyetujui bukti ini.',
      },
    ]
  }
  const w: { code: string; message: string }[] = []
  if (alreadyPaid) w.push({ code: 'SUDAH_LUNAS', message: 'Bulan ini sudah lunas. Mungkin bukti ini dobel.' })
  if (!isBilled(terms(tenant), proof.period)) {
    w.push({ code: 'DI_LUAR_MASA_SEWA', message: `Bulan ini di luar masa sewa ${tenant.name}.` })
  }
  if (proof.amount !== tenant.monthlyPrice) {
    w.push({
      code: 'JUMLAH_BEDA',
      message: `Jumlah ${formatRupiah(proof.amount)} berbeda dari harga sewa ${formatRupiah(tenant.monthlyPrice)}.`,
    })
  }
  if (!namesSimilar(proof.submittedName, tenant.name)) {
    w.push({ code: 'NAMA_BEDA', message: `Nama pengirim berbeda dengan nama penghuni (${tenant.name}).` })
  }
  return w
}

async function lockProof(c: PoolClient, id: number): Promise<ProofRow> {
  const { rows } = await c.query<ProofRow>(
    `select ${PROOF_COLS} from proofs pf where pf.id = $1 for update`,
    [id],
  )
  if (!rows[0]) throw notFound('Bukti')
  return rows[0]
}

export async function proofRoutes(app: App): Promise<void> {
  const { pool, config } = app
  const owner = requireRole('pemilik')

  app.get(
    '/proofs',
    {
      onRequest: owner,
      schema: {
        tags: ['pemilik'],
        summary: 'Daftar bukti bayar beserta peringatannya',
        querystring: Type.Object({ status: Type.Optional(StatusSchema) }),
        response: { 200: Type.Object({ proofs: Type.Array(ProofListItem) }), ...errors },
      },
    },
    async (req) => {
      const status = req.query.status ?? 'baru'
      const { rows } = await pool.query<ProofRow & { number: number; slug: string; pname: string }>(
        `select ${PROOF_COLS}, r.number, p.slug, p.name as pname
         from proofs pf join rooms r on r.id = pf.room_id join properties p on p.id = r.property_id
         where pf.status = $1
         order by ${status === 'baru' ? 'pf.created_at asc' : 'pf.reviewed_at desc'} limit 200`,
        [status],
      )
      const roomIds = [...new Set(rows.map((r) => r.room_id))]
      const tenancies = (
        await pool.query<TenancyRow>(
          `select ${TENANCY_COLS} from tenancies t
           where t.room_id = any($1) and t.moved_out is null and t.cancelled_at is null`,
          [roomIds],
        )
      ).rows.map(toTenancy)
      const payments = await pool.query<{
        id: number
        tenancy_id: number
        period: string
        proof_id: number | null
      }>(
        `select id, tenancy_id, period, proof_id from payments where tenancy_id = any($1) and voided_at is null
         union select id, tenancy_id, period, proof_id from payments where proof_id = any($2) and voided_at is null`,
        [tenancies.map((t) => t.id), rows.map((r) => r.id)],
      )
      return {
        proofs: rows.map((r) => {
          const proof = toProof(r)
          const tenant = tenancies.find((t) => t.roomId === r.room_id) ?? null
          const ownPayment = payments.rows.find((p) => p.proof_id === r.id)
          const alreadyPaid =
            !!tenant &&
            payments.rows.some((p) => p.tenancy_id === tenant.id && p.period.startsWith(proof.period))
          return {
            ...proof,
            room: { id: r.room_id, number: r.number, property: { slug: r.slug, name: r.pname } },
            tenant: tenant && { tenancyId: tenant.id, name: tenant.name, monthlyPrice: tenant.monthlyPrice },
            paymentId: ownPayment?.id ?? null,
            warnings: r.status === 'baru' ? proofWarnings(proof, tenant, alreadyPaid) : [],
          }
        }),
      }
    },
  )

  app.get(
    '/proofs/:id/image',
    {
      onRequest: owner,
      schema: { tags: ['pemilik'], summary: 'Foto bukti bayar (JPEG)', params: IdParams },
    },
    async (req, reply) => {
      const { rows } = await pool.query<{ file_key: string }>('select file_key from proofs where id = $1', [
        req.params.id,
      ])
      if (!rows[0]) throw notFound('Bukti')
      const path = proofPath(config.uploadDir, rows[0].file_key)
      try {
        await access(path)
      } catch {
        throw notFound('Foto bukti')
      }
      return reply
        .type('image/jpeg')
        .header('Cache-Control', 'private, no-store')
        .header('Content-Disposition', 'inline')
        .send(createReadStream(path))
    },
  )

  const reviewSchema = (summary: string, withBody = false) => ({
    tags: ['pemilik'],
    summary,
    params: IdParams,
    ...(withBody
      ? { body: Type.Object({ amount: Type.Optional(Type.Integer({ minimum: 1, maximum: 100_000_000 })) }) }
      : {}),
    response: { 200: Type.Object({ proof: ProofSchema, payment: Nullable(PaymentSchema) }), ...errors },
  })

  app.post(
    '/proofs/:id/accept',
    { onRequest: owner, schema: reviewSchema('Setujui bukti dan catat lunas dalam satu transaksi', true) },
    async (req) => {
      const user = req.session!.user
      const amountOverride = (req.body as { amount?: number } | undefined)?.amount
      return withTx(pool, async (c) => {
        const proof = await lockProof(c, req.params.id)
        if (proof.status !== 'baru') throw conflict('SUDAH_DITINJAU', 'Bukti ini sudah ditinjau.')
        const t = await c.query<TenancyRow>(
          `select ${TENANCY_COLS} from tenancies t
           where t.room_id = $1 and t.moved_out is null and t.cancelled_at is null for update`,
          [proof.room_id],
        )
        if (!t.rows[0]) {
          throw conflict(
            'KAMAR_KOSONG',
            'Kamar ini sedang kosong. Isi data penghuni dulu sebelum menyetujui.',
          )
        }
        const tenant = toTenancy(t.rows[0])
        if (!isBilled(terms(tenant), proof.period.slice(0, 7))) {
          throw conflict('DI_LUAR_MASA_SEWA', `Bulan ini di luar masa sewa ${tenant.name}.`)
        }
        let payment: PaymentRow
        try {
          const ins = await c.query<PaymentRow>(
            `insert into payments as p (tenancy_id, period, amount, paid_on, proof_id, recorded_by)
             values ($1, $2, $3, $4, $5, $6) returning ${PAYMENT_COLS}`,
            [tenant.id, proof.period, amountOverride ?? proof.amount, proof.paid_on, proof.id, user.id],
          )
          payment = ins.rows[0]!
        } catch (e) {
          if (isPgError(e, PG_UNIQUE_VIOLATION, 'payments_one_active')) {
            throw conflict('SUDAH_LUNAS', 'Bulan ini sudah lunas. Tolak bukti ini kalau dobel.')
          }
          throw e
        }
        const updated = await c.query<ProofRow>(
          `update proofs pf set status = 'diterima', reviewed_by = $2, reviewed_at = now() where id = $1
           returning ${PROOF_COLS}`,
          [proof.id, user.id],
        )
        await audit(c, user.id, 'proof.accept', 'proof', proof.id, {
          paymentId: payment.id,
          tenancyId: tenant.id,
        })
        return { proof: toProof(updated.rows[0]!), payment: toPayment(payment) }
      })
    },
  )

  app.post(
    '/proofs/:id/reject',
    { onRequest: owner, schema: reviewSchema('Tolak bukti (tidak dihapus)') },
    async (req) => {
      const user = req.session!.user
      return withTx(pool, async (c) => {
        const proof = await lockProof(c, req.params.id)
        if (proof.status !== 'baru') throw conflict('SUDAH_DITINJAU', 'Bukti ini sudah ditinjau.')
        const updated = await c.query<ProofRow>(
          `update proofs pf set status = 'ditolak', reviewed_by = $2, reviewed_at = now() where id = $1
           returning ${PROOF_COLS}`,
          [proof.id, user.id],
        )
        await audit(c, user.id, 'proof.reject', 'proof', proof.id)
        return { proof: toProof(updated.rows[0]!), payment: null }
      })
    },
  )

  app.post(
    '/proofs/:id/reset',
    {
      onRequest: owner,
      schema: reviewSchema(
        'Kembalikan bukti ke status baru; kalau tadinya disetujui, pembayarannya dibatalkan',
      ),
    },
    async (req) => {
      const user = req.session!.user
      return withTx(pool, async (c) => {
        const proof = await lockProof(c, req.params.id)
        if (proof.status === 'baru') throw conflict('BELUM_DITINJAU', 'Bukti ini belum ditinjau.')
        let voided: PaymentRow | null = null
        if (proof.status === 'diterima') {
          const v = await c.query<PaymentRow>(
            `update payments p set voided_at = now(), voided_by = $2 where proof_id = $1 and voided_at is null
             returning ${PAYMENT_COLS}`,
            [proof.id, user.id],
          )
          voided = v.rows[0] ?? null
        }
        const updated = await c.query<ProofRow>(
          `update proofs pf set status = 'baru', reviewed_by = null, reviewed_at = null where id = $1
           returning ${PROOF_COLS}`,
          [proof.id],
        )
        await audit(c, user.id, 'proof.reset', 'proof', proof.id, {
          from: proof.status,
          voidedPaymentId: voided?.id ?? null,
        })
        return { proof: toProof(updated.rows[0]!), payment: voided && toPayment(voided) }
      })
    },
  )
}
