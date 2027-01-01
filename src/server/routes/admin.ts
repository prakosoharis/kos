import { Type } from '@fastify/type-provider-typebox'
import type { App } from '../app.ts'
import { hashPassword, passwordProblem } from '../auth/password.ts'
import { requireRole } from '../auth/session.ts'
import { withTx } from '../db/pool.ts'
import { audit } from '../lib/audit.ts'
import { conflict, invalid, isPgError, notFound, PG_UNIQUE_VIOLATION } from '../lib/errors.ts'
import { errors, IdParams, MoneySchema, Nullable, RoomKindSchema } from '../lib/schemas.ts'
import { RoomSchema } from './rooms.ts'

const RoleSchema = Type.Union([Type.Literal('admin'), Type.Literal('pemilik')])
const AdminUserSchema = Type.Object({
  id: Type.Integer(),
  username: Type.String(),
  name: Type.String(),
  role: RoleSchema,
  disabledAt: Nullable(Type.String()),
  activeSessions: Type.Integer(),
})
const Username = Type.String({ pattern: '^[a-z0-9._-]{3,32}$' })
const Password = Type.String({ minLength: 8, maxLength: 128 })

interface UserRow {
  id: number
  username: string
  name: string
  role: 'admin' | 'pemilik'
  disabled_at: Date | null
  active_sessions: number
}

const USER_SELECT = `select u.id, u.username, u.name, u.role, u.disabled_at,
  (select count(*)::int from sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > now())
    as active_sessions
  from users u`

const toUser = (r: UserRow) => ({
  id: r.id,
  username: r.username,
  name: r.name,
  role: r.role,
  disabledAt: r.disabled_at?.toISOString() ?? null,
  activeSessions: r.active_sessions,
})

