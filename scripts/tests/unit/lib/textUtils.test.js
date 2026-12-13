import { describe, it, expect } from 'vitest'
import { normalizeText } from '../../../../src/lib/textUtils'

describe('normalizeText', () => {
  it('lowercases, collapses whitespace, and trims text safely', () => {
    expect(normalizeText('  Hello   WORLD \n\t Test  ')).toBe('hello world test')
    expect(normalizeText(null)).toBe('')
    expect(normalizeText(undefined)).toBe('')
  })
})
