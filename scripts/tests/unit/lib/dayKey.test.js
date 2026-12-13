import { describe, it, expect } from 'vitest'
import { dayKey, dateDistanceDays, groupByDate } from '../../../../src/lib/dayKey'

describe('dayKey', () => {
  it('formats a local date as YYYY-MM-DD', () => {
    expect(dayKey('2026-03-05T10:00:00')).toBe('2026-03-05')
    expect(dayKey(new Date(2026, 0, 9, 23, 59))).toBe('2026-01-09')
  })

  it('parses YYYY-MM-DD in local time without UTC shift and rejects invalid dates', () => {
    expect(dayKey('2026-03-05')).toBe('2026-03-05')
    expect(dayKey('2026-02-30')).toBe(null)
    expect(dayKey(null)).toBe(null)
    expect(dayKey('')).toBe(null)
    expect(dayKey('not-a-date')).toBe(null)
  })
})

describe('dateDistanceDays', () => {
  it('counts whole days in either direction', () => {
    expect(dateDistanceDays('2026-03-01T00:00:00', '2026-03-31T23:00:00')).toBe(30)
    expect(dateDistanceDays('2026-03-31T00:00:00', '2026-03-01T00:00:00')).toBe(-30)
    expect(dateDistanceDays('2026-03-01T08:00:00', '2026-03-01T22:00:00')).toBe(0)
  })

  it('matches date-only strings with local timestamps on the same day', () => {
    expect(dateDistanceDays('2026-03-01', '2026-03-01T23:00:00')).toBe(0)
    expect(dateDistanceDays('2026-03-23', '2026-03-29')).toBe(6)
    expect(Number.isNaN(dateDistanceDays('bad', '2026-03-01'))).toBe(true)
    expect(Number.isNaN(dateDistanceDays('2026-02-30', '2026-03-01'))).toBe(true)
  })
})

describe('groupByDate', () => {
  it('groups rows by day, newest day first, and skips rows without a date', () => {
    const a = { id: 'a', date: '2026-03-02' }
    const b = { id: 'b', date: '2026-03-01' }
    const c = { id: 'c', date: '2026-03-02' }
    expect(groupByDate([a, b, null, { id: 'x' }, c])).toEqual([
      ['2026-03-02', [a, c]],
      ['2026-03-01', [b]],
    ])
  })

  it('returns an empty list for non-array input', () => {
    expect(groupByDate(undefined)).toEqual([])
  })
})