export async function adminRoutes(app: App): Promise<void> {
  const { pool } = app
  const admin = requireRole('admin')

  app.patch(
    '/admin/rooms/:id',
    {
      onRequest: admin,
      schema: {
        tags: ['admin'],
        summary: 'Ubah jenis, label, atau harga dasar kamar',
        params: IdParams,
        body: Type.Object(
          {
            kind: Type.Optional(RoomKindSchema),
            label: Type.Optional(Nullable(Type.String({ maxLength: 40 }))),
            basePrice: Type.Optional(MoneySchema),
          },
          { minProperties: 1 },
        ),
        response: { 200: Type.Object({ room: RoomSchema }), ...errors },
      },
    },
    async (req) => {
      const user = req.session!.user
      return withTx(pool, async (c) => {
        const cur = await c.query<{ kind: string; label: string | null; base_price: number }>(
          'select kind, label, base_price from rooms where id = $1 for update',
          [req.params.id],
        )
        const before = cur.rows[0]
        if (!before) throw notFound('Kamar')
        const kind = req.body.kind ?? before.kind
        const basePrice = kind === 'sewa' ? (req.body.basePrice ?? before.base_price) : 0
        const label = req.body.label === undefined ? before.label : req.body.label?.trim() || null
        if (kind !== 'sewa') {
          const active = await c.query(
            'select 1 from tenancies where room_id = $1 and moved_out is null and cancelled_at is null',
            [req.params.id],
          )
          if (active.rowCount) {
            throw conflict('KAMAR_TERISI', 'Kamar ini masih ada penghuninya, jadi harus tetap kamar sewa.')
          }
        }
        await c.query(
          'update rooms set kind = $2, label = $3, base_price = $4, updated_at = now() where id = $1',
          [req.params.id, kind, label, basePrice],
        )
        await audit(c, user.id, 'room.update', 'room', req.params.id, {
          before: { kind: before.kind, label: before.label, basePrice: before.base_price },
          after: { kind, label, basePrice },
        })
        const { rows } = await c.query<{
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
        const r = rows[0]!
        return {
          room: {
            id: r.id,
            number: r.number,
            kind: r.kind,
            label: r.label,
            basePrice: r.base_price,
            property: { slug: r.slug, name: r.name },
          },
        }
      })
    },
  )

  app.get(
    '/admin/users',
    {
      onRequest: admin,
      schema: {
        tags: ['admin'],
        summary: 'Daftar akun',
        response: { 200: Type.Object({ users: Type.Array(AdminUserSchema) }), ...errors },
      },
    },
    async () => {
      const { rows } = await pool.query<UserRow>(`${USER_SELECT} order by u.id`)
      return { users: rows.map(toUser) }
    },
  )

  app.post(
    '/admin/users',
    {
      onRequest: admin,
      schema: {
        tags: ['admin'],
        summary: 'Buat akun',
        body: Type.Object({
          username: Username,
          name: Type.String({ minLength: 1, maxLength: 60 }),
          role: RoleSchema,
          password: Password,
        }),
        response: { 201: Type.Object({ user: AdminUserSchema }), ...errors },
      },
    },
    async (req, reply) => {
      const actor = req.session!.user
      const b = req.body
      const problem = passwordProblem(b.password, b.username)
      if (problem) throw invalid(problem)
      const hash = await hashPassword(b.password)
      try {
        const { rows } = await pool.query<{ id: number }>(
          'insert into users (username, name, role, password_hash) values ($1, $2, $3, $4) returning id',
          [b.username, b.name.trim(), b.role, hash],
        )
        const id = rows[0]!.id
        await audit(pool, actor.id, 'user.create', 'user', id, { username: b.username, role: b.role })
        const u = await pool.query<UserRow>(`${USER_SELECT} where u.id = $1`, [id])
        return reply.code(201).send({ user: toUser(u.rows[0]!) })
      } catch (e) {
        if (isPgError(e, PG_UNIQUE_VIOLATION)) throw conflict('USERNAME_DIPAKAI', 'Username sudah dipakai.')
        throw e
      }
    },
  )

  app.patch(
    '/admin/users/:id',
    {
      onRequest: admin,
      schema: {
        tags: ['admin'],
        summary: 'Ubah nama, peran, password, atau nonaktifkan akun',
        description: 'Mengganti password atau menonaktifkan akun mencabut semua sesinya.',
        params: IdParams,
        body: Type.Object(
          {
            name: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
            role: Type.Optional(RoleSchema),
            password: Type.Optional(Password),
            disabled: Type.Optional(Type.Boolean()),
          },
          { minProperties: 1 },
        ),
        response: { 200: Type.Object({ user: AdminUserSchema }), ...errors },
      },
    },
    async (req) => {
      const actor = req.session!.user
      const b = req.body
      return withTx(pool, async (c) => {
        const cur = await c.query<{ username: string; role: string; disabled_at: Date | null }>(
          'select username, role, disabled_at from users where id = $1 for update',
          [req.params.id],
        )
        const before = cur.rows[0]
        if (!before) throw notFound('Akun')
        const losesAdmin = before.role === 'admin' && ((b.role && b.role !== 'admin') || b.disabled === true)
        if (losesAdmin) {
          const admins = await c.query<{ n: number }>(
            `select count(*)::int as n from users where role = 'admin' and disabled_at is null and id <> $1`,
            [req.params.id],
          )
          if (admins.rows[0]!.n === 0) throw conflict('ADMIN_TERAKHIR', 'Harus ada minimal satu admin aktif.')
        }
        let hash: string | null = null
        if (b.password !== undefined) {
          const problem = passwordProblem(b.password, before.username)
          if (problem) throw invalid(problem)
          hash = await hashPassword(b.password)
        }
        await c.query(
          `update users set
             name = coalesce($2, name),
             role = coalesce($3, role),
             password_hash = coalesce($4, password_hash),
             disabled_at = case when $5::boolean is null then disabled_at
                                when $5 then coalesce(disabled_at, now()) else null end,
             updated_at = now()
           where id = $1`,
          [req.params.id, b.name?.trim() ?? null, b.role ?? null, hash, b.disabled ?? null],
        )
        if (hash || b.disabled === true) {
          await c.query(
            'update sessions set revoked_at = now(), revoked_by = $2 where user_id = $1 and revoked_at is null',
            [req.params.id, actor.id],
          )
        }
        await audit(c, actor.id, 'user.update', 'user', req.params.id, {
          name: b.name !== undefined,
          role: b.role ?? null,
          password: b.password !== undefined,
          disabled: b.disabled ?? null,
        })
        const u = await c.query<UserRow>(`${USER_SELECT} where u.id = $1`, [req.params.id])
        return { user: toUser(u.rows[0]!) }
      })
    },
  )

  app.get(
    '/admin/sessions',
    {
      onRequest: admin,
      schema: {
        tags: ['admin'],
        summary: 'Sesi login yang masih berlaku',
        response: {
          200: Type.Object({
            sessions: Type.Array(
              Type.Object({
                id: Type.Integer(),
                user: Type.Object({ id: Type.Integer(), username: Type.String(), name: Type.String() }),
                userAgent: Nullable(Type.String()),
                createdAt: Type.String(),
                lastSeenAt: Type.String(),
                current: Type.Boolean(),
              }),
            ),
          }),
          ...errors,
        },
      },
    },
    async (req) => {
      const { rows } = await pool.query<{
        id: number
        token_hash: Buffer
        user_id: number
        username: string
        name: string
        user_agent: string | null
        created_at: Date
        last_seen_at: Date
      }>(
        `select s.id, s.token_hash, s.user_id, u.username, u.name, s.user_agent, s.created_at, s.last_seen_at
         from sessions s join users u on u.id = s.user_id
         where s.revoked_at is null and s.expires_at > now() order by s.last_seen_at desc`,
      )
      return {
        sessions: rows.map((s) => ({
          id: s.id,
          user: { id: s.user_id, username: s.username, name: s.name },
          userAgent: s.user_agent,
          createdAt: s.created_at.toISOString(),
          lastSeenAt: s.last_seen_at.toISOString(),
          current: s.token_hash.equals(req.session!.tokenHash),
        })),
      }
    },
  )

  app.post(
    '/admin/sessions/:id/revoke',
    {
      onRequest: admin,
      schema: {
        tags: ['admin'],
        summary: 'Cabut sesi (misalnya HP hilang)',
        params: IdParams,
        response: { 204: Type.Null(), ...errors },
      },
    },
    async (req, reply) => {
      const actor = req.session!.user
      const { rowCount } = await pool.query(
        'update sessions set revoked_at = now(), revoked_by = $2 where id = $1 and revoked_at is null',
        [req.params.id, actor.id],
      )
      if (!rowCount) throw notFound('Sesi')
      await audit(pool, actor.id, 'session.revoke', 'session', req.params.id)
      return reply.code(204).send(null)
    },
  )
}
