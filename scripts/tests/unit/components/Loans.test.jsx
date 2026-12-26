import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '../../../../src/lib/queryClient'

const takenLoan = {
  id: 'loan-taken-1',
  direction: 'taken',
  counterparty: 'Vikram',
  amount: 5000,
  amount_settled: 0,
  interest_rate: 0,
  loan_date: '2026-04-01',
  due_date: '2026-06-01',
  note: '',
  settled: false,
}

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

vi.mock('../../../../src/lib/walletStore', () => ({
  useActiveWallet: () => 'u-1',
}))

vi.mock('../../../../src/lib/authStore', () => ({
  getAuthUserId: () => 'u-1',
}))

vi.mock('../../../../src/context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-1' }, profile: { id: 'u-1', display_name: 'Asha' }, linkedProfiles: [] }),
}))

vi.mock('../../../../src/context/ToastContext', () => ({
  useAppToast: () => ({ pushToast: vi.fn(), dismissToast: vi.fn() }),
}))

vi.mock('../../../../src/hooks/useLoans', () => ({
  useLoans: () => ({
    given: [],
    taken: [takenLoan],
    settled: [],
    loading: false,
    settledLoading: false,
    loadError: null,
    refetch: vi.fn(),
  }),
  addLoanMutation: vi.fn(),
  updateLoanMutation: vi.fn(),
  recordLoanPaymentMutation: vi.fn(),
  deleteLoanMutation: vi.fn(),
  stageLoanDeleteInCache: vi.fn(),
  restoreLoanDeleteInCache: vi.fn(),
}))

vi.mock('../../../../src/hooks/useWindowedList', () => ({
  default: ({ count }) => ({
    containerRef: { current: null },
    startIndex: 0,
    endIndex: count,
    topPadding: 0,
    bottomPadding: 0,
    measureElement: () => {},
    scrollToIndex: vi.fn(),
  }),
}))

import Loans from '../../../../src/components/obligations/Loans'

describe('Loans component', () => {
  beforeEach(() => {
    queryClient.clear()
  })

  it('opens the Add loan sheet with direction set to Taken when the Taken tab is active (M5)', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/loans']}>
          <Loans />
        </MemoryRouter>
      </QueryClientProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /taken/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Add loan' }))

    const dialog = await screen.findByRole('dialog', { name: /add loan/i })
    const takenToggle = within(dialog).getByRole('button', { name: /I Took/i })
    expect(takenToggle.className).toContain('bg-expense-bg')
  })
})
