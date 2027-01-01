import { describe, expect, it } from 'vitest'
import { normalizePhone } from '../../src/server/domain/phone.ts'

describe('normalizePhone', () => {
  it.each([
    ['0812-3456-7890', '6281234567890'],
    ['+62 812 3456 7890', '6281234567890'],
    ['6281234567890', '6281234567890'],
    ['81234567890', '6281234567890'],
  ])('%s -> %s', (input, out) => expect(normalizePhone(input)).toBe(out))

  it.each(['', '123', '0812', '+1 415 555 0100', '62+812345678'])('menolak %s', (input) =>
    expect(normalizePhone(input)).toBeNull(),
  )
})
