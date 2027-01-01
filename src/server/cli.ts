/**
 * Perintah operasional:
 *   node src/server/cli.ts migrate                       migrasi + seed kamar (idempotent)
 *   node src/server/cli.ts create-user <username> <nama> <admin|pemilik>   password dibaca dari stdin
 *   node src/server/cli.ts set-password <username>       password dibaca dari stdin
 * Password dibaca dari stdin supaya tidak tercatat di history shell atau daftar proses.
 */
import { hashPassword, passwordProblem } from './auth/password.ts'
import { migrate } from './db/migrate.ts'
import { createPool, type Pool } from './db/pool.ts'
import { seed } from './db/seed.ts'
import { audit } from './lib/audit.ts'

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '')
}

async function readPassword(username: string): Promise<string> {
  if (process.stdin.isTTY) process.stderr.write('Password (akhiri dengan Enter lalu Ctrl-D): ')
  const password = await readStdin()
  const problem = passwordProblem(password, username)
  if (problem) throw new Error(problem)
  return password
}

async function run(pool: Pool, [cmd, ...args]: string[]): Promise<void> {
  switch (cmd) {
    case 'migrate': {
      const { applied } = await migrate(pool)
      await seed(pool)
      console.log(applied.length ? `Migrasi dijalankan: ${applied.join(', ')}` : 'Skema sudah terbaru')
      return
    }
    case 'create-user': {
      const [username, name, role] = args
      if (!username || !name || (role !== 'admin' && role !== 'pemilik')) {
        throw new Error('Pakai: create-user <username> <nama> <admin|pemilik>')
      }
      const hash = await hashPassword(await readPassword(username))
      const { rows } = await pool.query<{ id: number }>(
        'insert into users (username, name, role, password_hash) values ($1, $2, $3, $4) returning id',
        [username.toLowerCase(), name, role, hash],
      )
      await audit(pool, null, 'user.create', 'user', rows[0]!.id, { username, role, via: 'cli' })
      console.log(`Akun ${username} dibuat`)
      return
    }
    case 'set-password': {
      const [username] = args
      if (!username) throw new Error('Pakai: set-password <username>')
      const hash = await hashPassword(await readPassword(username))
      const { rows } = await pool.query<{ id: number }>(
        'update users set password_hash = $2, updated_at = now() where username = $1 returning id',
        [username.toLowerCase(), hash],
      )
      if (!rows[0]) throw new Error(`Akun ${username} tidak ada`)
      // Password baru mencabut semua sesi lama akun itu.
      await pool.query('update sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [
        rows[0].id,
      ])
      await audit(pool, null, 'user.set_password', 'user', rows[0].id, { via: 'cli' })
      console.log(`Password ${username} diganti, semua sesi lama dicabut`)
      return
    }
    default:
      throw new Error('Perintah: migrate | create-user | set-password')
  }
}

const url = process.env.DATABASE_URL
if (!url) throw new Error('Env DATABASE_URL wajib diisi')
const pool = createPool(url, 2)
try {
  await run(pool, process.argv.slice(2))
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
} finally {
  await pool.end()
}
