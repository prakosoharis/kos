export interface Config {
  env: 'development' | 'test' | 'production'
  port: number
  databaseUrl: string
  publicOrigin: string
  appSecret: string
  uploadDir: string
  trustedProxies: string[]
  /** Cookie Secure + prefix __Host- hanya di produksi (dev/test lewat http). */
  secureCookies: boolean
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key]
  if (!v) throw new Error(`Env ${key} wajib diisi`)
  return v
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const nodeEnv = env.NODE_ENV === 'production' || env.NODE_ENV === 'test' ? env.NODE_ENV : 'development'
  const appSecret = required(env, 'APP_SECRET')
  if (appSecret.length < 32) throw new Error('APP_SECRET minimal 32 karakter')
  const publicOrigin = new URL(required(env, 'PUBLIC_ORIGIN')).origin
  return {
    env: nodeEnv,
    port: Number(env.PORT ?? 3000),
    databaseUrl: required(env, 'DATABASE_URL'),
    publicOrigin,
    appSecret,
    uploadDir: env.UPLOAD_DIR ?? './data/proofs',
    trustedProxies: (env.TRUSTED_PROXIES ?? '127.0.0.1,::1')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    secureCookies: nodeEnv === 'production',
  }
}
