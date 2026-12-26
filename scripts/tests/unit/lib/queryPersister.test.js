import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockGet = vi.fn()
const mockSet = vi.fn()
const mockDel = vi.fn()

vi.mock('idb-keyval', () => ({
  get: (...args) => mockGet(...args),
  set: (...args) => mockSet(...args),
  del: (...args) => mockDel(...args),
}))

import { queryPersister, clearPersistedQueryCache } from '../../../../src/lib/queryPersister'

describe('queryPersister', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDel.mockResolvedValue(undefined)
  })

  it('re-deletes the persisted cache if a purge occurs while set() is in flight', async () => {
    let resolveSet
    mockSet.mockImplementationOnce(() => new Promise((resolve) => { resolveSet = resolve }))

    const persistPromise = queryPersister.persistClient({ timestamp: 1, clientState: {} })
    // Yield so set() is invoked
    await Promise.resolve()

    await clearPersistedQueryCache()
    expect(mockDel).toHaveBeenCalledTimes(1)

    resolveSet()
    await persistPromise

    expect(mockDel).toHaveBeenCalledTimes(2)
  })
})
