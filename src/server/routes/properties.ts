import { Type } from '@fastify/type-provider-typebox'
import type { App } from '../app.ts'
import { requireRole } from '../auth/session.ts'
import { notFound } from '../lib/errors.ts'
import { DateSchema, errors, Nullable, PeriodSchema, RoomKindSchema } from '../lib/schemas.ts'
import { type Board, computeBoard } from '../services/board.ts'

const PropertySchema = Type.Object({ id: Type.Integer(), slug: Type.String(), name: Type.String() })

const BoardSchema = Type.Object({
  property: PropertySchema,
  period: PeriodSchema,
  currentPeriod: PeriodSchema,
  summary: Type.Object({
    rented: Type.Integer({ description: 'Jumlah kamar yang disewakan' }),
    occupied: Type.Integer({ description: 'Kamar terisi di bulan ini' }),
    vacant: Type.Integer({ description: 'Kamar kosong di bulan ini' }),
    unpaid: Type.Integer({ description: 'Kamar terisi yang belum lunas (termasuk yang menunggu cek bukti)' }),
    collected: Type.Integer({ description: 'Uang masuk bulan ini' }),
    expected: Type.Integer({ description: 'Total tagihan bulan ini' }),
    newProofs: Type.Integer({ description: 'Bukti bayar baru di lokasi ini (semua bulan)' }),
    newProofsTotal: Type.Integer({ description: 'Bukti bayar baru di semua lokasi' }),
  }),
  rooms: Type.Array(
    Type.Object({
      id: Type.Integer(),
      number: Type.Integer(),
      kind: RoomKindSchema,
      label: Nullable(Type.String()),
      basePrice: Type.Integer(),
      status: Type.Union([
        Type.Literal('lunas'),
        Type.Literal('belum'),
        Type.Literal('cek_bukti'),
        Type.Literal('kosong'),
        Type.Literal('tidak_ditagih'),
        Type.Literal('nonsewa'),
      ]),
      tenancyId: Nullable(Type.Integer()),
      tenantName: Nullable(Type.String()),
      amount: Type.Integer(),
      paidOn: Nullable(DateSchema),
      activeTenancyId: Nullable(Type.Integer()),
    }),
  ),
})

const STATUS_LABEL: Record<string, string> = {
  lunas: 'Lunas',
  belum: 'Belum bayar',
  cek_bukti: 'Cek bukti',
  kosong: 'Kosong',
  tidak_ditagih: 'Tidak ditagih',
}

/** Cegah formula injection saat CSV dibuka di Excel/Sheets. */
function csvCell(v: string | number | null): string {
  let s = v === null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function boardsToCsv(boards: Board[]): string {
  const lines = [['Lokasi', 'Kamar', 'Penghuni', 'Status', 'Tagihan', 'Dibayar', 'Tanggal bayar']]
  for (const b of boards) {
    for (const r of b.rooms) {
      if (r.kind !== 'sewa') continue
      lines.push([
        b.property.name,
        String(r.number),
        r.tenantName ?? '',
        STATUS_LABEL[r.status] ?? r.status,
        r.status === 'kosong' || r.status === 'tidak_ditagih' ? '' : String(r.amount),
        r.status === 'lunas' ? String(r.amount) : '0',
        r.paidOn ?? '',
      ])
    }
  }
  return `﻿${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`
}

export async function propertyRoutes(app: App): Promise<void> {
  const { pool } = app

  app.get(
    '/properties',
    {
      onRequest: requireRole('pemilik'),
      schema: {
        tags: ['pemilik'],
        summary: 'Daftar lokasi kos',
        response: { 200: Type.Object({ properties: Type.Array(PropertySchema) }), ...errors },
      },
    },
    async () => {
      const { rows } = await pool.query('select id, slug, name from properties order by id')
      return { properties: rows }
    },
  )

  app.get(
    '/properties/:slug/board',
    {
      onRequest: requireRole('pemilik'),
      schema: {
        tags: ['pemilik'],
        summary: 'Status semua kamar dan ringkasan satu bulan',
        params: Type.Object({ slug: Type.String({ maxLength: 32 }) }),
        querystring: Type.Object({ period: Type.Optional(PeriodSchema) }),
        response: { 200: BoardSchema, ...errors },
      },
    },
    async (req) => {
      const { rows } = await pool.query<{ id: number; slug: string; name: string }>(
        'select id, slug, name from properties where slug = $1',
        [req.params.slug],
      )
      if (!rows[0]) throw notFound('Lokasi')
      const current = app.currentPeriod()
      return computeBoard(pool, rows[0], req.query.period ?? current, current)
    },
  )

  app.get(
    '/reports/monthly',
    {
      onRequest: requireRole('pemilik'),
      schema: {
        tags: ['pemilik'],
        summary: 'Rekap bulanan semua lokasi (JSON, atau CSV dengan format=csv)',
        querystring: Type.Object({
          period: Type.Optional(PeriodSchema),
          format: Type.Optional(Type.Union([Type.Literal('json'), Type.Literal('csv')])),
        }),
        response: { 200: Type.Object({ period: PeriodSchema, boards: Type.Array(BoardSchema) }), ...errors },
      },
    },
    async (req, reply) => {
      const current = app.currentPeriod()
      const period = req.query.period ?? current
      const props = await pool.query<{ id: number; slug: string; name: string }>(
        'select id, slug, name from properties order by id',
      )
      const boards: Board[] = []
      for (const p of props.rows) boards.push(await computeBoard(pool, p, period, current))
      if (req.query.format === 'csv') {
        return reply
          .type('text/csv; charset=utf-8')
          .header('Content-Disposition', `attachment; filename="rekap-kos-${period}.csv"`)
          .serializer((x: unknown) => x as string)
          .send(boardsToCsv(boards) as never)
      }
      return { period, boards }
    },
  )
}
