import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '../../../../src/lib/queryClient'

const mockUpdateProfile = vi.fn()
const mockPushToast = vi.fn()

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (_, tag) => ({ children, ...rest }) => {
      const Tag = tag
      return <Tag {...rest}>{children}</Tag>
    },
  }),
  AnimatePresence: ({ children }) => <>{children}</>,
  useReducedMotion: () => true,
}))

vi.mock('../../../../src/context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', user_metadata: {} },
    updateProfile: mockUpdateProfile,
  }),
}))

vi.mock('../../../../src/context/ToastContext', () => ({
  useAppToast: () => ({ pushToast: mockPushToast }),
}))

vi.mock('../../../../src/hooks/useTransactions', () => ({
  saveTransactionMutation: vi.fn(),
}))

import Onboarding from '../../../../src/pages/Onboarding'

function renderOnboarding() {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/onboarding']}>
        <Onboarding />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('Onboarding page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queryClient.clear()
  })

  it('stays on step 1 and shows a toast when saving the display name fails (M9)', async () => {
    mockUpdateProfile.mockRejectedValueOnce(new Error('Network unavailable'))
    const { container } = renderOnboarding()

    const nameEl = container.querySelector('md-outlined-text-field[placeholder="Your first name"]')
    nameEl.value = 'Asha'
    fireEvent(nameEl, new Event('input', { bubbles: true }))
    fireEvent.submit(container.querySelector('form'))

    await waitFor(() => {
      expect(mockUpdateProfile).toHaveBeenCalledWith({ display_name: 'Asha' })
    })
    await waitFor(() => {
      expect(mockPushToast).toHaveBeenCalled()
    })
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument()
    expect(screen.queryByText('Step 2 of 2')).not.toBeInTheDocument()
  })

  it('advances to step 2 when saving the display name succeeds', async () => {
    mockUpdateProfile.mockResolvedValueOnce({ id: 'u-1', display_name: 'Asha' })
    const { container } = renderOnboarding()

    const nameEl = container.querySelector('md-outlined-text-field[placeholder="Your first name"]')
    nameEl.value = 'Asha'
    fireEvent(nameEl, new Event('input', { bubbles: true }))
    fireEvent.submit(container.querySelector('form'))

    expect(await screen.findByText('Step 2 of 2')).toBeInTheDocument()
  })
})
