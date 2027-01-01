import { type TSchema, Type } from '@fastify/type-provider-typebox'

export const PeriodSchema = Type.String({ pattern: '^\\d{4}-(0[1-9]|1[0-2])$', examples: ['2027-03'] })
export const DateSchema = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$', examples: ['2027-03-05'] })
export const MoneySchema = Type.Integer({ minimum: 0, maximum: 100_000_000, description: 'Rupiah' })
export const IdParams = Type.Object({ id: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }) })
export const Nullable = <T extends TSchema>(s: T) => Type.Union([s, Type.Null()])

export const ErrorSchema = Type.Object({
  error: Type.Object({ code: Type.String(), message: Type.String() }),
})

export const RoomKindSchema = Type.Union([
  Type.Literal('sewa'),
  Type.Literal('penjaga'),
  Type.Literal('fasilitas'),
])

export const MonthStatusSchema = Type.Union([
  Type.Literal('lunas'),
  Type.Literal('cek_bukti'),
  Type.Literal('belum_bayar'),
  Type.Literal('belum_waktunya'),
])

export const PaymentSchema = Type.Object({
  id: Type.Integer(),
  tenancyId: Type.Integer(),
  period: PeriodSchema,
  amount: Type.Integer(),
  paidOn: Nullable(DateSchema),
  proofId: Nullable(Type.Integer()),
  recordedAt: Type.String(),
  voidedAt: Nullable(Type.String()),
})

export const TenancySchema = Type.Object({
  id: Type.Integer(),
  roomId: Type.Integer(),
  name: Type.String(),
  phone: Type.String(),
  moveIn: DateSchema,
  plannedMoveOut: Nullable(DateSchema),
  movedOut: Nullable(DateSchema),
  billingStart: PeriodSchema,
  monthlyPrice: Type.Integer(),
})

export const MonthSchema = Type.Object({
  period: PeriodSchema,
  status: MonthStatusSchema,
  /** Jumlah yang dibayar (kalau lunas) atau harga per bulan (kalau belum). */
  amount: Type.Integer(),
  paymentId: Nullable(Type.Integer()),
  /** Bukti yang sedang menunggu dicek untuk bulan ini. */
  proofId: Nullable(Type.Integer()),
  /** Bukti yang menjadi dasar pembayaran (kalau lunas lewat bukti). */
  paymentProofId: Nullable(Type.Integer()),
})

/** Respons standar untuk error yang umum, supaya terdokumentasi di OpenAPI. */
export const errors = {
  401: ErrorSchema,
  403: ErrorSchema,
  404: ErrorSchema,
  409: ErrorSchema,
  422: ErrorSchema,
}
