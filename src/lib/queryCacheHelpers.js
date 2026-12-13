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
  const snap = primaryKeys.map((key) => [
    key,
    cloneCacheData(queryClient.getQueryData(key)),
  ])

  if (balanceKey) {
    const balanceData = queryClient.getQueryData(balanceKey)
    if (typeof balanceData !== 'undefined') {
      snap.push([balanceKey, cloneCacheData(balanceData)])
    }
  }

  const monthKeys = new Set()
  for (const family of [['transactions'], ['transactionsRecent']]) {
    const entries = queryClient.getQueriesData({ queryKey: family })
    for (const [key, data] of entries) {
      snap.push([key, cloneCacheData(data)])
      if (Array.isArray(data)) {
        for (const txn of data) {
          if (txn?.date) {
            const [yStr, mStr] = String(txn.date).split('-')
            const year = Number(yStr)
            const month = Number(mStr)
            if (year && month) {
              monthKeys.add(JSON.stringify(['month', year, month, targetUserId]))
            }
          }
        }
      }
    }
  }

  for (const mKeyStr of monthKeys) {
    const mKey = JSON.parse(mKeyStr)
    const mData = queryClient.getQueryData(mKey)
    if (typeof mData !== 'undefined') {
      snap.push([mKey, cloneCacheData(mData)])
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
