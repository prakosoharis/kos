import { Type } from '@fastify/type-provider-typebox'
import type { App } from '../app.ts'
import { audit } from '../lib/audit.ts'
import { AppError, tooMany } from '../lib/errors.ts'
import { DUMMY_HASH, verifyPassword } from './password.ts'
import { SlidingWindow } from './ratelimit.ts'
import {
  clearSessionCookie,
  createSession,
  type Role,
  requireRole,
  revokeSession,
  setSessionCookie,
} from './session.ts'

const UserSchema = Type.Object({
  id: Type.Integer(),
  username: Type.String(),
  name: Type.String(),
  role: Type.Union([Type.Literal('admin'), Type.Literal('pemilik')]),
})

const MeSchema = Type.Object({ user: UserSchema, csrfToken: Type.String() })

export interface LoginLimits {
  perIp: SlidingWindow
  global: SlidingWindow
}

export function defaultLoginLimits(): LoginLimits {
  return {
    // Gagal login per IP: 10 per 15 menit.
    perIp: new SlidingWindow(10, 15 * 60_000),
    // Gagal login dari semua IP: 100 per jam. Hanya menahan login baru; sesi yang sudah ada tetap jalan.
    global: new SlidingWindow(100, 60 * 60_000),
  }
}

export async function authRoutes(app: App, opts: { limits: LoginLimits }): Promise<void> {
  const { pool, config } = app
  const { limits } = opts

  app.post(
    '/auth/login',
    {
      schema: {
        tags: ['auth'],
        summary: 'Masuk dengan username dan password',
        body: Type.Object({
          username: Type.String({ minLength: 1, maxLength: 64 }),
          password: Type.String({ minLength: 1, maxLength: 128 }),
        }),
        response: { 200: MeSchema },
      },
    },
    async (req, reply) => {
      if (limits.perIp.isLimited(req.ip) || limits.global.isLimited('*')) throw tooMany()

      const username = req.body.username.trim().toLowerCase()
      const { rows } = await pool.query<{
        id: number
        username: string
        name: string
        role: Role
        password_hash: string
      }>(
        'select id, username, name, role, password_hash from users where username = $1 and disabled_at is null',
        [username],
      )
      const user = rows[0]
      const ok = await verifyPassword(req.body.password, user?.password_hash ?? DUMMY_HASH)
      if (!user || !ok) {
        limits.perIp.hit(req.ip)
        limits.global.hit('*')
        throw new AppError(401, 'SALAH_MASUK', 'Username atau password salah.')
      }

      const { token, csrfToken } = await createSession(pool, user.id, req.headers['user-agent'])
      await audit(pool, user.id, 'auth.login', 'user', user.id)
      setSessionCookie(reply, config, token)
      return {
        user: { id: user.id, username: user.username, name: user.name, role: user.role },
        csrfToken,
      }
    },
  )

  app.post(
    '/auth/logout',
    {
      preHandler: requireRole('pemilik'),
      schema: { tags: ['auth'], summary: 'Keluar', response: { 204: Type.Null() } },
    },
    async (req, reply) => {
      const s = req.session!
      await revokeSession(pool, s.tokenHash, s.user.id)
      clearSessionCookie(reply, config)
      return reply.code(204).send(null)
    },
  )

  app.get(
    '/auth/me',
    {
      preHandler: requireRole('pemilik'),
      schema: { tags: ['auth'], summary: 'Info akun yang sedang masuk', response: { 200: MeSchema } },
    },
    async (req) => ({ user: req.session!.user, csrfToken: req.session!.csrfToken }),
  )
}
