import { describe, expect, it } from 'vitest'
import {
  addMonths,
  type BillingTerms,
  billedPeriods,
  daysInMonth,
  defaultBillingStart,
  isBilled,
  isValidYmd,
  lastBilledPeriod,
  monthStatus,
} from '../../src/server/domain/billing.ts'

const t = (
  moveIn: string,
  movedOut: string | null = null,
  billingStart = moveIn.slice(0, 7),
): BillingTerms => ({
  moveIn,
  movedOut,
  billingStart,
})

describe('kalender', () => {
  it('addMonths melewati pergantian tahun ke dua arah', () => {
    expect(addMonths('2027-12', 1)).toBe('2028-01')
    expect(addMonths('2027-01', -1)).toBe('2026-12')
    expect(addMonths('2027-11', 14)).toBe('2029-01')
  })
  it('jumlah hari termasuk tahun kabisat', () => {
    expect(daysInMonth('2027-02')).toBe(28)
    expect(daysInMonth('2028-02')).toBe(29)
    expect(daysInMonth('2100-02')).toBe(28)
    expect(daysInMonth('2027-04')).toBe(30)
    expect(daysInMonth('2027-12')).toBe(31)
  })
  it('validasi tanggal', () => {
    expect(isValidYmd('2027-02-29')).toBe(false)
    expect(isValidYmd('2028-02-29')).toBe(true)
    expect(isValidYmd('2027-13-01')).toBe(false)
    expect(isValidYmd('2027-04-31')).toBe(false)
  })
})

describe('bulan masuk', () => {
  it('bulan masuk ditagih penuh walaupun masuk tanggal 31', () => {
    expect(isBilled(t('2027-01-31'), '2027-01')).toBe(true)
  })
  it('bulan sebelum masuk tidak ditagih', () => {
    expect(isBilled(t('2027-03-05'), '2027-02')).toBe(false)
  })
})

describe('bulan keluar', () => {
  it('masuk tanggal 5, keluar 5 Maret: Maret tidak ditagih', () => {
    const x = t('2027-01-05', '2027-03-05')
    expect(isBilled(x, '2027-02')).toBe(true)
    expect(isBilled(x, '2027-03')).toBe(false)
    expect(lastBilledPeriod(x)).toBe('2027-02')
  })
  it('masuk tanggal 5, keluar 6 Maret: Maret ditagih', () => {
    expect(isBilled(t('2027-01-05', '2027-03-06'), '2027-03')).toBe(true)
  })
  it('keluar 4 Maret: Maret tidak ditagih', () => {
    expect(isBilled(t('2027-01-05', '2027-03-04'), '2027-03')).toBe(false)
  })
  it('masuk dan keluar di bulan yang sama tetap ditagih, bahkan di hari yang sama', () => {
    expect(isBilled(t('2027-03-10', '2027-03-12'), '2027-03')).toBe(true)
    expect(isBilled(t('2027-03-10', '2027-03-10'), '2027-03')).toBe(true)
    expect(billedPeriods(t('2027-03-10', '2027-03-10'), '2027-12')).toEqual(['2027-03'])
  })
  it('masuk 31, keluar 28 Feb 2027: tanggal masuk dipotong ke 28, Februari tidak ditagih', () => {
    expect(isBilled(t('2027-01-31', '2027-02-28'), '2027-02')).toBe(false)
  })
  it('masuk 31, keluar 29 Feb 2028 (kabisat): tidak ditagih', () => {
    expect(isBilled(t('2028-01-31', '2028-02-29'), '2028-02')).toBe(false)
  })
  it('masuk 28, keluar 29 Feb 2028: ditagih', () => {
    expect(isBilled(t('2028-01-28', '2028-02-29'), '2028-02')).toBe(true)
  })
  it('masuk 31, keluar 30 April: dipotong ke 30, tidak ditagih; keluar 1 Mei juga tidak', () => {
    expect(isBilled(t('2027-01-31', '2027-04-30'), '2027-04')).toBe(false)
    expect(isBilled(t('2027-01-31', '2027-05-01'), '2027-05')).toBe(false)
  })
  it('masuk 30, keluar 31 Mei: ditagih', () => {
    expect(isBilled(t('2027-01-30', '2027-05-31'), '2027-05')).toBe(true)
  })
  it('bulan setelah keluar tidak ditagih', () => {
    expect(isBilled(t('2027-01-05', '2027-03-06'), '2027-04')).toBe(false)
  })
  it('keluar melewati pergantian tahun', () => {
    const x = t('2027-11-15', '2028-01-15')
    expect(billedPeriods(x, '2028-06')).toEqual(['2027-11', '2027-12'])
  })
})

describe('tagihan mulai bulan', () => {
  it('bulan sebelum "tagihan mulai" tidak dianggap tunggakan', () => {
    const x = t('2025-06-10', null, '2027-01')
    expect(isBilled(x, '2026-12')).toBe(false)
    expect(isBilled(x, '2027-01')).toBe(true)
    expect(billedPeriods(x, '2027-03')).toEqual(['2027-01', '2027-02', '2027-03'])
  })
  it('nilai awal: bulan data diisi untuk penghuni lama, bulan masuk untuk penghuni bulan depan', () => {
    expect(defaultBillingStart('2025-06-10', '2027-01-20')).toBe('2027-01')
    expect(defaultBillingStart('2027-02-03', '2027-01-20')).toBe('2027-02')
    expect(defaultBillingStart('2027-01-03', '2027-01-20')).toBe('2027-01')
  })
  it('penghuni lama yang keluar sebelum "tagihan mulai" tidak punya bulan ditagih', () => {
    const x = t('2025-06-10', '2026-12-20', '2027-01')
    expect(lastBilledPeriod(x)).toBeUndefined()
    expect(billedPeriods(x, '2027-06')).toEqual([])
  })
})

describe('status bulan', () => {
  it('lunas > cek bukti > belum bayar / belum waktunya', () => {
    expect(monthStatus('2027-01', '2027-01', true, true)).toBe('lunas')
    expect(monthStatus('2027-01', '2027-01', false, true)).toBe('cek_bukti')
    expect(monthStatus('2027-01', '2027-01', false, false)).toBe('belum_bayar')
    expect(monthStatus('2027-02', '2027-01', false, false)).toBe('belum_waktunya')
  })
})
