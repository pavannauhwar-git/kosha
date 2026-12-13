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
    cloneCacheData(queryClient.getQueryData(key) || []),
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
      snap.push([key, cloneCacheData(data ?? null)])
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
    queryClient.setQueryData(key, data)
  }
}
