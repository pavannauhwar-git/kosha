import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { queryClient } from '../../../../src/lib/queryClient'
import { supabase } from '../../../../src/lib/supabase'
import { setAuthUser } from '../../../../src/lib/authStore'
import {
  LOAN_ACTIVE_GIVEN_KEY,
  LOAN_ACTIVE_TAKEN_KEY,
  LOAN_SETTLED_KEY,
  optimisticallyInsertLoan,
  addLoanMutation,
  recordLoanPaymentMutation,
  updateLoanMutation,
} from '../../../../src/hooks/useLoans'

const UID = '11111111-1111-4111-8111-111111111111'

const LOAN = {
  id: 'loan-7',
  direction: 'given',
  counterparty: 'Asha',
  amount: 5000,
  amount_settled: 5000,
  settled: true,
}

beforeEach(() => {
  queryClient.clear()
  setAuthUser({ id: UID })
  queryClient.setQueryData(['kosha-active-wallet'], UID)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('optimisticallyInsertLoan', () => {
  it('puts a settled loan back in the loaded settled list, not an active one', () => {
    queryClient.setQueryData(LOAN_SETTLED_KEY(UID), [{ id: 'loan-1', settled: true }])
    queryClient.setQueryData(LOAN_ACTIVE_GIVEN_KEY(UID), [])

    optimisticallyInsertLoan(LOAN, UID)

    expect(queryClient.getQueryData(LOAN_SETTLED_KEY(UID)).map((row) => row.id)).toEqual(['loan-7', 'loan-1'])
    expect(queryClient.getQueryData(LOAN_ACTIVE_GIVEN_KEY(UID))).toEqual([])
  })

  it('leaves the cache alone for a settled loan when the settled list is not loaded', () => {
    optimisticallyInsertLoan(LOAN, UID)

    expect(queryClient.getQueryData(LOAN_SETTLED_KEY(UID))).toBeUndefined()
    expect(queryClient.getQueryData(LOAN_ACTIVE_GIVEN_KEY(UID))).toBeUndefined()
  })

  it('still adds an active loan to its direction list', () => {
    optimisticallyInsertLoan({ ...LOAN, direction: 'taken', settled: false }, UID)

    expect(queryClient.getQueryData(LOAN_ACTIVE_TAKEN_KEY(UID)).map((row) => row.id)).toEqual(['loan-7'])
    expect(queryClient.getQueryData(LOAN_SETTLED_KEY(UID))).toBeUndefined()
  })
})

describe('loan mutation guards and paise math', () => {
  it('blocks concurrent double-taps on loan mutations and preserves unloaded settled cache on rollback', async () => {
    queryClient.setQueryData(LOAN_ACTIVE_GIVEN_KEY(UID), [])

    let releaseRpc
    const pendingRpc = new Promise((resolve) => { releaseRpc = resolve })
    vi.spyOn(supabase, 'rpc').mockReturnValueOnce(pendingRpc)

    const first = addLoanMutation({
      direction: 'given',
      counterparty: 'Meera',
      amount: 1200,
    })

    await Promise.resolve()
    await expect(updateLoanMutation('loan-1', { counterparty: 'Other' })).rejects.toThrow('OPTIMISTIC_BUSY')

    releaseRpc({ data: null, error: new Error('insert failed') })
    await expect(first).rejects.toThrow('insert failed')
    expect(queryClient.getQueryData(LOAN_ACTIVE_GIVEN_KEY(UID))).toEqual([])
    expect(queryClient.getQueryData(LOAN_SETTLED_KEY(UID))).toBeUndefined()
  })

  it('computes optimistic amount_settled in integer paise without float drift', async () => {
    const loan = {
      id: 'loan-paise',
      direction: 'given',
      counterparty: 'Vikram',
      amount: 100,
      amount_settled: 0.1,
      settled: false,
    }
    queryClient.setQueryData(LOAN_ACTIVE_GIVEN_KEY(UID), [loan])

    let releaseRpc
    vi.spyOn(supabase, 'rpc').mockImplementationOnce(() => new Promise((resolve) => { releaseRpc = resolve }))

    const pending = recordLoanPaymentMutation({ loan, paymentAmount: 0.2, id: 'pay-paise' })
    await vi.waitFor(() => {
      expect(queryClient.getQueryData(LOAN_ACTIVE_GIVEN_KEY(UID))?.[0]?.amount_settled).toBe(0.3)
    })

    releaseRpc({ data: { fully_settled: false, new_amount_settled: 0.3, transaction_id: 'txn-p' }, error: null })
    await pending
  })
})
