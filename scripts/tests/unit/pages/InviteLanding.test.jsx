import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import InviteLanding from '../../../../src/pages/InviteLanding'
import {
  PENDING_WALLET_INVITE_KEY,
  PENDING_SPLIT_INVITE_KEY,
  readPendingInvite,
  clearAllPendingInvites,
} from '../../../../src/lib/invites'

const mockReloadLinkedData = vi.fn()
const mockUseAuth = vi.fn()

vi.mock('../../../../src/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}))

const mockPreviewSplitGroupInviteMutation = vi.fn()
const mockConsumeSplitGroupInviteMutation = vi.fn()

vi.mock('../../../../src/hooks/useSplitwise', () => ({
  previewSplitGroupInviteMutation: (...args) => mockPreviewSplitGroupInviteMutation(...args),
  consumeSplitGroupInviteMutation: (...args) => mockConsumeSplitGroupInviteMutation(...args),
}))

const mockConsumeInviteToken = vi.fn()

vi.mock('../../../../src/lib/invites', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    consumeInviteToken: (...args) => mockConsumeInviteToken(...args),
  }
})

vi.mock('../../../../src/lib/errorReporting', () => ({
  captureMutationError: vi.fn(),
}))

vi.mock('../../../../src/lib/supabase', () => ({
  supabase: {},
}))

function LocationSpy({ onLocation }) {
  const location = useLocation()
  onLocation(location)
  return null
}

function renderInvite(initialEntry) {
  let latestLocation = null
  const onLocation = (loc) => { latestLocation = loc }

  const utils = render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <LocationSpy onLocation={onLocation} />
      <Routes>
        <Route path="/join" element={<InviteLanding />} />
        <Route path="/join/:token" element={<InviteLanding />} />
        <Route path="/splitwise/join" element={<InviteLanding />} />
        <Route path="/splitwise/join/:splitToken" element={<InviteLanding />} />
        <Route path="/login" element={<div data-testid="login-page">Login</div>} />
        <Route path="/splitwise" element={<div data-testid="splitwise-page">Splitwise</div>} />
        <Route path="/" element={<div data-testid="home-page">Home</div>} />
      </Routes>
    </MemoryRouter>
  )

  return {
    ...utils,
    getLocation: () => latestLocation,
  }
}

