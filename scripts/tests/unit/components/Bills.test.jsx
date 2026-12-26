import { render, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '../../../../src/lib/queryClient'

const billFixture = {
  id: 'bill-focus-1',
  description: 'Fiber Internet',
  amount: 999,
  due_date: '2026-05-10',
  paid: false,
  is_recurring: false,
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

vi.mock('../../../../src/hooks/useLiabilities', () => ({
  useLiabilities: () => ({
    pending: [billFixture],
    paid: [],
    loading: false,
    pendingLoading: false,
    paidLoading: false,
    loadError: null,
    refetch: vi.fn(),
  }),
  addLiabilityMutation: vi.fn(),
  updateLiabilityMutation: vi.fn(),
  markLiabilityPaidMutation: vi.fn(),
  undoLiabilityPaymentMutation: vi.fn(),
  deleteLiabilityMutation: vi.fn(),
  stageBillDeleteInCache: vi.fn(),
  restoreBillDeleteInCache: vi.fn(),
  LIABILITY_TO_TXN_MODE: {},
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

import Bills from '../../../../src/components/obligations/Bills'

describe('Bills component', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    queryClient.clear()
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('clears the deep-link highlight after 2400ms even after ?focus= is removed (M6)', async () => {
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/bills?focus=bill-focus-1']}>
          <Bills />
        </MemoryRouter>
      </QueryClientProvider>
    )

    await act(async () => {
      await Promise.resolve()
    })

    const billEl = container.querySelector('#bill-bill-focus-1')
    expect(billEl).not.toBeNull()
    expect(billEl.className).toContain('txn-focus-highlight')

    await act(async () => {
      vi.advanceTimersByTime(2500)
    })

    expect(container.querySelector('#bill-bill-focus-1').className).not.toContain('txn-focus-highlight')
  })
})
