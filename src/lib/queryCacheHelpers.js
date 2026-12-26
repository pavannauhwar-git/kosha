import { queryClient } from './queryClient.js'

export function runInBackground(promise, scope) {
  void promise.catch((error) => {
    console.warn(`[Kosha] ${scope} background refresh failed`, error)
  })
}

export function refreshCachesInBackground(invalidators, scope) {
  runInBackground(
    Promise.all(invalidators.map((fn) => fn())),
    scope
  )
}

export function cloneCacheData(data) {
  if (data === undefined) return undefined
  if (typeof globalThis.structuredClone === 'function') {
    return globalThis.structuredClone(data)
  }
  return JSON.parse(JSON.stringify(data))
}

export function snapshotCacheFamilies(queryKeys) {
  const snapshot = []
  for (const queryKey of queryKeys) {
    const entries = queryClient.getQueriesData({ queryKey })
    for (const [key, data] of entries) {
      snapshot.push([key, cloneCacheData(data)])
    }
  }
  return snapshot
}

export function snapshotEntityAndTransactionCaches({ primaryKeys, targetUserId, balanceKey }) {
  const seen = new Set()
  const snap = []
  const record = (key, data) => {
    const hash = JSON.stringify(key)
    if (seen.has(hash)) return
    seen.add(hash)
    snap.push([key, cloneCacheData(data)])
  }

  for (const key of primaryKeys) {
    record(key, queryClient.getQueryData(key))
  }

  if (balanceKey) {
    const balanceData = queryClient.getQueryData(balanceKey)
    if (typeof balanceData !== 'undefined') {
      record(balanceKey, balanceData)
    }
  }

  for (const family of [
    ['transactions'],
    ['transactionsRecent'],
    ['month'],
    ['balance'],
    ['todayExpenses'],
    ['futureTransactionsSummary'],
  ]) {
    const entries = queryClient.getQueriesData({ queryKey: family })
    for (const [key, data] of entries) {
      if (targetUserId && key?.[key.length - 1] !== targetUserId && key?.[2] !== targetUserId) {
        continue
      }
      record(key, data)
    }
  }

  return snap
}

export function restoreCacheSnapshot(snapshot) {
  for (const [key, data] of snapshot) {
    if (data === undefined) {
      // QueryClient.setQueryData(key, undefined) is a no-op, so remove any
      // cache entry that was created after the snapshot was taken.
      if (queryClient.getQueryData(key) !== undefined) {
        queryClient.removeQueries({ queryKey: key, exact: true })
      }
    } else {
      queryClient.setQueryData(key, data)
    }
  }
}

export function recoverOrRollbackOptimisticMutation({
  error,
  serverCommitted,
  snapshot,
  onRollback,
  invalidators,
  scope,
}) {
  if (!serverCommitted) {
    if (snapshot) restoreCacheSnapshot(snapshot)
    onRollback?.()
    throw error
  }
  // Only roll back the optimistic cache when the server write itself failed.
  // If the server already committed and a later cache step threw, refetch in
  // the background instead of visually un-applying the write.
  console.warn(`[Kosha] ${scope}: post-commit step failed; refetching instead of rolling back`, error)
  if (invalidators?.length) {
    refreshCachesInBackground(invalidators, `${scope} post-commit recovery`)
  }
  return null
}
