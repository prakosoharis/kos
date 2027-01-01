/**
 * Aturan tagihan (docs/RENCANA.md §4). Fungsi murni tanpa I/O.
 * Tanggal sipil = 'YYYY-MM-DD', periode = 'YYYY-MM'. Keduanya bisa dibandingkan sebagai string.
 */
export type Ymd = string
export type Period = string

export const periodOf = (d: Ymd): Period => d.slice(0, 7)
const dayOf = (d: Ymd): number => Number(d.slice(8, 10))

export function daysInMonth(p: Period): number {
  const [y, m] = p.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function addMonths(p: Period, n: number): Period {
  const [y, m] = p.split('-').map(Number) as [number, number]
  const total = y * 12 + (m - 1) + n
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

export function isValidYmd(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false
  const m = Number(d.slice(5, 7))
  return m >= 1 && m <= 12 && dayOf(d) >= 1 && dayOf(d) <= daysInMonth(d.slice(0, 7))
}

export function isValidPeriod(p: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(p)
}

/** Periode paling akhir (string YYYY-MM bisa dibandingkan langsung; Math.max tidak berlaku untuk string). */
export const latestPeriod = (...ps: Period[]): Period => ps.reduce((a, b) => (b > a ? b : a))
const earliestPeriod = (...ps: Period[]): Period => ps.reduce((a, b) => (b < a ? b : a))

export interface BillingTerms {
  moveIn: Ymd
  movedOut: Ymd | null
  billingStart: Period
}

/** Apakah bulan `p` ditagih untuk penghuni ini. */
export function isBilled(t: BillingTerms, p: Period): boolean {
  const inP = periodOf(t.moveIn)
  if (p < t.billingStart || p < inP) return false
  if (t.movedOut === null) return true
  const outP = periodOf(t.movedOut)
  if (p < outP) return true
  if (p > outP) return false
  // Bulan keluar: masuk dan keluar di bulan yang sama selalu ditagih; selain itu hanya kalau
  // tanggal keluar lewat dari tanggal masuk (dipotong ke hari terakhir bulan itu).
  if (outP === inP) return true
  const anniversary = Math.min(dayOf(t.moveIn), daysInMonth(p))
  return dayOf(t.movedOut) > anniversary
}

/** Bulan pertama yang ditagih. */
export const firstBilledPeriod = (t: BillingTerms): Period => latestPeriod(t.billingStart, periodOf(t.moveIn))

/** Bulan terakhir yang ditagih; `null` kalau masih tinggal; `undefined` kalau tidak ada bulan ditagih sama sekali. */
export function lastBilledPeriod(t: BillingTerms): Period | null | undefined {
  if (t.movedOut === null) return null
  const first = firstBilledPeriod(t)
  const outP = periodOf(t.movedOut)
  const last = isBilled(t, outP) ? outP : addMonths(outP, -1)
  return last >= first ? last : undefined
}

/** Semua bulan yang ditagih dari awal sampai paling lambat `until`. */
export function billedPeriods(t: BillingTerms, until: Period): Period[] {
  const last = lastBilledPeriod(t)
  if (last === undefined) return []
  const end = last === null ? until : earliestPeriod(last, until)
  const out: Period[] = []
  for (let p = firstBilledPeriod(t); p <= end; p = addMonths(p, 1)) out.push(p)
  return out
}

/** Nilai awal "tagihan mulai bulan": bulan saat data diisi, atau bulan masuk kalau lebih belakang. */
export const defaultBillingStart = (moveIn: Ymd, today: Ymd): Period =>
  latestPeriod(periodOf(today), periodOf(moveIn))

export type MonthStatus = 'lunas' | 'cek_bukti' | 'belum_bayar' | 'belum_waktunya'

export function monthStatus(p: Period, current: Period, paid: boolean, pendingProof: boolean): MonthStatus {
  if (paid) return 'lunas'
  if (pendingProof) return 'cek_bukti'
  return p > current ? 'belum_waktunya' : 'belum_bayar'
}
