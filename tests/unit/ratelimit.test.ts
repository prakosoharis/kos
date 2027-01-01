import { describe, expect, it } from 'vitest'
import { SlidingWindow } from '../../src/server/auth/ratelimit.ts'

describe('SlidingWindow', () => {
  it('membatasi setelah N kali dalam jendela lalu pulih', () => {
    let now = 0
    const w = new SlidingWindow(3, 1000, () => now)
    for (let i = 0; i < 3; i++) {
      expect(w.isLimited('a')).toBe(false)
      w.hit('a')
    }
    expect(w.isLimited('a')).toBe(true)
    expect(w.isLimited('b')).toBe(false)
    now = 1001
    expect(w.isLimited('a')).toBe(false)
  })
})
