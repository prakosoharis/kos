export type RoomKind = 'sewa' | 'penjaga' | 'fasilitas'

export interface SeedRoom {
  number: number
  kind: RoomKind
  label: string | null
  basePrice: number
}

export interface SeedProperty {
  slug: string
  name: string
  rooms: SeedRoom[]
}

const penjaga = (number: number): SeedRoom => ({ number, kind: 'penjaga', label: 'Penjaga', basePrice: 0 })
const fasilitas = (number: number, label: string): SeedRoom => ({
  number,
  kind: 'fasilitas',
  label,
  basePrice: 0,
})
const sewa = (number: number, basePrice: number): SeedRoom => ({
  number,
  kind: 'sewa',
  label: null,
  basePrice,
})

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i)
}

// Gending 1-30: 27 kamar disewakan, potensi Rp 15.650.000/bulan.
const gending: SeedRoom[] = range(1, 30).map((n) => {
  if (n === 2) return penjaga(n)
  if (n === 13) return fasilitas(n, 'Musala')
  if (n === 18) return fasilitas(n, 'Tempat cucian')
  return sewa(n, n <= 26 ? 550_000 : 750_000)
})

// Kalisari 1-28: 26 kamar disewakan, potensi Rp 14.050.000/bulan.
const kalisari: SeedRoom[] = range(1, 28).map((n) => {
  if (n === 3) return penjaga(n)
  if (n === 13) return fasilitas(n, 'Musala')
  if (n === 1) return sewa(n, 400_000)
  if (n === 2 || n === 14) return sewa(n, 500_000)
  return sewa(n, 550_000)
})

export const SEED_PROPERTIES: SeedProperty[] = [
  { slug: 'gending', name: 'Gending', rooms: gending },
  { slug: 'kalisari', name: 'Kalisari', rooms: kalisari },
]
