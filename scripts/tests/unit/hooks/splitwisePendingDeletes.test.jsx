import { renderHook, act, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { supabaseMock } = vi.hoisted(() => ({
  supabaseMock: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: {
      getUser: vi.fn(),
    },
  },
}))

vi.mock('../../../../src/lib/supabase.js', () => ({
  supabase: supabaseMock,
}))

vi.mock('../../../../src/lib/auditLog.js', () => ({
  FINANCIAL_EVENT_ACTIONS: {
    SPLIT_EXPENSE_DELETED: 'split_expense_deleted',
    SPLIT_SETTLEMENT_DELETED: 'split_settlement_deleted',
  },
  logFinancialEvent: vi.fn(),
}))

import { queryClient } from '../../../../src/lib/queryClient'
import { setAuthUser } from '../../../../src/lib/authStore'
import {
  useSplitwise,
  optimisticallyDeleteSplitExpense,
  optimisticallyInsertSplitExpense,
  optimisticallyDeleteSplitSettlement,
  deleteSplitSettlementMutation,
} from '../../../../src/hooks/useSplitwise'

const UID = '11111111-1111-4111-8111-111111111111'

const wrapper = ({ children }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

function makeChain(resolveWith) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    delete: () => chain,
    single: () => chain,
    then: (onFulfilled, onRejected) => Promise.resolve(resolveWith()).then(onFulfilled, onRejected),
  }
  return chain
}

describe('Splitwise pending delete refetch protection', () => {
  beforeEach(() => {
    queryClient.clear()
    setAuthUser({ id: UID })
    queryClient.setQueryData(['kosha-active-wallet'], UID)
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: { id: UID } }, error: null })
  })

  it('keeps pending-deleted expenses and settlements hidden across refetches until undone or committed', async () => {
    const exp1 = {
      id: 'exp-1',
      group_id: 'group-1',
      paid_by_member_id: 'm1',
      description: 'Dinner',
      amount: 400,
      split_expense_splits: [
        { member_id: 'm1', share: 200 },
        { member_id: 'm2', share: 200 },
      ],
    }
    const exp2 = {
      id: 'exp-2',
      group_id: 'group-1',
      paid_by_member_id: 'm1',
      description: 'Coffee',
      amount: 120,
      split_expense_splits: [
        { member_id: 'm1', share: 60 },
        { member_id: 'm2', share: 60 },
      ],
    }
    const set1 = {
      id: 'set-1',
      group_id: 'group-1',
      payer_member_id: 'm2',
      payee_member_id: 'm1',
      amount: 200,
    }
    const set2 = {
      id: 'set-2',
      group_id: 'group-1',
      payer_member_id: 'm1',
      payee_member_id: 'm2',
      amount: 50,
    }

    let serverExpenses = [exp1, exp2]
    let serverSettlements = [set1, set2]

    supabaseMock.rpc.mockImplementation((fnName, params) => {
      if (fnName === 'delete_split_settlement_atomic' && params?.p_id) {
        serverSettlements = serverSettlements.filter((s) => s.id !== params.p_id)
        return Promise.resolve({ data: true, error: null })
      }
      return Promise.resolve({ data: false, error: null })
    })

    supabaseMock.from.mockImplementation((table) => {
      if (table === 'split_groups') {
        return makeChain(() => ({ data: [{ id: 'group-1', name: 'Trip', user_id: UID }], error: null }))
      }
      if (table === 'split_group_access') {
        return makeChain(() => ({ data: [{ group_id: 'group-1', role: 'owner', user_id: UID }], error: null }))
      }
      if (table === 'split_group_members') {
        return makeChain(() => ({
          data: [
            { id: 'm1', display_name: 'Me', is_self: true },
            { id: 'm2', display_name: 'Partner', is_self: false },
          ],
          error: null,
        }))
      }
      if (table === 'split_expenses') {
        return makeChain(() => ({ data: serverExpenses, error: null }))
      }
      if (table === 'split_settlements') {
        return {
          ...makeChain(() => ({ data: serverSettlements, error: null })),
          delete: () => ({
            eq: (_col, deletedId) => {
              serverSettlements = serverSettlements.filter((s) => s.id !== deletedId)
              return Promise.resolve({ error: null })
            },
          }),
        }
      }
      return makeChain(() => ({ data: [], error: null }))
    })

    const { result } = renderHook(() => useSplitwise({ groupId: 'group-1' }), { wrapper })

    await waitFor(() => {
      expect(result.current.expenses).toHaveLength(2)
      expect(result.current.settlements).toHaveLength(2)
    })

    // Optimistically delete exp-1 and set-1 (simulating two back-to-back deletes in 7s undo window)
    act(() => {
      optimisticallyDeleteSplitExpense('group-1', 'exp-1')
      optimisticallyDeleteSplitSettlement('group-1', 'set-1')
    })

    await waitFor(() => {
      expect(result.current.expenses.map((e) => e.id)).toEqual(['exp-2'])
      expect(result.current.settlements.map((s) => s.id)).toEqual(['set-2'])
    })

    // Trigger intermediate server refetches while server still contains exp-1 & set-1
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['splitwise', 'expenses', 'group-1'] })
      await queryClient.refetchQueries({ queryKey: ['splitwise', 'settlements', 'group-1'] })
    })

    // Neither exp-1 nor set-1 should resurrect during the pending undo window
    expect(result.current.expenses.map((e) => e.id)).toEqual(['exp-2'])
    expect(result.current.settlements.map((s) => s.id)).toEqual(['set-2'])

    // Undoing exp-1 clears its pending-delete guard and allows refetches to show it again
    act(() => {
      optimisticallyInsertSplitExpense('group-1', exp1)
    })
    await waitFor(() => {
      expect(result.current.expenses.map((e) => e.id)).toEqual(['exp-1', 'exp-2'])
    })

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['splitwise', 'expenses', 'group-1'] })
    })
    await waitFor(() => {
      expect(result.current.expenses.map((e) => e.id)).toEqual(['exp-1', 'exp-2'])
    })

    // Committing settlement deletion deletes on server and clears guard in finally
    let deleted
    await act(async () => {
      deleted = await deleteSplitSettlementMutation('set-1')
    })
    expect(deleted).toBe(true)

    // Post-commit refetch after pendingDeletedSplitSettlementIds is cleared keeps set-1 gone
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['splitwise', 'settlements', 'group-1'] })
    })
    await waitFor(() => {
      expect(result.current.settlements.map((s) => s.id)).toEqual(['set-2'])
    })
  })
})
