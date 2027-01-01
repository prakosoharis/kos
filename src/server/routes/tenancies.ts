import { type Static, Type } from '@fastify/type-provider-typebox'
import type { App } from '../app.ts'
import { requireRole } from '../auth/session.ts'
import type { PoolClient, Queryable } from '../db/pool.ts'
import { withTx } from '../db/pool.ts'
import {
  addMonths,
  defaultBillingStart,
  isBilled,
  isValidPeriod,
  isValidYmd,
  type Period,
  periodOf,
  type Ymd,
} from '../domain/billing.ts'
import { normalizePhone } from '../domain/phone.ts'
import { audit } from '../lib/audit.ts'
import { conflict, invalid, isPgError, notFound, PG_UNIQUE_VIOLATION } from '../lib/errors.ts'
import {
  DateSchema,
  errors,
  IdParams,
  MoneySchema,
  MonthSchema,
  Nullable,
  PaymentSchema,
  PeriodSchema,
  TenancySchema,
} from '../lib/schemas.ts'
import {
  getTenancy,
  loadMonths,
  PAYMENT_COLS,
  type PaymentRow,
  TENANCY_COLS,
  type Tenancy,
  type TenancyRow,
  terms,
  toDbPeriod,
  toPayment,
  toTenancy,
} from '../services/ledger.ts'

export const TenancyInput = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 100 }),
  phone: Type.String({ minLength: 1, maxLength: 30 }),
  moveIn: DateSchema,
  plannedMoveOut: Type.Optional(Nullable(DateSchema)),
  monthlyPrice: Type.Optional(MoneySchema),
  billingStart: Type.Optional(PeriodSchema),
})

const TenancyWithMonths = Type.Object({ tenancy: TenancySchema, months: Type.Array(MonthSchema) })

const IdempotencyHeaders = Type.Object({
  'idempotency-key': Type.Optional(Type.String({ format: 'uuid' })),
})

interface TenancyFields {
  name: string
  phone: string
  moveIn: Ymd
  plannedMoveOut: Ymd | null
  monthlyPrice: number
  billingStart: Period
}

/** Validasi gabungan yang tidak bisa dinyatakan di JSON schema. Melempar 422 dengan pesan yang jelas. */
export function checkTenancyFields(f: TenancyFields, today: Ymd): TenancyFields {
  const name = f.name.trim().replace(/\s+/g, ' ')
  if (!name) throw invalid('Nama penghuni wajib diisi.')
  const phone = normalizePhone(f.phone)
  if (!phone) throw invalid('Nomor WhatsApp tidak valid. Contoh: 0812 3456 7890.')
  if (!isValidYmd(f.moveIn)) throw invalid('Tanggal masuk tidak valid.')
  const todayP = periodOf(today)
  if (periodOf(f.moveIn) < addMonths(todayP, -240) || periodOf(f.moveIn) > addMonths(todayP, 12)) {
    throw invalid('Tanggal masuk terlalu jauh dari hari ini.')
  }
  if (f.plannedMoveOut !== null) {
    if (!isValidYmd(f.plannedMoveOut)) throw invalid('Rencana tanggal keluar tidak valid.')
    if (f.plannedMoveOut < f.moveIn) throw invalid('Rencana keluar tidak boleh sebelum tanggal masuk.')
  }
  if (!isValidPeriod(f.billingStart) || f.billingStart < periodOf(f.moveIn)) {
    throw invalid('"Tagihan mulai" tidak boleh sebelum bulan masuk.')
  }
  if (f.billingStart > addMonths(todayP, 12)) throw invalid('"Tagihan mulai" terlalu jauh ke depan.')
  return { ...f, name, phone }
}

/** Pembayaran aktif harus selalu berada di bulan yang ditagih; kalau tidak, perubahan ditolak. */
async function assertPaymentsWithinTerms(db: Queryable, t: Tenancy): Promise<void> {
  const { rows } = await db.query<{ period: string }>(
    'select period from payments where tenancy_id = $1 and voided_at is null',
    [t.id],
  )
  const outside = rows.map((r) => r.period.slice(0, 7)).filter((p) => !isBilled(terms(t), p))
  if (outside.length > 0) {
    throw conflict(
      'PEMBAYARAN_DI_LUAR_MASA_SEWA',
      `Ada pembayaran untuk bulan ${outside.join(', ')} yang jadi di luar masa sewa. Batalkan pembayaran itu dulu.`,
    )
  }
}

