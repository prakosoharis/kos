/** Normalisasi nomor WhatsApp Indonesia ke format 62xxxxxxxxxx. Mengembalikan null kalau tidak valid. */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  if (d.includes('+')) return null
  if (d.startsWith('0')) d = `62${d.slice(1)}`
  else if (d.startsWith('8')) d = `62${d}`
  return /^62[0-9]{8,13}$/.test(d) ? d : null
}
