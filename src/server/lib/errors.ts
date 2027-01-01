/** Error yang pesannya aman dan siap ditampilkan ke pengguna (bahasa Indonesia). */
export class AppError extends Error {
  readonly statusCode: number
  readonly code: string

  constructor(statusCode: number, code: string, message: string) {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}

export const unauthorized = () => new AppError(401, 'BELUM_MASUK', 'Silakan masuk dulu.')
export const forbidden = () => new AppError(403, 'TIDAK_BOLEH', 'Anda tidak punya akses untuk ini.')
export const notFound = (what = 'Data') => new AppError(404, 'TIDAK_ADA', `${what} tidak ditemukan.`)
export const conflict = (code: string, message: string) => new AppError(409, code, message)
export const invalid = (message: string) => new AppError(422, 'ISIAN_SALAH', message)
export const tooMany = (message = 'Terlalu banyak percobaan. Coba lagi beberapa saat lagi.') =>
  new AppError(429, 'TERLALU_SERING', message)

/** Kode error Postgres yang kita tangani. */
export const PG_UNIQUE_VIOLATION = '23505'

export function isPgError(e: unknown, code: string, constraint?: string): boolean {
  if (typeof e !== 'object' || e === null) return false
  const err = e as { code?: unknown; constraint?: unknown }
  return err.code === code && (constraint === undefined || err.constraint === constraint)
}
