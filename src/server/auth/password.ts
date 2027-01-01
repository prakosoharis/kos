import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const argon2Async = promisify(argon2)

// Parameter minimum OWASP untuk argon2id (19 MiB, 2 pass, paralel 1).
const PARAMS = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 }

async function derive(
  password: string,
  salt: Buffer,
  p: { memory: number; passes: number; parallelism: number; tagLength: number },
): Promise<Buffer> {
  return argon2Async('argon2id', { message: password, nonce: salt, ...p })
}

/** Hash dalam format PHC: $argon2id$v=19$m=...,t=...,p=...$salt$hash (base64 tanpa padding). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await derive(password, salt, PARAMS)
  const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '')
  return `$argon2id$v=19$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${b64(salt)}$${b64(hash)}`
}

export async function verifyPassword(password: string, phc: string): Promise<boolean> {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(phc)
  if (!m) return false
  const expected = Buffer.from(m[5]!, 'base64')
  const actual = await derive(password, Buffer.from(m[4]!, 'base64'), {
    memory: Number(m[1]),
    passes: Number(m[2]),
    parallelism: Number(m[3]),
    tagLength: expected.length,
  })
  return timingSafeEqual(actual, expected)
}

/** Hash tiruan untuk username yang tidak ada, supaya waktu respons tidak membocorkan username. */
export const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

const COMMON = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'qwertyuiop',
  'qwerty123',
  'iloveyou',
  'sayang123',
  'bismillah',
  'indonesia',
  'admin123',
  'kos12345',
  'catatankos',
])

/** Mengembalikan pesan penolakan, atau null kalau password boleh dipakai. */
export function passwordProblem(password: string, username: string): string | null {
  if (password.length < 8) return 'Password minimal 8 karakter.'
  if (password.length > 128) return 'Password terlalu panjang.'
  const lower = password.toLowerCase()
  if (lower === username.toLowerCase()) return 'Password tidak boleh sama dengan username.'
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return 'Password terlalu mudah ditebak.'
  return null
}
