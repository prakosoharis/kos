export const rupiah = (n: number): string => `Rp ${n.toLocaleString('id-ID')}`

const MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
]

/** '2027-03' -> 'Maret 2027' */
export function monthName(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number]
  return `${MONTHS[m - 1]} ${y}`
}

/** '2027-03-05' -> '5 Maret 2027' */
export function dateName(d: string): string {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number]
  return `${day} ${MONTHS[m - 1]} ${y}`
}

export function addMonths(p: string, n: number): string {
  const [y, m] = p.split('-').map(Number) as [number, number]
  const total = y * 12 + (m - 1) + n
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/** Tanggal hari ini di Jakarta (YYYY-MM-DD). */
export const todayJakarta = (): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())

/** 6281234567890 -> 0812-3456-7890 */
export function phoneDisplay(p: string): string {
  const local = p.startsWith('62') ? `0${p.slice(2)}` : p
  return local.replace(/^(\d{4})(\d{4})(\d+)$/, '$1-$2-$3')
}

export const roomLabel = (property: string, number: number) => `${property} kamar ${number}`
