import { describe, it, expect, beforeEach } from 'vitest'
import {
  ALL_TIME_BALANCE_DATE,
  balanceAsOfKey,
  futureTransactionsSummaryKey,
  optimisticallyDeleteTransactionFromCache,
  optimisticallyUpsertTransactionInCache,
  parseMonthSummaryRows,
  sanitizeTransactionSearchNeedle,
  buildTransactionSearchOrClause,
  summarizeFutureTransactions,
} from '../../../../src/hooks/useTransactions'
import { queryClient } from '../../../../src/lib/queryClient'
import { todayStr } from '../../../../src/lib/utils'
import { CATEGORIES } from '../../../../src/lib/categories'

describe('useTransactions hooks', () => {
  describe('parseMonthSummaryRows', () => {
    it('handles empty or null inputs', () => {
      const nullResult = parseMonthSummaryRows(null)
      expect(nullResult).toEqual({
        earned: 0, repayments: 0, expense: 0, investment: 0,
        byCategory: {}, byVehicle: {}, balance: 0, count: 0,
      })

      const emptyResult = parseMonthSummaryRows([])
      expect(emptyResult).toEqual({
        earned: 0, repayments: 0, expense: 0, investment: 0,
        byCategory: {}, byVehicle: {}, balance: 0, count: 0,
      })
    })

    it('parses income and repayments correctly', () => {
      const rows = [
        { type: 'income', total: '1000' },
        { type: 'income', total: '500', is_repayment: true },
        { type: 'income', total: '200' },
      ]
      const result = parseMonthSummaryRows(rows)
      expect(result.earned).toBe(1200)
      expect(result.repayments).toBe(500)
      expect(result.expense).toBe(0)
      expect(result.investment).toBe(0)
      expect(result.balance).toBe(1700)
      expect(result.count).toBe(3)
    })

    it('parses expenses and groups by category', () => {
      const rows = [
        { type: 'expense', total: '100', category: 'food' },
        { type: 'expense', total: '150', category: 'food' },
        { type: 'expense', total: '50', category: 'transport' },
        { type: 'expense', total: '20', category: null }, // no category
      ]
      const result = parseMonthSummaryRows(rows)
      expect(result.expense).toBe(320)
      expect(result.byCategory).toEqual({
        food: 250,
        transport: 50,
      })
      expect(result.balance).toBe(-320)
    })

    it('parses investments and groups by vehicle', () => {
      const rows = [
        { type: 'investment', total: '500', investment_vehicle: 'Stocks' },
        { type: 'investment', total: '200', investment_vehicle: 'Bonds' },
        { type: 'investment', total: '100' }, // missing vehicle maps to 'Other'
      ]
      const result = parseMonthSummaryRows(rows)
      expect(result.investment).toBe(800)
      expect(result.byVehicle).toEqual({
        'Stocks': 500,
        'Bonds': 200,
        'Other': 100,
      })
      expect(result.balance).toBe(-800)
    })

    it('computes correct overall balance with mixed types', () => {
      const rows = [
        { type: 'income', total: '2000' },
        { type: 'income', total: '100', is_repayment: true },
        { type: 'expense', total: '500', category: 'rent' },
        { type: 'investment', total: '300', investment_vehicle: 'Stocks' },
      ]
      const result = parseMonthSummaryRows(rows)
      // Balance = earned(2000) + repayments(100) - expense(500) - investment(300) = 1300
      expect(result.balance).toBe(1300)
    })

    it('sums decimal rupee totals using exact integer paise', () => {
      const rows = [
        { type: 'income', total: '0.1' },
        { type: 'income', total: '0.2' },
        { type: 'expense', total: '0.07', category: 'food' },
        { type: 'expense', total: '0.13', category: 'food' },
        { type: 'investment', total: '0.05', investment_vehicle: 'Gold' },
      ]
      const result = parseMonthSummaryRows(rows)
      expect(result.earned).toBe(0.3)
      expect(result.expense).toBe(0.2)
      expect(result.byCategory.food).toBe(0.2)
      expect(result.balance).toBe(0.05)
    })
  })

  describe('sanitizeTransactionSearchNeedle', () => {
    it('returns empty string for null or undefined', () => {
      expect(sanitizeTransactionSearchNeedle(null)).toBe('')
      expect(sanitizeTransactionSearchNeedle(undefined)).toBe('')
      expect(sanitizeTransactionSearchNeedle('')).toBe('')
    })

    it('strips PostgREST reserved characters', () => {
      expect(sanitizeTransactionSearchNeedle('hello,world%()')).toBe('hello world')
      expect(sanitizeTransactionSearchNeedle('a:b"c\\d_e*f')).toBe('a b c d e f')
    })

    it('lowercases and collapses multiple spaces', () => {
      expect(sanitizeTransactionSearchNeedle('  Hello   World  ')).toBe('hello world')
    })
  })

  describe('buildTransactionSearchOrClause', () => {
    it('returns empty string for empty search', () => {
      expect(buildTransactionSearchOrClause('')).toBe('')
      expect(buildTransactionSearchOrClause('   ')).toBe('')
    })

    it('builds ilike conditions for description and notes', () => {
      const clause = buildTransactionSearchOrClause('apple')
      // Note: apple might match some category, let's assume it doesn't match a default category name for this check
      // Or we can just check if it contains the basic ilike filters
      expect(clause).toContain('description.ilike.%apple%')
      expect(clause).toContain('notes.ilike.%apple%')
    })

    it('includes category.eq if the search term matches a known category', () => {
      // Find a known category label
      const category = CATEGORIES[0] 
      const label = category.label.toLowerCase()
      const clause = buildTransactionSearchOrClause(label)
      
      expect(clause).toContain(`description.ilike.%${label}%`)
      expect(clause).toContain(`notes.ilike.%${label}%`)
      expect(clause).toContain(`category.eq.${category.id}`)
    })
  })

  describe('summarizeFutureTransactions', () => {
    it('handles empty or null inputs', () => {
      expect(summarizeFutureTransactions(null)).toEqual({ count: 0, firstDate: null, net: 0 })
      expect(summarizeFutureTransactions([])).toEqual({ count: 0, firstDate: null, net: 0 })
    })

    it('computes count, earliest date, and BigInt paise net accurately', () => {
      const result = summarizeFutureTransactions([
        { date: '2027-01-05', type: 'expense', amount: 0.1 },
        { date: '2027-01-01', type: 'income', amount: 1000.3 },
        { date: '2027-01-02', type: 'investment', amount: 0.2 },
      ])
      expect(result).toEqual({
        count: 3,
        firstDate: '2027-01-01',
        net: 1000,
      })
    })

    it('preserves count and firstDate when income, investment, and expense cancel out to zero net', () => {
      const result = summarizeFutureTransactions([
        { date: '2027-01-01', type: 'income', amount: 50000 },
        { date: '2027-01-01', type: 'investment', amount: 20000 },
        { date: '2027-01-01', type: 'expense', amount: 30000 },
      ])
      expect(result).toEqual({
        count: 3,
        firstDate: '2027-01-01',
        net: 0,
      })
    })
  })

  describe('optimistic balance updates for future-dated entries', () => {
    const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

    beforeEach(() => {
      queryClient.clear()
    })

    it('updates all-time balance and future summary without moving through-today balance for future transactions', () => {
      const today = todayStr()
      const allTimeKey = balanceAsOfKey(ALL_TIME_BALANCE_DATE, USER_ID)
      const todayKey = balanceAsOfKey(today, USER_ID)
      const futureKey = futureTransactionsSummaryKey(today, USER_ID)
      queryClient.setQueryData(allTimeKey, 1000)
      queryClient.setQueryData(todayKey, 1000)
      queryClient.setQueryData(futureKey, { count: 0, firstDate: null, net: 0 })

      optimisticallyUpsertTransactionInCache(
        { id: 'future-txn-1', date: '2090-01-01', type: 'income', amount: 500, __optimistic: true },
        USER_ID,
      )

      expect(queryClient.getQueryData(allTimeKey)).toBe(1500)
      expect(queryClient.getQueryData(todayKey)).toBe(1000)
      expect(queryClient.getQueryData(futureKey)).toEqual({ count: 1, firstDate: '2090-01-01', net: 500 })

      optimisticallyDeleteTransactionFromCache('future-txn-1', USER_ID)

      expect(queryClient.getQueryData(allTimeKey)).toBe(1000)
      expect(queryClient.getQueryData(todayKey)).toBe(1000)
      expect(queryClient.getQueryData(futureKey)).toEqual({ count: 0, firstDate: null, net: 0 })
    })

    it('updates both all-time and through-today balances for transactions dated today or earlier', () => {
      const today = todayStr()
      const allTimeKey = balanceAsOfKey(ALL_TIME_BALANCE_DATE, USER_ID)
      const todayKey = balanceAsOfKey(today, USER_ID)
      queryClient.setQueryData(allTimeKey, 1000)
      queryClient.setQueryData(todayKey, 1000)

      optimisticallyUpsertTransactionInCache(
        { id: 'today-txn-1', date: today, type: 'expense', amount: 250.5, __optimistic: true },
        USER_ID,
      )

      expect(queryClient.getQueryData(allTimeKey)).toBe(749.5)
      expect(queryClient.getQueryData(todayKey)).toBe(749.5)
    })
  })
})
