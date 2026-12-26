import { describe, it, expect, beforeEach, vi } from 'vitest'
import { queryClient } from '../../../../src/lib/queryClient'
import {
  cloneCacheData,
  restoreCacheSnapshot,
  snapshotEntityAndTransactionCaches,
  refreshCachesInBackground,
  recoverOrRollbackOptimisticMutation,
} from '../../../../src/lib/queryCacheHelpers'

const UID = '11111111-1111-4111-8111-111111111111'

describe('queryCacheHelpers', () => {
  beforeEach(() => {
    queryClient.clear()
  })

  it('cloneCacheData returns undefined for undefined and deep-clones objects', () => {
    expect(cloneCacheData(undefined)).toBeUndefined()
    const orig = { a: 1, nested: { b: [2, 3] } }
    const copy = cloneCacheData(orig)
    expect(copy).toEqual(orig)
    copy.nested.b.push(4)
    expect(orig.nested.b).toEqual([2, 3])
  })

  it('snapshots and restores entity, balance, transaction, and derived month caches', () => {
    const primaryKey = ['loans', 'active', 'given', UID]
    const balanceKey = ['balance', 'asOf', '2026-03-10', UID]
    const monthKey = ['month', 2026, 3, UID]

    queryClient.setQueryData(primaryKey, [{ id: 'loan-1', amount: 100 }])
    queryClient.setQueryData(balanceKey, 5000)
    queryClient.setQueryData(['transactionsRecent', UID], [{ id: 'txn-1', date: '2026-03-05' }])
    queryClient.setQueryData(monthKey, { earned: 1000, expense: 200 })

    const snapshot = snapshotEntityAndTransactionCaches({
      primaryKeys: [primaryKey],
      targetUserId: UID,
      balanceKey,
    })

    queryClient.setQueryData(primaryKey, [])
    queryClient.setQueryData(balanceKey, 0)
    queryClient.setQueryData(['transactionsRecent', UID], [])
    queryClient.setQueryData(monthKey, { earned: 0, expense: 0 })

    restoreCacheSnapshot(snapshot)

    expect(queryClient.getQueryData(primaryKey)).toEqual([{ id: 'loan-1', amount: 100 }])
    expect(queryClient.getQueryData(balanceKey)).toBe(5000)
    expect(queryClient.getQueryData(['transactionsRecent', UID])).toEqual([{ id: 'txn-1', date: '2026-03-05' }])
    expect(queryClient.getQueryData(monthKey)).toEqual({ earned: 1000, expense: 200 })
  })

  it('refreshCachesInBackground invokes all invalidators and swallows rejections with warning', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const okFn = vi.fn().mockResolvedValue(undefined)
    const failFn = vi.fn().mockRejectedValue(new Error('network down'))

    refreshCachesInBackground([okFn, failFn], 'test-scope')
    await Promise.resolve()
    await Promise.resolve()

    expect(okFn).toHaveBeenCalledTimes(1)
    expect(failFn).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalledWith(
      '[Kosha] test-scope background refresh failed',
      expect.any(Error),
    )
    warnSpy.mockRestore()
  })

  it('preserves undefined for unloaded queries and removes optimistically inserted entries on rollback', () => {
    const unloadedPrimary = ['loans', 'settled', UID]
    const unloadedTxn = ['transactions', { limit: 10 }, UID]

    queryClient.setQueryDefaults(unloadedTxn, { retry: false })
    const snapshot = snapshotEntityAndTransactionCaches({
      primaryKeys: [unloadedPrimary],
      targetUserId: UID,
    })

    expect(snapshot[0]).toEqual([unloadedPrimary, undefined])

    queryClient.setQueryData(unloadedPrimary, [{ id: 'optimistic-1' }])
    queryClient.setQueryData(unloadedTxn, [{ id: 'txn-optimistic' }])
    const fullSnap = [[unloadedPrimary, undefined], [unloadedTxn, undefined]]

    restoreCacheSnapshot(fullSnap)

    expect(queryClient.getQueryData(unloadedPrimary)).toBeUndefined()
    expect(queryClient.getQueryData(unloadedTxn)).toBeUndefined()
  })

  it('recoverOrRollbackOptimisticMutation rolls back only when serverCommitted is false', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const key = ['liabilities', 'pending', UID]
    queryClient.setQueryData(key, [{ id: 'after' }])
    const snapshot = [[key, [{ id: 'before' }]]]
    const invalidate = vi.fn().mockResolvedValue(undefined)
    const onRollback = vi.fn()

    expect(() => recoverOrRollbackOptimisticMutation({
      error: new Error('network failed'),
      serverCommitted: false,
      snapshot,
      onRollback,
      invalidators: [invalidate],
      scope: 'test-uncommitted',
    })).toThrow('network failed')
    expect(queryClient.getQueryData(key)).toEqual([{ id: 'before' }])
    expect(onRollback).toHaveBeenCalledTimes(1)
    expect(invalidate).not.toHaveBeenCalled()

    queryClient.setQueryData(key, [{ id: 'committed' }])
    const res = recoverOrRollbackOptimisticMutation({
      error: new Error('post-commit failed'),
      serverCommitted: true,
      snapshot,
      onRollback,
      invalidators: [invalidate],
      scope: 'test-committed',
    })
    expect(res).toBeNull()
    expect(queryClient.getQueryData(key)).toEqual([{ id: 'committed' }])
    expect(onRollback).toHaveBeenCalledTimes(1)
    expect(invalidate).toHaveBeenCalledTimes(1)
    warnSpy.mockRestore()
  })

  it('snapshots month, balance, todayExpenses, and futureTransactionsSummary even with no cached txn in that month (L5)', () => {
    const monthKey = ['month', 2025, 11, UID]
    const todayKey = ['todayExpenses', '2026-03-10', UID]
    const futureKey = ['futureTransactionsSummary', '2026-03-10', UID]
    const balKey = ['balance', 'asOf', '2026-03-10', UID]

    queryClient.setQueryData(monthKey, { earned: 500, expense: 100 })
    queryClient.setQueryData(todayKey, 250)
    queryClient.setQueryData(futureKey, { count: 2, total: 900 })
    queryClient.setQueryData(balKey, 1200)

    const snapshot = snapshotEntityAndTransactionCaches({
      primaryKeys: [],
      targetUserId: UID,
    })

    queryClient.setQueryData(monthKey, { earned: 0, expense: 0 })
    queryClient.setQueryData(todayKey, 0)
    queryClient.setQueryData(futureKey, { count: 0, total: 0 })
    queryClient.setQueryData(balKey, 0)

    restoreCacheSnapshot(snapshot)

    expect(queryClient.getQueryData(monthKey)).toEqual({ earned: 500, expense: 100 })
    expect(queryClient.getQueryData(todayKey)).toBe(250)
    expect(queryClient.getQueryData(futureKey)).toEqual({ count: 2, total: 900 })
    expect(queryClient.getQueryData(balKey)).toBe(1200)
  })
})
