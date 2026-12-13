import { renderHook, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const {
  useSplitwiseMock,
  deleteGroupMutationMock,
  optimisticallyDeleteSplitGroupMock,
  recordSettlementMutationMock,
  pushToastMock,
} = vi.hoisted(() => ({
  useSplitwiseMock: vi.fn(),
  deleteGroupMutationMock: vi.fn(),
  optimisticallyDeleteSplitGroupMock: vi.fn(),
  recordSettlementMutationMock: vi.fn(),
  pushToastMock: vi.fn(),
}))

vi.mock('../../../../src/context/AuthContext', () => ({
  useAuth: vi.fn(() => ({
    user: { id: 'user-1', email: 'u1@example.com' },
    profile: { display_name: 'User 1' },
  })),
}))

vi.mock('../../../../src/context/ToastContext', () => ({
  useAppToast: vi.fn(() => ({
    pushToast: pushToastMock,
    dismissToast: vi.fn(),
  })),
}))

vi.mock('../../../../src/lib/authStore', () => ({
  getAuthUserId: vi.fn(() => 'user-1'),
}))

vi.mock('../../../../src/lib/walletStore', () => ({
  useActiveWallet: vi.fn(() => 'user-1'),
}))

vi.mock('../../../../src/hooks/useUserCategories', () => ({
  useUserCategories: vi.fn(() => ({ customCategories: [] })),
}))

vi.mock('../../../../src/hooks/useAppMutation', () => ({
  useAppMutation: vi.fn((fn) => ({ mutateAsync: fn, isPending: false })),
}))

vi.mock('../../../../src/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  },
}))

vi.mock('../../../../src/hooks/useSplitwise', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useSplitwise: useSplitwiseMock,
    deleteSplitGroupMutation: deleteGroupMutationMock,
    recordSplitSettlementMutation: recordSettlementMutationMock,
    optimisticallyDeleteSplitGroup: optimisticallyDeleteSplitGroupMock,
  }
})

import { todayStr } from '../../../../src/lib/utils'
import { useSplitwiseLogic } from '../../../../src/hooks/useSplitwiseLogic'

const wrapper = ({ children }) => <MemoryRouter>{children}</MemoryRouter>

describe('useSplitwiseLogic form & delete guards', () => {
  beforeEach(() => {
    deleteGroupMutationMock.mockReset()
    optimisticallyDeleteSplitGroupMock.mockReset()
    recordSettlementMutationMock.mockReset()
    pushToastMock.mockReset()

    useSplitwiseMock.mockReturnValue({
      groups: [{ id: 'g1', name: 'Goa', my_role: 'admin', is_archived: false }],
      members: [
        { id: 'm1', display_name: 'User 1', linked_user_id: 'user-1', is_self: true },
        { id: 'm2', display_name: 'Partner', linked_user_id: 'user-2', is_self: false },
      ],
      groupAccessRows: [{ user_id: 'user-1', role: 'admin' }],
      expenses: [],
      settlements: [],
      balances: [],
      suggestedTransfers: [],
      loading: false,
      groupsLoading: false,
      error: null,
    })
  })

  it('clears stale editSettlement date and note when applying a suggested transfer', () => {
    const { result } = renderHook(() => useSplitwiseLogic(), { wrapper })

    act(() => {
      result.current.setActiveGroupId('g1')
    })

    // First edit an old settlement with custom date and note
    act(() => {
      result.current.openEditSettlement({
        id: 'set-old',
        payer_member_id: 'm2',
        payee_member_id: 'm1',
        amount: 250,
        settled_at: '2025-01-15',
        note: 'Old settlement note',
      })
    })
    expect(result.current.editSettlement?.id).toBe('set-old')
    expect(result.current.settlementForm.settled_at).toBe('2025-01-15')
    expect(result.current.settlementForm.note).toBe('Old settlement note')

    // Now tap a suggested transfer directly
    act(() => {
      result.current.applySuggestedTransfer({
        from: { id: 'm1' },
        to: { id: 'm2' },
        amount: 500,
      })
    })

    expect(result.current.editSettlement).toBeNull()
    expect(result.current.settlementForm).toEqual({
      payer_member_id: 'm1',
      payee_member_id: 'm2',
      amount: '500',
      settled_at: todayStr(),
      note: '',
    })
  })

  it('keeps activeGroupId and Trip Settings open if handleDeleteGroup fails', async () => {
    deleteGroupMutationMock.mockRejectedValueOnce(new Error('Network timeout'))
    const { result } = renderHook(() => useSplitwiseLogic(), { wrapper })

    act(() => {
      result.current.setActiveGroupId('g1')
      result.current.setShowEditGroup(true)
    })

    await act(async () => {
      await result.current.handleDeleteGroup()
    })

    expect(optimisticallyDeleteSplitGroupMock).not.toHaveBeenCalled()
    expect(result.current.activeGroupId).toBe('g1')
    expect(result.current.showEditGroup).toBe(true)
    expect(pushToastMock).toHaveBeenCalled()
  })

  it('prevents closeSheets from closing while a save is in progress', async () => {
    let resolveSettlement
    recordSettlementMutationMock.mockImplementationOnce(
      () => new Promise((resolve) => { resolveSettlement = resolve })
    )

    const { result } = renderHook(() => useSplitwiseLogic(), { wrapper })
    act(() => {
      result.current.setActiveGroupId('g1')
    })
    act(() => {
      result.current.applySuggestedTransfer({ from: { id: 'm1' }, to: { id: 'm2' }, amount: 100 })
    })

    let savePromise
    act(() => {
      savePromise = result.current.handleRecordSettlement()
    })

    expect(result.current.saving).toBe('settlement')

    act(() => {
      result.current.closeSheets()
    })
    // Must stay open while saving
    expect(result.current.showSettlement).toBe(true)

    await act(async () => {
      resolveSettlement({ id: 's-new' })
      await savePromise
    })

    expect(result.current.saving).toBe('')
    expect(result.current.showSettlement).toBe(false)
  })
})
