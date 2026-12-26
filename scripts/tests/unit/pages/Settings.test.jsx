import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '../../../../src/lib/queryClient'

const mockSignOut = vi.fn()
const mockReloadLinkedData = vi.fn()

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (_, tag) => ({ children, ...rest }) => {
      const Tag = tag
      return <Tag {...rest}>{children}</Tag>
    },
  }),
  AnimatePresence: ({ children }) => <>{children}</>,
  useDragControls: () => ({ start: vi.fn() }),
  useReducedMotion: () => true,
}))

vi.mock('../../../../src/hooks/useOverlayFocusTrap', () => ({
  default: () => ({ current: null }),
}))

vi.mock('../../../../src/context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', email: 'asha@example.com', app_metadata: { provider: 'email' } },
    profile: { id: 'u-1', display_name: 'Asha', avatar_url: null },
    updateProfile: vi.fn(),
    updatePassword: vi.fn(),
    linkedProfiles: [{ id: 'p-1', display_name: 'Rohan', email: 'rohan@example.com' }],
    reloadLinkedData: mockReloadLinkedData,
    signOut: mockSignOut,
  }),
}))

vi.mock('../../../../src/lib/invites', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    listInvites: vi.fn(async () => []),
  }
})

vi.mock('../../../../src/lib/supabase', () => ({
  supabase: {},
}))

import Settings from '../../../../src/pages/Settings'

describe('Settings page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queryClient.clear()
    document.documentElement.classList.remove('dark')
  })

  it('renders account settings and opens a Sheet (not window.confirm) when unlinking a partner (L12)', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => true)

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/settings']}>
          <Settings />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(await screen.findByText('Asha')).toBeInTheDocument()
    expect(screen.getByText('Rohan')).toBeInTheDocument()

    const unlinkBtn = screen.getByText('Unlink')
    fireEvent.click(unlinkBtn)

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
    expect(confirmSpy).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })
})