describe('InviteLanding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearAllPendingInvites()
    mockReloadLinkedData.mockResolvedValue(undefined)
    mockUseAuth.mockReturnValue({
      user: null,
      loading: false,
      reloadLinkedData: mockReloadLinkedData,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    clearAllPendingInvites()
  })

  it('shows splitwise preview when signed out, strips token from router location, and omits token from login state', async () => {
    const token = 'secret-split-token-123'
    mockPreviewSplitGroupInviteMutation.mockResolvedValueOnce({
      group_id: null,
      group_name: 'Goa Trip',
      invited_role: 'member',
    })

    const { getLocation } = renderInvite(`/splitwise/join/${token}`)

    expect(await screen.findByText('Goa Trip')).toBeInTheDocument()
    expect(mockPreviewSplitGroupInviteMutation).toHaveBeenCalledWith(token)
    expect(readPendingInvite(PENDING_SPLIT_INVITE_KEY)).toBe(token)
    expect(getLocation().pathname).toBe('/splitwise/join')

    fireEvent.click(screen.getByRole('button', { name: /already a member\? sign in/i }))

    expect(await screen.findByTestId('login-page')).toBeInTheDocument()
    expect(getLocation().pathname).toBe('/login')
    expect(getLocation().search).toBe('')
    expect(getLocation().state).toEqual({ from: '/splitwise/join' })
  })

  it('strips wallet invite token from router location and passes clean path on signup navigation', async () => {
    const token = 'secret-wallet-token-456'

    const { getLocation } = renderInvite(`/join/${token}`)

    expect(await screen.findByText('Linked Wallet')).toBeInTheDocument()
    expect(readPendingInvite(PENDING_WALLET_INVITE_KEY)).toBe(token)
    expect(getLocation().pathname).toBe('/join')

    fireEvent.click(screen.getByText(/create account to join/i))

    expect(await screen.findByTestId('login-page')).toBeInTheDocument()
    expect(getLocation().pathname).toBe('/login')
    expect(getLocation().search).toBe('?mode=signup')
    expect(getLocation().state).toEqual({ from: '/join' })
  })

  it('awaits reloadLinkedData after accepting a wallet invite', async () => {
    const token = 'wallet-accept-token'
    let resolveReload
    const reloadPromise = new Promise((resolve) => { resolveReload = resolve })
    mockReloadLinkedData.mockReturnValueOnce(reloadPromise)
    mockConsumeInviteToken.mockResolvedValueOnce({ consumed: true, inviteId: 'inv-1' })
    mockUseAuth.mockReturnValue({
      user: { id: 'user-1' },
      loading: false,
      reloadLinkedData: mockReloadLinkedData,
    })

    renderInvite(`/join/${token}`)

    fireEvent.click(await screen.findByText(/accept invitation/i))

    await waitFor(() => {
      expect(mockConsumeInviteToken).toHaveBeenCalledWith({
        supabaseClient: expect.anything(),
        inviteToken: token,
        userId: 'user-1',
      })
      expect(mockReloadLinkedData).toHaveBeenCalledTimes(1)
    })

    expect(screen.queryByText('Welcome aboard!')).not.toBeInTheDocument()

    await act(async () => {
      resolveReload()
    })

    expect(await screen.findByText('Welcome aboard!')).toBeInTheDocument()
    expect(readPendingInvite(PENDING_WALLET_INVITE_KEY)).toBeNull()
  })

  it('still succeeds accepting a wallet invite when reloadLinkedData fails', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockReloadLinkedData.mockRejectedValueOnce(new Error('network blip'))
    mockConsumeInviteToken.mockResolvedValueOnce({ consumed: true, inviteId: 'inv-2' })
    mockUseAuth.mockReturnValue({
      user: { id: 'user-1' },
      loading: false,
      reloadLinkedData: mockReloadLinkedData,
    })

    renderInvite('/join/wallet-reload-fail')

    fireEvent.click(await screen.findByText(/accept invitation/i))

    expect(await screen.findByText('Welcome aboard!')).toBeInTheDocument()
    expect(mockReloadLinkedData).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Invitation Error')).not.toBeInTheDocument()
    warnSpy.mockRestore()
  })

  it('navigates to /splitwise with openGroupId after accepting a group invite', async () => {
    mockPreviewSplitGroupInviteMutation.mockResolvedValueOnce({
      group_id: 'group-99',
      group_name: 'Manali',
      invited_role: 'member',
    })
    mockConsumeSplitGroupInviteMutation.mockResolvedValueOnce({ id: 'group-99', name: 'Manali' })
    mockUseAuth.mockReturnValue({
      user: { id: 'user-1' },
      loading: false,
      reloadLinkedData: mockReloadLinkedData,
    })

    const { getLocation } = renderInvite('/splitwise/join/split-accept-token')

    expect(await screen.findByText('Manali')).toBeInTheDocument()

    fireEvent.click(screen.getByText(/accept invitation/i))

    expect(await screen.findByText('Welcome aboard!')).toBeInTheDocument()
    expect(mockConsumeSplitGroupInviteMutation).toHaveBeenCalledWith('split-accept-token')
    expect(readPendingInvite(PENDING_SPLIT_INVITE_KEY)).toBeNull()

    await waitFor(() => {
      expect(screen.getByTestId('splitwise-page')).toBeInTheDocument()
    }, { timeout: 3000 })
    expect(getLocation().pathname).toBe('/splitwise')
    expect(getLocation().state).toEqual({ openGroupId: 'group-99' })
  })
})
