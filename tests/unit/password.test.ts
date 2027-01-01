import { describe, expect, it } from 'vitest'
import { DUMMY_HASH, hashPassword, passwordProblem, verifyPassword } from '../../src/server/auth/password.ts'

describe('password', () => {
  it('hash argon2id dalam format PHC dan bisa diverifikasi', async () => {
    const h = await hashPassword('rahasia-panjang')
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    expect(await verifyPassword('rahasia-panjang', h)).toBe(true)
    expect(await verifyPassword('rahasia-panjanG', h)).toBe(false)
  })

  it('salt acak: dua hash untuk password sama berbeda', async () => {
    expect(await hashPassword('rahasia-panjang')).not.toBe(await hashPassword('rahasia-panjang'))
  })

  it('hash tiruan tidak cocok dengan apa pun dan format rusak ditolak', async () => {
    expect(await verifyPassword('apa saja', DUMMY_HASH)).toBe(false)
    expect(await verifyPassword('x', 'bukan-hash')).toBe(false)
  })

  it('menolak password lemah', () => {
    expect(passwordProblem('pendek', 'ical')).toMatch(/minimal 8/)
    expect(passwordProblem('12345678', 'ical')).toMatch(/mudah ditebak/)
    expect(passwordProblem('aaaaaaaaa', 'ical')).toMatch(/mudah ditebak/)
    expect(passwordProblem('budisantoso', 'budisantoso')).toMatch(/sama dengan username/)
    expect(passwordProblem('x'.repeat(129), 'ical')).toMatch(/terlalu panjang/)
    expect(passwordProblem('kopi-susu-panas', 'ical')).toBeNull()
  })
})
