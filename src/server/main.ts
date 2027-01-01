import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { createPool } from './db/pool.ts'

const config = loadConfig()
const pool = createPool(config.databaseUrl)
const app = await buildApp({ config, pool })

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'berhenti')
  await app.close()
  await pool.end()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

await app.listen({ host: '0.0.0.0', port: config.port })
