import { describe, expect, it } from 'vitest'
import { SEED_PROPERTIES } from '../../src/server/db/seed-data.ts'

function summary(slug: string) {
  const p = SEED_PROPERTIES.find((x) => x.slug === slug)!
  const rented = p.rooms.filter((r) => r.kind === 'sewa')
  return {
    total: p.rooms.length,
    rented: rented.length,
    potential: rented.reduce((sum, r) => sum + r.basePrice, 0),
    numbers: p.rooms.map((r) => r.number),
  }
}

describe('data awal kamar', () => {
  it('Gending: 30 kamar, 27 disewakan, Rp 15.650.000', () => {
    const s = summary('gending')
    expect(s).toMatchObject({ total: 30, rented: 27, potential: 15_650_000 })
    expect(s.numbers).toEqual(Array.from({ length: 30 }, (_, i) => i + 1))
  })

  it('Kalisari: 28 kamar, 26 disewakan, Rp 14.050.000', () => {
    const s = summary('kalisari')
    expect(s).toMatchObject({ total: 28, rented: 26, potential: 14_050_000 })
    expect(s.numbers).toEqual(Array.from({ length: 28 }, (_, i) => i + 1))
  })

  it('kamar khusus sesuai dokumen', () => {
    const room = (slug: string, n: number) =>
      SEED_PROPERTIES.find((p) => p.slug === slug)!.rooms.find((r) => r.number === n)!
    expect(room('gending', 2)).toMatchObject({ kind: 'penjaga', basePrice: 0 })
    expect(room('gending', 13)).toMatchObject({ kind: 'fasilitas', label: 'Musala' })
    expect(room('gending', 18)).toMatchObject({ kind: 'fasilitas', label: 'Tempat cucian' })
    expect(room('gending', 26).basePrice).toBe(550_000)
    expect(room('gending', 27).basePrice).toBe(750_000)
    expect(room('kalisari', 3)).toMatchObject({ kind: 'penjaga' })
    expect(room('kalisari', 13)).toMatchObject({ kind: 'fasilitas', label: 'Musala' })
    expect(room('kalisari', 1).basePrice).toBe(400_000)
    expect(room('kalisari', 2).basePrice).toBe(500_000)
    expect(room('kalisari', 14).basePrice).toBe(500_000)
    expect(room('kalisari', 28).basePrice).toBe(550_000)
  })
})