async function lockTenancy(client: PoolClient, id: number): Promise<Tenancy> {
  const t = await getTenancy(client, id, true)
  if (!t || t.cancelledAt) throw notFound('Penghuni')
  return t
}

export async function tenancyRoutes(app: App): Promise<void> {
  const { pool } = app
  const owner = requireRole('pemilik')

  const respondWithMonths = async (t: Tenancy) => {
    const months = await loadMonths(pool, [t], app.currentPeriod())
    return { tenancy: t, months: months.get(t.id) ?? [] }
  }

  app.post(
    '/rooms/:id/tenancies',
    {
      onRequest: owner,
      schema: {
        tags: ['pemilik'],
        summary: 'Isi penghuni baru di kamar kosong',
        params: IdParams,
        body: TenancyInput,
        response: { 201: TenancyWithMonths, ...errors },
      },
    },
    async (req, reply) => {
      const user = req.session!.user
      const today = app.today()
      const room = await pool.query<{ kind: string; base_price: number }>(
        'select kind, base_price from rooms where id = $1',
        [req.params.id],
      )
      if (!room.rows[0]) throw notFound('Kamar')
      if (room.rows[0].kind !== 'sewa') throw invalid('Kamar ini tidak disewakan.')
      const b = req.body
      const f = checkTenancyFields(
        {
          name: b.name,
          phone: b.phone,
          moveIn: b.moveIn,
          plannedMoveOut: b.plannedMoveOut ?? null,
          monthlyPrice: b.monthlyPrice ?? room.rows[0].base_price,
          billingStart: b.billingStart ?? defaultBillingStart(b.moveIn, today),
        },
        today,
      )
      const t = await withTx(pool, async (c) => {
        try {
          const { rows } = await c.query<TenancyRow>(
            `insert into tenancies as t (room_id, name, phone, move_in, planned_move_out, billing_start, monthly_price, created_by)
             values ($1, $2, $3, $4, $5, $6, $7, $8) returning ${TENANCY_COLS}`,
            [
              req.params.id,
              f.name,
              f.phone,
              f.moveIn,
              f.plannedMoveOut,
              toDbPeriod(f.billingStart),
              f.monthlyPrice,
              user.id,
            ],
          )
          const created = toTenancy(rows[0]!)
          await audit(c, user.id, 'tenancy.create', 'tenancy', created.id, { roomId: req.params.id })
          return created
        } catch (e) {
          if (isPgError(e, PG_UNIQUE_VIOLATION, 'tenancies_one_active_per_room')) {
            throw conflict('KAMAR_TERISI', 'Kamar ini masih ada penghuninya.')
          }
          throw e
        }
      })
      return reply.code(201).send(await respondWithMonths(t))
    },
  )

  app.patch(
    '/tenancies/:id',
    {
      onRequest: owner,
      schema: {
        tags: ['pemilik'],
        summary: 'Ubah data penghuni',
        params: IdParams,
        body: Type.Partial(TenancyInput, { minProperties: 1 }),
        response: { 200: TenancyWithMonths, ...errors },
      },
    },
    async (req) => {
      const user = req.session!.user
      const t = await withTx(pool, async (c) => {
        const before = await lockTenancy(c, req.params.id)
        const b = req.body
        const f = checkTenancyFields(
          {
            name: b.name ?? before.name,
            phone: b.phone ?? before.phone,
            moveIn: b.moveIn ?? before.moveIn,
            plannedMoveOut: b.plannedMoveOut === undefined ? before.plannedMoveOut : b.plannedMoveOut,
            monthlyPrice: b.monthlyPrice ?? before.monthlyPrice,
            billingStart: b.billingStart ?? before.billingStart,
          },
          app.today(),
        )
        if (before.movedOut !== null && before.movedOut < f.moveIn) {
          throw invalid('Tanggal masuk tidak boleh setelah tanggal keluar.')
        }
        const { rows } = await c.query<TenancyRow>(
          `update tenancies t set name = $2, phone = $3, move_in = $4, planned_move_out = $5, billing_start = $6,
             monthly_price = $7, updated_by = $8, updated_at = now()
           where id = $1 returning ${TENANCY_COLS}`,
          [
            before.id,
            f.name,
            f.phone,
            f.moveIn,
            f.plannedMoveOut,
            toDbPeriod(f.billingStart),
            f.monthlyPrice,
            user.id,
          ],
        )
        const after = toTenancy(rows[0]!)
        await assertPaymentsWithinTerms(c, after)
        const changed = Object.keys(b).filter(
          (k) => before[k as keyof Tenancy] !== after[k as keyof Tenancy],
        ) as (keyof Tenancy)[]
        await audit(c, user.id, 'tenancy.update', 'tenancy', after.id, {
          before: Object.fromEntries(changed.map((k) => [k, before[k]])),
          after: Object.fromEntries(changed.map((k) => [k, after[k]])),
        })
        return after
      })
      return respondWithMonths(t)
    },
  )

  app.post(
    '/tenancies/:id/checkout',
    {
      onRequest: owner,
      schema: {
        tags: ['pemilik'],
        summary: 'Penghuni keluar; kamar jadi kosong',
        params: IdParams,
        body: Type.Object({ movedOut: Type.Optional(DateSchema) }),
        response: { 200: TenancyWithMonths, ...errors },
      },
    },
    async (req) => {
      const user = req.session!.user
      const today = app.today()
      const movedOut = req.body.movedOut ?? today
      if (!isValidYmd(movedOut)) throw invalid('Tanggal keluar tidak valid.')
      if (movedOut > today) throw invalid('Tanggal keluar tidak boleh di masa depan.')
      const t = await withTx(pool, async (c) => {
        const before = await lockTenancy(c, req.params.id)
        if (before.movedOut !== null) throw conflict('SUDAH_KELUAR', 'Penghuni ini sudah tercatat keluar.')
        if (movedOut < before.moveIn) throw invalid('Tanggal keluar tidak boleh sebelum tanggal masuk.')
        const { rows } = await c.query<TenancyRow>(
          `update tenancies t set moved_out = $2, updated_by = $3, updated_at = now() where id = $1
           returning ${TENANCY_COLS}`,
          [before.id, movedOut, user.id],
        )
        const after = toTenancy(rows[0]!)
        await assertPaymentsWithinTerms(c, after)
        await audit(c, user.id, 'tenancy.checkout', 'tenancy', after.id, { movedOut })
        return after
      })
      return respondWithMonths(t)
    },
  )

  app.post(
    '/tenancies/:id/reopen',
    {
      onRequest: owner,
      schema: {
        tags: ['pemilik'],
        summary: 'Batalkan keluar; penghuni aktif lagi',
        params: IdParams,
        response: { 200: TenancyWithMonths, ...errors },
      },
    },
    async (req) => {
      const user = req.session!.user
      const t = await withTx(pool, async (c) => {
        const before = await lockTenancy(c, req.params.id)
        if (before.movedOut === null) throw conflict('MASIH_AKTIF', 'Penghuni ini masih tercatat tinggal.')
        try {
          const { rows } = await c.query<TenancyRow>(
            `update tenancies t set moved_out = null, updated_by = $2, updated_at = now() where id = $1
             returning ${TENANCY_COLS}`,
            [before.id, user.id],
          )
          await audit(c, user.id, 'tenancy.reopen', 'tenancy', before.id, { movedOut: before.movedOut })
          return toTenancy(rows[0]!)
        } catch (e) {
          if (isPgError(e, PG_UNIQUE_VIOLATION, 'tenancies_one_active_per_room')) {
            throw conflict('KAMAR_TERISI', 'Kamar ini sudah diisi penghuni lain.')
          }
          throw e
        }
      })
      return respondWithMonths(t)
    },
  )

  app.post(
    '/tenancies/:id/cancel',
    {
      onRequest: owner,
      schema: {
        tags: ['pemilik'],
        summary: 'Batalkan pengisian penghuni yang salah (hanya kalau belum ada pembayaran)',
        params: IdParams,
        response: { 200: Type.Object({ tenancy: TenancySchema }), ...errors },
      },
    },
    async (req) => {
      const user = req.session!.user
      const t = await withTx(pool, async (c) => {
        const before = await lockTenancy(c, req.params.id)
        const paid = await c.query(
          'select 1 from payments where tenancy_id = $1 and voided_at is null limit 1',
          [before.id],
        )
        if (paid.rowCount) {
          throw conflict(
            'ADA_PEMBAYARAN',
            'Penghuni ini sudah punya catatan pembayaran. Batalkan pembayarannya dulu.',
          )
        }
        const { rows } = await c.query<TenancyRow>(
          `update tenancies t set cancelled_at = now(), cancelled_by = $2 where id = $1 returning ${TENANCY_COLS}`,
          [before.id, user.id],
        )
        await audit(c, user.id, 'tenancy.cancel', 'tenancy', before.id)
        return toTenancy(rows[0]!)
      })
      return { tenancy: t }
    },
  )

  app.post(
    '/tenancies/:id/payments',
    {
      onRequest: owner,
      schema: {
        tags: ['pemilik'],
        summary: 'Tandai lunas satu bulan',
        params: IdParams,
        headers: IdempotencyHeaders,
        body: Type.Object({
          period: PeriodSchema,
          amount: Type.Optional(Type.Integer({ minimum: 1, maximum: 100_000_000 })),
          paidOn: Type.Optional(Nullable(DateSchema)),
        }),
        response: {
          200: Type.Object({ payment: PaymentSchema }),
          201: Type.Object({ payment: PaymentSchema }),
          ...errors,
        },
      },
    },
    async (req, reply) => {
      const user = req.session!.user
      const key = req.headers['idempotency-key'] ?? null
      const { period } = req.body
      const paidOn = req.body.paidOn ?? null
      if (paidOn !== null && (!isValidYmd(paidOn) || paidOn > app.today())) {
        throw invalid('Tanggal bayar tidak valid.')
      }

      const replay = async (): Promise<{ payment: ReturnType<typeof toPayment> } | null> => {
        if (!key) return null
        const { rows } = await pool.query<PaymentRow>(
          `select ${PAYMENT_COLS} from payments p where p.idempotency_key = $1`,
          [key],
        )
        if (!rows[0]) return null
        if (rows[0].tenancy_id !== req.params.id || rows[0].period.slice(0, 7) !== period) {
          throw invalid('Permintaan ini bentrok dengan permintaan sebelumnya. Muat ulang halaman.')
        }
        return { payment: toPayment(rows[0]) }
      }

      const previous = await replay()
      if (previous) return reply.code(200).send(previous)

      try {
        const payment = await withTx(pool, async (c) => {
          const t = await lockTenancy(c, req.params.id)
          if (!isBilled(terms(t), period)) throw invalid('Bulan ini di luar masa sewa penghuni.')
          if (period > addMonths(app.currentPeriod(), 12)) throw invalid('Bulan ini terlalu jauh ke depan.')
          const amount = req.body.amount ?? t.monthlyPrice
          if (amount <= 0) throw invalid('Jumlah pembayaran wajib diisi.')
          const { rows } = await c.query<PaymentRow>(
            `insert into payments as p (tenancy_id, period, amount, paid_on, idempotency_key, recorded_by)
             values ($1, $2, $3, $4, $5, $6) returning ${PAYMENT_COLS}`,
            [t.id, toDbPeriod(period), amount, paidOn, key, user.id],
          )
          const p = toPayment(rows[0]!)
          await audit(c, user.id, 'payment.create', 'payment', p.id, { tenancyId: t.id, period, amount })
          return p
        })
        return reply.code(201).send({ payment })
      } catch (e) {
        if (isPgError(e, PG_UNIQUE_VIOLATION, 'payments_idempotency_key_key')) {
          const again = await replay()
          if (again) return reply.code(200).send(again)
        }
        if (isPgError(e, PG_UNIQUE_VIOLATION, 'payments_one_active')) {
          throw conflict('SUDAH_LUNAS', 'Bulan ini sudah tercatat lunas.')
        }
        throw e
      }
    },
  )
}

export type TenancyInputT = Static<typeof TenancyInput>
