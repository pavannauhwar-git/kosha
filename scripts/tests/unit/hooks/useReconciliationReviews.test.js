import { describe, it, expect } from 'vitest'
import { isMissingTableError } from '../../../../src/hooks/useReconciliationReviews'

describe('isMissingTableError (M23)', () => {
  it('returns true only for missing-table codes and messages', () => {
    expect(isMissingTableError({ code: '42P01', message: 'undefined table' })).toBe(true)
    expect(isMissingTableError({ code: 'PGRST205', message: 'not found' })).toBe(true)
    expect(isMissingTableError({ message: 'relation "reconciliation_reviews" does not exist' })).toBe(true)
    expect(isMissingTableError({ message: "Could not find the table 'public.reconciliation_reviews' in the schema cache" })).toBe(true)
  })

  it('returns false for permission, constraint, timeout, or generic 404 errors mentioning the table', () => {
    expect(isMissingTableError({ code: '42501', message: 'permission denied for table reconciliation_reviews' })).toBe(false)
    expect(isMissingTableError({ code: '23505', message: 'duplicate key value violates unique constraint on reconciliation_reviews' })).toBe(false)
    expect(isMissingTableError({ status: 404, message: 'row not found' })).toBe(false)
    expect(isMissingTableError({ message: 'statement timeout on reconciliation_reviews' })).toBe(false)
  })
})
