import { existsSync } from 'node:fs'
import { access, constants, mkdir } from 'node:fs/promises'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import Fastify, {
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from 'fastify'
import { authRoutes, defaultLoginLimits, type LoginLimits } from './auth/routes.ts'
import { checkOrigin, cookieName, loadSession } from './auth/session.ts'
import type { Config } from './config.ts'
import type { Pool } from './db/pool.ts'
import { AppError } from './lib/errors.ts'

declare module 'fastify' {
  interface FastifyInstance {
    config: Config
    pool: Pool
  }
}

export type App = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  TypeBoxTypeProvider
>

export interface BuildOptions {
  config: Config
  pool: Pool
  loginLimits?: LoginLimits
  webDir?: string
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "connect-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export async function buildApp(opts: BuildOptions): Promise<App> {
  const { config, pool } = opts
  const app = Fastify({
    trustProxy: config.trustedProxies,
    bodyLimit: 64 * 1024,
    logger:
      config.env === 'test'
        ? false
        : {
            level: 'info',
            // Jangan pernah menulis cookie, token, atau isi body ke log.
            redact: ['req.headers.cookie', 'req.headers["x-csrf-token"]', 'req.headers.authorization'],
          },
    ajv: { customOptions: { removeAdditional: false, coerceTypes: 'array', allErrors: false } },
  }).withTypeProvider<TypeBoxTypeProvider>()

  app.decorate('config', config)
  app.decorate('pool', pool)
  app.decorateRequest('session', null)

  await app.register(cookie)

  app.addHook('onSend', async (req, reply) => {
    reply.header('Content-Security-Policy', CSP)
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'same-origin')
    reply.header('X-Robots-Tag', 'noindex, nofollow')
    reply.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), payment=()')
    reply.header('Cross-Origin-Opener-Policy', 'same-origin')
    if (config.secureCookies) reply.header('Strict-Transport-Security', 'max-age=31536000')
    if (req.url.startsWith('/api/') && !reply.hasHeader('Cache-Control')) {
      reply.header('Cache-Control', 'no-store')
    }
  })

  app.setErrorHandler((err: FastifyError | AppError, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } })
    }
    if ('validation' in err && err.validation) {
      return reply
        .code(422)
        .send({ error: { code: 'ISIAN_SALAH', message: 'Isian belum lengkap atau belum benar.' } })
    }
    const status = err.statusCode ?? 500
    if (status === 413) {
      return reply
        .code(413)
        .send({ error: { code: 'TERLALU_BESAR', message: 'Data yang dikirim terlalu besar.' } })
    }
    if (status >= 400 && status < 500) {
      return reply
        .code(status)
        .send({ error: { code: 'PERMINTAAN_SALAH', message: 'Permintaan tidak valid.' } })
    }
    req.log.error({ err }, 'unhandled error')
    return reply
      .code(500)
      .send({ error: { code: 'GANGGUAN', message: 'Terjadi gangguan di server. Coba lagi sebentar lagi.' } })
  })

  app.get('/healthz', { logLevel: 'warn' }, async () => ({ ok: true }))
  app.get('/readyz', { logLevel: 'warn' }, async (_req, reply) => {
    try {
      await pool.query('select 1')
      await mkdir(config.uploadDir, { recursive: true })
      await access(config.uploadDir, constants.W_OK)
      return { ok: true }
    } catch (err) {
      app.log.error({ err }, 'readyz gagal')
      return reply.code(503).send({ ok: false })
    }
  })
  app.get('/robots.txt', async (_req, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /\n'))

  await app.register(
    async (api) => {
      api.addHook('onRequest', async (req) => {
        checkOrigin(req, config)
        const token = req.cookies[cookieName(config)]
        if (token) req.session = await loadSession(pool, token)
      })
      await api.register(authRoutes, { limits: opts.loginLimits ?? defaultLoginLimits() })
      api.setNotFoundHandler((_req, reply) =>
        reply.code(404).send({ error: { code: 'TIDAK_ADA', message: 'Alamat tidak ditemukan.' } }),
      )
    },
    { prefix: '/api/v1' },
  )

  const webDir = opts.webDir ?? new URL('../../dist/web/', import.meta.url).pathname
  if (existsSync(webDir)) {
    await app.register(fastifyStatic, { root: webDir, index: 'index.html', wildcard: false })
    // Semua path non-API yang tidak cocok dengan file statis dilayani index.html (SPA).
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== 'GET' || req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: { code: 'TIDAK_ADA', message: 'Alamat tidak ditemukan.' } })
      }
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html')
    })
  }

  return app as unknown as App
}
