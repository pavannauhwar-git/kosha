import { renderHook, act, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const {
  supabaseMock,
  clearPersistedQueryCacheMock,
  readStoredSessionUserMock,
  fetchLinkedUserIdsMock,
  fetchLinkedProfilesMock,
} = vi.hoisted(() => ({
  supabaseMock: {
    auth: {
      onAuthStateChange: vi.fn(),
      getSession: vi.fn(),
      signOut: vi.fn(),
      stopAutoRefresh: vi.fn(),
    },
    from: vi.fn(),
  },
  clearPersistedQueryCacheMock: vi.fn(),
  readStoredSessionUserMock: vi.fn(),
  fetchLinkedUserIdsMock: vi.fn(),
  fetchLinkedProfilesMock: vi.fn(),
}))

vi.mock('../../../../src/lib/supabase.js', () => ({
  supabase: supabaseMock,
}))

vi.mock('../../../../src/lib/queryPersister', () => ({
  clearPersistedQueryCache: clearPersistedQueryCacheMock,
}))

vi.mock('../../../../src/lib/errorReporting.js', () => ({
  setErrorReportingUser: vi.fn(),
  clearErrorReportingUser: vi.fn(),
}))

vi.mock('../../../../src/lib/walletSync.js', () => ({
  fetchLinkedUserIds: fetchLinkedUserIdsMock,
  fetchLinkedProfiles: fetchLinkedProfilesMock,
}))

vi.mock('../../../../src/lib/safeStorage.js', () => ({
  purgeUserScopedKeys: vi.fn(),
  purgeServiceWorkerCaches: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../../../src/lib/invites.js', () => ({
  clearAllPendingInvites: vi.fn(),
}))

vi.mock('../../../../src/lib/storedSession.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readStoredSessionUser: readStoredSessionUserMock,
}))

