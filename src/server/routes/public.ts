import { createHmac } from 'node:crypto'
import type { MultipartFile } from '@fastify/multipart'
import { Type } from '@fastify/type-provider-typebox'
import type { App } from '../app.ts'
import { SlidingWindow } from '../auth/ratelimit.ts'
import { addMonths, isValidPeriod, isValidYmd } from '../domain/billing.ts'
import { audit } from '../lib/audit.ts'
import { invalid, tooMany } from '../lib/errors.ts'
import { ErrorSchema } from '../lib/schemas.ts'
import { toDbPeriod } from '../services/ledger.ts'
import { deleteProofFile, processImage, saveProofFile } from '../services/uploads.ts'

export interface ProofLimits {
  /** Kiriman per IP. Longgar karena penghuni sering berbagi satu WiFi. */
  perIp: SlidingWindow
  perRoomPerDay: number
  globalPerDay: number
}

export function defaultProofLimits(): ProofLimits {
  return { perIp: new SlidingWindow(20, 60 * 60_000), perRoomPerDay: 6, globalPerDay: 200 }
}

const SUCCESS = { ok: true, message: 'Bukti bayar sudah terkirim. Pemilik kos akan mengeceknya.' } as const
const SuccessSchema = Type.Object({ ok: Type.Boolean(), message: Type.String() })
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function publicRoutes(app: App, opts: { limits: ProofLimits }): Promise<void> {
  const { pool, config } = app
  const { limits } = opts

  app.get(
    '/public/rooms',
    {
      schema: {
        tags: ['publik'],
        summary: 'Lokasi, nomor kamar, dan harga dasar (tanpa status atau nama penghuni)',
        response: {
          200: Type.Object({
            properties: Type.Array(
              Type.Object({
                slug: Type.String(),
                name: Type.String(),
                rooms: Type.Array(Type.Object({ number: Type.Integer(), basePrice: Type.Integer() })),
              }),
            ),
          }),
        },
      },
    },
    async () => {
      const { rows } = await pool.query<{ slug: string; name: string; number: number; base_price: number }>(
        `select p.slug, p.name, r.number, r.base_price from rooms r join properties p on p.id = r.property_id
         where r.kind = 'sewa' order by p.id, r.number`,
      )
      const props = new Map<
        string,
        { slug: string; name: string; rooms: { number: number; basePrice: number }[] }
      >()
      for (const r of rows) {
        const p = props.get(r.slug) ?? { slug: r.slug, name: r.name, rooms: [] }
        p.rooms.push({ number: r.number, basePrice: r.base_price })
        props.set(r.slug, p)
      }
      return { properties: [...props.values()] }
    },
  )

  app.post(
    '/public/proofs',
    {
      schema: {
        tags: ['publik'],
        summary: 'Kirim bukti bayar (multipart/form-data)',
        description:
          'Field: property (slug), room (nomor), name, period (YYYY-MM), amount (rupiah), paidOn (YYYY-MM-DD), photo (file). ' +
          'Header Idempotency-Key (UUID) membuat kiriman ulang tidak menjadi dobel. Respons sama untuk kamar terisi maupun kosong.',
        consumes: ['multipart/form-data'],
        headers: Type.Object({ 'idempotency-key': Type.Optional(Type.String()) }),
        response: {
          200: SuccessSchema,
          201: SuccessSchema,
          413: ErrorSchema,
          422: ErrorSchema,
          429: ErrorSchema,
        },
      },
    },
    async (req, reply) => {
      if (!req.isMultipart()) throw invalid('Kirim formulir beserta fotonya.')
      const keyHeader = req.headers['idempotency-key']
      if (keyHeader !== undefined && !UUID_RE.test(keyHeader))
        throw invalid('Permintaan tidak valid. Muat ulang halaman.')
      const key = keyHeader?.toLowerCase() ?? crypto.randomUUID()

      // Kiriman ulang dengan kunci yang sama (misalnya sinyal putus setelah server menyimpan) dijawab sukses tanpa dobel.
      const existing = await pool.query('select 1 from proofs where idempotency_key = $1', [key])
      if (existing.rowCount) return reply.code(200).send(SUCCESS)

      if (limits.perIp.isLimited(req.ip)) {
        throw tooMany('Terlalu banyak kiriman dari jaringan ini. Coba lagi nanti, atau kirim lewat WhatsApp.')
      }
      limits.perIp.hit(req.ip)

      const fields: Record<string, string> = {}
      let photo: Buffer | null = null
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'photo' || photo) {
            await part.toBuffer()
            continue
          }
          photo = await (part as MultipartFile).toBuffer()
        } else if (typeof part.value === 'string') {
          fields[part.fieldname] = part.value
        }
      }

      const name = (fields.name ?? '').trim().replace(/\s+/g, ' ')
      const roomNumber = Number(fields.room)
      const amount = Number(fields.amount)
      const period = fields.period ?? ''
      const paidOn = fields.paidOn ?? ''
      const current = app.currentPeriod()
      if (!fields.property || !Number.isInteger(roomNumber)) throw invalid('Pilih lokasi dan nomor kamar.')
      if (!name || name.length > 100) throw invalid('Nama wajib diisi.')
      if (!isValidPeriod(period) || period < addMonths(current, -12) || period > addMonths(current, 3)) {
        throw invalid('Pilih bulan yang dibayar.')
      }
      if (!Number.isInteger(amount) || amount < 1 || amount > 100_000_000)
        throw invalid('Jumlah transfer tidak valid.')
      if (!isValidYmd(paidOn) || paidOn > app.today() || paidOn < `${addMonths(current, -13)}-01`) {
        throw invalid('Tanggal transfer tidak valid.')
      }
      if (!photo || photo.length === 0) throw invalid('Foto bukti transfer wajib dilampirkan.')

      const room = await pool.query<{ id: number }>(
        `select r.id from rooms r join properties p on p.id = r.property_id
         where p.slug = $1 and r.number = $2 and r.kind = 'sewa'`,
        [fields.property, roomNumber],
      )
      const roomId = room.rows[0]?.id
      if (!roomId) throw invalid('Nomor kamar tidak ditemukan.')

      const counts = await pool.query<{ room: number; total: number }>(
        `select count(*) filter (where room_id = $1)::int as room, count(*)::int as total
         from proofs where created_at > now() - interval '1 day'`,
        [roomId],
      )
      const c = counts.rows[0]!
      if (c.room >= limits.perRoomPerDay || c.total >= limits.globalPerDay) {
        throw tooMany('Kiriman bukti sedang terlalu banyak. Coba lagi besok, atau kirim lewat WhatsApp.')
      }

      const image = await processImage(photo)
      const file = await saveProofFile(config.uploadDir, image)
      const ipHash = createHmac('sha256', config.appSecret).update(req.ip).digest()
      const inserted = await pool.query<{ id: number }>(
        `insert into proofs (room_id, submitted_name, period, amount, paid_on, file_key, file_sha256, file_bytes,
           submitter_ip_hash, idempotency_key)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (idempotency_key) do nothing returning id`,
        [roomId, name, toDbPeriod(period), amount, paidOn, file.key, file.sha256, file.bytes, ipHash, key],
      )
      if (!inserted.rows[0]) {
        await deleteProofFile(config.uploadDir, file.key)
        return reply.code(200).send(SUCCESS)
      }
      await audit(pool, null, 'proof.submit', 'proof', inserted.rows[0].id, { roomId, period })
      return reply.code(201).send(SUCCESS)
    },
  )
}
