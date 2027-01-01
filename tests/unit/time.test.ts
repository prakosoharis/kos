import { describe, expect, it } from 'vitest'
import { jakartaPeriod, jakartaToday } from '../../src/server/lib/time.ts'

describe('zona waktu Jakarta', () => {
  it('23:30 WIB 31 Jan masih 31 Jan', () => {
    expect(jakartaToday(new Date('2027-01-31T16:30:00Z'))).toBe('2027-01-31')
  })
  it('00:30 WIB 1 Feb sudah Februari walaupun di UTC masih 31 Jan', () => {
    const d = new Date('2027-01-31T17:30:00Z')
    expect(jakartaToday(d)).toBe('2027-02-01')
    expect(jakartaPeriod(d)).toBe('2027-02')
  })
  it('malam tahun baru: 00:05 WIB 1 Jan 2028', () => {
    expect(jakartaPeriod(new Date('2027-12-31T17:05:00Z'))).toBe('2028-01')
  })
})
