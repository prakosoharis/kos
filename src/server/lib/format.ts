export const formatRupiah = (n: number): string => `Rp ${n.toLocaleString('id-ID')}`

const tokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3)

/** Nama dianggap mirip kalau ada satu kata (>= 3 huruf) yang sama, misalnya "Budi" dan "Budi Santoso". */
export function namesSimilar(a: string, b: string): boolean {
  const tb = new Set(tokens(b))
  return tokens(a).some((t) => tb.has(t))
}
