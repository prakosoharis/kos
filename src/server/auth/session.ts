import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Config } from '../config.ts'
import type { Queryable } from '../db/pool.ts'
import { AppError, forbidden, unauthorized } from '../lib/errors.ts'

export type Role = 'admin' | 'pemilik'

export interface SessionUser {
  id: number
  username: string
  name: string
  role: Role
}

export interface Session {
  tokenHash: Buffer
  csrfToken: string
  user: SessionUser
}

declare module 'fastify' {
  interface FastifyRequest {
    session: Session | null
  }
}

export const SESSION_DAYS = 180
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000

export const cookieName = (config: Config) => (config.secureCookies ? '__Host-kos' : 'kos')

const sha256 = (s: string) => createHash('sha256').update(s).digest()

export async function createSession(
  db: Queryable,
  userId: number,
  userAgent: string | undefined,
): Promise<{ token: string; csrfToken: string }> {
  const token = randomBytes(32).toString('base64url')
  const csrf = randomBytes(32)
  await db.query(
    `insert into sessions (token_hash, user_id, csrf_token, user_agent, expires_at)
     values ($1, $2, $3, $4, now() + make_interval(days => $5))`,
    [sha256(token), userId, csrf, userAgent?.slice(0, 200) ?? null, SESSION_DAYS],
  )
  return { token, csrfToken: csrf.toString('base64url') }
}

export async function loadSession(db: Queryable, token: string): Promise<Session | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  const tokenHash = sha256(token)
  const { rows } = await db.query<{
    csrf_token: Buffer
    stale: boolean
    id: number
    username: string
    name: string
    role: Role
  }>(
    `select s.csrf_token, s.last_seen_at < now() - interval '1 hour' as stale,
            u.id, u.username, u.name, u.role
     from sessions s join users u on u.id = s.user_id
     where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now() and u.disabled_at is null`,
    [tokenHash],
  )
  const row = rows[0]
  if (!row) return null
  if (row.stale) await db.query('update sessions set last_seen_at = now() where token_hash = $1', [tokenHash])
  return {
    tokenHash,
    csrfToken: row.csrf_token.toString('base64url'),
    user: { id: row.id, username: row.username, name: row.name, role: row.role },
  }
}

export async function revokeSession(db: Queryable, tokenHash: Buffer, byUserId: number): Promise<void> {
  await db.query(
    'update sessions set revoked_at = now(), revoked_by = $2 where token_hash = $1 and revoked_at is null',
    [tokenHash, byUserId],
  )
}

export function setSessionCookie(reply: FastifyReply, config: Config, token: string): void {
  reply.setCookie(cookieName(config), token, {
    path: '/',
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax',
    maxAge: SESSION_MS / 1000,
  })
}

export function clearSessionCookie(reply: FastifyReply, config: Config): void {
  reply.clearCookie(cookieName(config), {
    path: '/',
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax',
  })
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
export const isUnsafe = (method: string) => UNSAFE.has(method)

/** Tolak permintaan yang mengubah data kalau Origin bukan dari aplikasi ini sendiri. */
export function checkOrigin(req: FastifyRequest, config: Config): void {
  if (!isUnsafe(req.method)) return
  if (req.headers.origin !== config.publicOrigin) {
    throw new AppError(403, 'ASAL_TIDAK_SAH', 'Permintaan ditolak. Muat ulang halaman lalu coba lagi.')
  }
}

function csrfMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** onRequest (per route): wajib login, punya peran yang cukup, dan token CSRF benar untuk permintaan yang mengubah data. */
export function requireRole(role: Role) {
  return async (req: FastifyRequest): Promise<void> => {
    const s = req.session
    if (!s) throw unauthorized()
    if (role === 'admin' && s.user.role !== 'admin') throw forbidden()
    if (isUnsafe(req.method) && !csrfMatches(req.headers['x-csrf-token'], s.csrfToken)) {
      throw new AppError(403, 'TOKEN_TIDAK_SAH', 'Sesi kedaluwarsa. Muat ulang halaman lalu coba lagi.')
    }
  }
}
