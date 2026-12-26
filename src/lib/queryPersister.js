import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { get, set, del } from 'idb-keyval'

const IDB_KEY = 'kosha-rq-cache'
let purgeGeneration = 0

export const queryPersister = createAsyncStoragePersister({
  storage: {
    getItem: (k) => get(k),
    setItem: async (k, v) => {
      const genAtStart = purgeGeneration
      await set(k, v)
      // If a purge happened while set() was in flight, ensure the key stays deleted.
      if (genAtStart !== purgeGeneration) {
        try { await del(k) } catch { /* IDB unavailable */ }
      }
    },
    removeItem: (k) => del(k),
  },
  key: IDB_KEY,
  throttleTime: 1000,
})

// Hard-clear persisted cache. MUST be called from purgeAllUserScopedState()
// on every auth boundary to prevent cross-user data leaks.
export async function clearPersistedQueryCache() {
  purgeGeneration += 1
  try { await del(IDB_KEY) } catch { /* IDB unavailable */ }
}