import { queryClient } from '../../../../src/lib/queryClient'
import { getAuthUserId, clearAuthUser } from '../../../../src/lib/authStore'
import { useActiveWallet, getActiveWalletUserId, clearActiveWallet } from '../../../../src/lib/walletStore'
import { setCacheOwner } from '../../../../src/lib/storedSession'
import { useAuthState } from '../../../../src/hooks/useAuth'

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const wrapper = ({ children }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

describe('useAuthState', () => {
  let authCallback

  beforeEach(() => {
    queryClient.clear()
    clearAuthUser()
    clearActiveWallet()
    setCacheOwner(null)
    authCallback = null

    readStoredSessionUserMock.mockReturnValue(null)
    clearPersistedQueryCacheMock.mockResolvedValue(undefined)
    fetchLinkedUserIdsMock.mockResolvedValue([])
    fetchLinkedProfilesMock.mockResolvedValue([])

    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: null } })
    supabaseMock.auth.signOut.mockResolvedValue({ error: null })
    supabaseMock.auth.onAuthStateChange.mockImplementation((cb) => {
      authCallback = cb
      return { data: { subscription: { unsubscribe: vi.fn() } } }
    })
    supabaseMock.from.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({
            data: { id: USER_A, display_name: 'User A', onboarded: true },
            error: null,
          }),
        }),
      }),
    }))
  })

  it('clears auth and active wallet before purging query cache so mounted observers cannot re-seed old user', async () => {
    let resolvePersistedPurge
    const pendingPersistedPurge = new Promise((resolve) => {
      resolvePersistedPurge = resolve
    })

    const { result } = renderHook(
      () => ({
        auth: useAuthState(),
        activeWallet: useActiveWallet(),
      }),
      { wrapper },
    )

    // Initial sign-in for User A
    await act(async () => {
      await authCallback('INITIAL_SESSION', { user: { id: USER_A, email: 'a@example.com' } })
    })

    expect(getAuthUserId()).toBe(USER_A)
    expect(getActiveWalletUserId()).toBe(USER_A)
    expect(result.current.activeWallet).toBe(USER_A)

    // Slow persisted cache clear during SIGNED_OUT
    clearPersistedQueryCacheMock.mockReturnValueOnce(pendingPersistedPurge)

    let signOutPromise
    act(() => {
      signOutPromise = authCallback('SIGNED_OUT', null)
    })

    // Even before async purge resolves, auth user and active wallet must already be cleared
    expect(() => getAuthUserId()).toThrow('Not signed in')
    expect(getActiveWalletUserId()).toBeNull()

    await act(async () => {
      resolvePersistedPurge()
      await signOutPromise
    })

    expect(() => getAuthUserId()).toThrow('Not signed in')
    expect(getActiveWalletUserId()).toBeNull()
    expect(result.current.auth.user).toBeNull()
  })

  it('completes imperative signOut() cleanly while clearing auth and active wallet before purging', async () => {
    const { result } = renderHook(
      () => ({
        auth: useAuthState(),
        activeWallet: useActiveWallet(),
      }),
      { wrapper },
    )

    await act(async () => {
      await authCallback('INITIAL_SESSION', { user: { id: USER_A } })
    })
    expect(getAuthUserId()).toBe(USER_A)

    supabaseMock.auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: USER_A } } } })
    await act(async () => {
      await result.current.auth.signOut()
    })

    expect(() => getAuthUserId()).toThrow('Not signed in')
    expect(getActiveWalletUserId()).toBeNull()
    expect(result.current.auth.user).toBeNull()
  })

  it('discards stale SIGNED_OUT continuation when a newer SIGNED_IN arrives mid-purge', async () => {
    let resolveStalePurge
    const stalePurge = new Promise((resolve) => {
      resolveStalePurge = resolve
    })

    const { result } = renderHook(
      () => ({
        auth: useAuthState(),
        activeWallet: useActiveWallet(),
      }),
      { wrapper },
    )

    await act(async () => {
      await authCallback('INITIAL_SESSION', { user: { id: USER_A } })
    })
    expect(getAuthUserId()).toBe(USER_A)

    // Start SIGNED_OUT with a stalled persisted cache purge
    clearPersistedQueryCacheMock.mockReturnValueOnce(stalePurge)
    let staleSignOutPromise
    act(() => {
      staleSignOutPromise = authCallback('SIGNED_OUT', null)
    })

    // Before stale SIGNED_OUT resumes, User B signs in
    clearPersistedQueryCacheMock.mockResolvedValue(undefined)
    await act(async () => {
      await authCallback('SIGNED_IN', { user: { id: USER_B } })
    })

    expect(getAuthUserId()).toBe(USER_B)
    expect(getActiveWalletUserId()).toBe(USER_B)

    // Now the stale SIGNED_OUT purge resolves — authSeq guard must ignore its trailing state resets
    await act(async () => {
      resolveStalePurge()
      await staleSignOutPromise
    })

    await waitFor(() => {
      expect(result.current.auth.user?.id).toBe(USER_B)
      expect(getAuthUserId()).toBe(USER_B)
      expect(getActiveWalletUserId()).toBe(USER_B)
    })
  })

  it('discards stale updateDisplayName state writes if the user signed out mid-request', async () => {
    let resolveUpdate
    const pendingUpdate = new Promise((resolve) => { resolveUpdate = resolve })

    const { result } = renderHook(() => useAuthState(), { wrapper })

    await act(async () => {
      await authCallback('INITIAL_SESSION', { user: { id: USER_A } })
    })
    expect(getAuthUserId()).toBe(USER_A)

    supabaseMock.from.mockImplementationOnce(() => ({
      update: () => ({
        eq: () => ({
          select: () => ({
            single: () => pendingUpdate,
          }),
        }),
      }),
    }))

    let updatePromise
    act(() => {
      updatePromise = result.current.updateDisplayName('New Name')
    })

    await act(async () => {
      await authCallback('SIGNED_OUT', null)
    })

    await act(async () => {
      resolveUpdate({ data: { id: USER_A, display_name: 'New Name', onboarded: true }, error: null })
      await updatePromise
    })

    expect(result.current.profile).toBeNull()
  })

  it('treats a missing profile row as null with profileError instead of a truthy object without id (M10)', async () => {
    supabaseMock.from.mockImplementationOnce(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }))

    const { result } = renderHook(() => useAuthState(), { wrapper })

    await act(async () => {
      await authCallback('INITIAL_SESSION', { user: { id: USER_A } })
    })

    await waitFor(() => {
      expect(result.current.profileLoading).toBe(false)
      expect(result.current.profile).toBeNull()
      expect(result.current.profileError).toBeTruthy()
    })
  })
})
