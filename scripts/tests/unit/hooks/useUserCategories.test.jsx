import { renderHook, act, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { supabaseMock } = vi.hoisted(() => ({
  supabaseMock: {
    from: vi.fn(),
  },
}))

vi.mock('../../../../src/lib/supabase.js', () => ({
  supabase: supabaseMock,
}))

import { queryClient } from '../../../../src/lib/queryClient'
import { setAuthUser, clearAuthUser } from '../../../../src/lib/authStore'
import { setActiveWalletUserId, clearActiveWallet } from '../../../../src/lib/walletStore'
import { normalizeCategoryForType, resetCustomCategoriesLoaded } from '../../../../src/lib/categories'
import { useUserCategories } from '../../../../src/hooks/useUserCategories'

const UID = '11111111-1111-4111-8111-111111111111'

const wrapper = ({ children }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

describe('useUserCategories', () => {
  beforeEach(() => {
    queryClient.clear()
    resetCustomCategoriesLoaded()
    setAuthUser({ id: UID })
    queryClient.setQueryData(['kosha-active-wallet'], UID)
  })

  it('preserves custom category IDs while loading and resets on wallet clear or switch', async () => {
    let resolveCategories
    const pendingCategories = new Promise((resolve) => {
      resolveCategories = resolve
    })

    supabaseMock.from.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          order: () => pendingCategories,
        }),
      }),
    }))

    renderHook(() => useUserCategories(), { wrapper })

    // While user_categories is still loading (data === undefined), custom IDs must be preserved
    expect(normalizeCategoryForType('expense', 'custom_pet_care')).toBe('custom_pet_care')

    // Once user_categories resolves (even empty), validation becomes active
    await act(async () => {
      resolveCategories({ data: [], error: null })
    })

    await waitFor(() => {
      expect(normalizeCategoryForType('expense', 'custom_pet_care')).toBe('other')
    })

    // Clearing active wallet/auth resets loaded state again
    act(() => {
      clearAuthUser()
      clearActiveWallet()
    })

    await waitFor(() => {
      expect(normalizeCategoryForType('expense', 'custom_pet_care')).toBe('custom_pet_care')
    })

    // Switching back initializes clean state until next load
    act(() => {
      setAuthUser({ id: UID })
      setActiveWalletUserId(UID)
    })
    expect(normalizeCategoryForType('expense', 'custom_pet_care')).toBe('custom_pet_care')
  })
})
