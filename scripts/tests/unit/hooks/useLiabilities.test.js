import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { queryClient } from '../../../../src/lib/queryClient'
import { supabase } from '../../../../src/lib/supabase'
import { setAuthUser } from '../../../../src/lib/authStore'
import { MUTATION_RETRY } from '../../../../src/lib/mutationRetry'
import {
  addLiabilityMutation,
  updateLiabilityMutation,
  deleteLiabilityMutation,
  LIABILITY_PENDING_QUERY_KEY,
  LIABILITY_PAID_QUERY_KEY,
} from '../../../../src/hooks/useLiabilities'
import { inFlightDeletedTxnIds } from '../../../../src/hooks/useTransactions'

const UID = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  queryClient.clear()
  setAuthUser({ id: UID })
  queryClient.setQueryData(['kosha-active-wallet'], UID)
  queryClient.setQueryData(LIABILITY_PENDING_QUERY_KEY(UID), [])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('addLiabilityMutation', () => {
  it('sends the optimistic id as the row id so a retried insert cannot create a second bill', async () => {
    const addLiability = vi.fn(async (payload, clientId) => ({ ...payload, id: clientId, paid: false }))
    const created = await addLiabilityMutation(
      { description: 'Internet', amount: 999, due_date: '2026-01-20' },
      { addLiability, invalidateLiabilityCache: vi.fn() },
    )
    const clientId = addLiability.mock.calls[0][1]
    expect(clientId).toMatch(/^[0-9a-f-]{36}$/)
    expect(created.id).toBe(clientId)
    const pending = queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(UID))
    expect(pending.map((row) => row.id)).toEqual([clientId])
  })

  it('uses the caller’s draft id, so tapping Save again after a lost response reuses it', async () => {
    const draftId = '33333333-3333-4333-8333-333333333333'
    const addLiability = vi.fn(async (payload, clientId) => ({ ...payload, id: clientId, paid: false }))
    const deps = { addLiability, invalidateLiabilityCache: vi.fn() }
    await addLiabilityMutation({ id: draftId, description: 'Internet', amount: 999, due_date: '2026-01-20' }, deps)
    await addLiabilityMutation({ id: draftId, description: 'Internet', amount: 999, due_date: '2026-01-20' }, deps)
    expect(addLiability.mock.calls.map((call) => call[1])).toEqual([draftId, draftId])
    expect('id' in addLiability.mock.calls[0][0]).toBe(false)
  })

  it('preserves unloaded paid list as undefined on rollback and keeps committed bill if post-commit cache work fails', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(addLiabilityMutation(
      { description: 'Fail', amount: 100, due_date: '2026-01-20' },
      { addLiability: vi.fn().mockRejectedValue(new Error('insert failed')), invalidateLiabilityCache: vi.fn() },
    )).rejects.toThrow('insert failed')
    expect(queryClient.getQueryData(LIABILITY_PAID_QUERY_KEY(UID))).toBeUndefined()

    const addLiability = vi.fn(async (payload, clientId) => ({ ...payload, id: clientId, paid: false }))
    const invalidateLiabilityCache = vi.fn()
      .mockImplementationOnce(() => {
        throw new Error('post-commit cache error')
      })
      .mockResolvedValue(undefined)

    const res = await addLiabilityMutation(
      { description: 'Committed', amount: 250, due_date: '2026-01-20' },
      { addLiability, invalidateLiabilityCache },
    )
    expect(res).toBeNull()
    expect(queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(UID)).map((row) => row.description)).toEqual(['Committed'])
    warnSpy.mockRestore()
  })

  it('guards updateLiabilityMutation against concurrent double-taps', async () => {
    const bill = { id: 'bill-1', description: 'Rent', amount: 1000, due_date: '2026-02-01', paid: false }
    queryClient.setQueryData(LIABILITY_PENDING_QUERY_KEY(UID), [bill])

    let releaseUpdate
    const pendingQuery = {
      update: () => pendingQuery,
      eq: () => pendingQuery,
      select: () => pendingQuery,
      single: () => new Promise((resolve) => { releaseUpdate = resolve }),
    }
    vi.spyOn(supabase, 'from').mockReturnValueOnce(pendingQuery)

    const first = updateLiabilityMutation('bill-1', { amount: 1200 })
    await Promise.resolve()
    await Promise.resolve()

    await expect(updateLiabilityMutation('bill-1', { amount: 1500 })).rejects.toThrow('OPTIMISTIC_BUSY')

    releaseUpdate({ data: null, error: new Error('update failed') })
    await expect(first).rejects.toThrow('update failed')
    expect(queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(UID))).toEqual([bill])
  })
})

describe('MUTATION_RETRY', () => {
  it('never retries the double-tap guard', () => {
    expect(MUTATION_RETRY(0, new Error('OPTIMISTIC_BUSY'))).toBe(false)
  })

  it('never retries a Postgres constraint error', () => {
    expect(MUTATION_RETRY(0, { code: '23505', message: 'duplicate key' })).toBe(false)
  })

  it('retries a plain network failure once more', () => {
    expect(MUTATION_RETRY(0, new TypeError('Failed to fetch'))).toBe(true)
    expect(MUTATION_RETRY(2, new TypeError('Failed to fetch'))).toBe(false)
  })
})

describe('deleteLiabilityMutation rollback', () => {
  it('clears inFlightDeletedTxnIds when the server delete fails', async () => {
    const paidBill = {
      id: 'bill-paid-1',
      description: 'Power Bill',
      amount: 500,
      due_date: '2026-02-01',
      paid: true,
      linked_transaction_id: 'txn-bill-1',
      payment_txn_created: true,
    }
    queryClient.setQueryData(LIABILITY_PAID_QUERY_KEY(UID), [paidBill])
    queryClient.setQueryData(['transactionsRecent', 5, UID], [
      { id: 'txn-bill-1', user_id: UID, type: 'expense', amount: 500, date: '2026-02-01', linked_bill_id: 'bill-paid-1' },
    ])

    await expect(deleteLiabilityMutation('bill-paid-1', {
      deleteLiability: vi.fn().mockRejectedValue(new Error('delete failed')),
      invalidateLiabilityCache: vi.fn(),
    })).rejects.toThrow('delete failed')

    expect(inFlightDeletedTxnIds.has('txn-bill-1')).toBe(false)
    expect(queryClient.getQueryData(LIABILITY_PAID_QUERY_KEY(UID))).toEqual([paidBill])
  })
})
