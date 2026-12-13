import { describe, it, expect } from 'vitest'
import { safeNumber, clampNumber } from '../../../../src/lib/safeNumber'

describe('safeNumber helpers', () => {
  it('returns finite numbers and falls back on non-finite values', () => {
    expect(safeNumber(42)).toBe(42)
    expect(safeNumber('15.5')).toBe(15.5)
    expect(safeNumber(Infinity)).toBe(0)
    expect(safeNumber(NaN, 10)).toBe(10)
    expect(safeNumber('abc', -1)).toBe(-1)
  })

  it('clamps values within [min, max] after safe coercion', () => {
    expect(clampNumber(5, 0, 10)).toBe(5)
    expect(clampNumber(-3, 0, 10)).toBe(0)
    expect(clampNumber(99, 0, 60)).toBe(60)
    expect(clampNumber(NaN, 5, 10)).toBe(5)
  })
})
