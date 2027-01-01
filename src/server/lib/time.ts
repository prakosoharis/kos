/**
 * Semua logika tanggal memakai zona Asia/Jakarta. Jangan pakai getDate()/getMonth() dari Date mentah.
 * Tanggal sipil direpresentasikan sebagai string ISO 'YYYY-MM-DD', periode sebagai 'YYYY-MM'.
 */
export const TZ = 'Asia/Jakarta'

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Tanggal hari ini (atau `now`) di Jakarta, format YYYY-MM-DD. */
export function jakartaToday(now: Date = new Date()): string {
  return fmt.format(now)
}

export function jakartaPeriod(now: Date = new Date()): string {
  return jakartaToday(now).slice(0, 7)
}
