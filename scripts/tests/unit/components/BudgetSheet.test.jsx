import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { upsertBudgetMock, removeBudgetMock } = vi.hoisted(() => ({
  upsertBudgetMock: vi.fn(),
  removeBudgetMock: vi.fn(),
}))

vi.mock('framer-motion', () => {
  const plain = (Tag) => function Plain(props) {
    const rest = { ...props }
    for (const key of ['initial', 'animate', 'exit', 'transition', 'variants', 'whileTap']) delete rest[key]
    return <Tag {...rest} />
  }
  return {
    motion: { div: plain('div'), button: plain('button') },
    AnimatePresence: ({ children }) => <>{children}</>,
  }
})

vi.mock('../../../../src/hooks/useUserCategories', () => ({
  useUserCategories: vi.fn(() => ({ customCategories: [] })),
}))

vi.mock('../../../../src/hooks/useBudgets', () => ({
  upsertBudget: upsertBudgetMock,
  deleteBudget: removeBudgetMock,
}))

vi.mock('../../../../src/hooks/useAppMutation', () => ({
  useAppMutation: vi.fn((fn) => ({ mutateAsync: fn, isPending: false })),
}))

vi.mock('../../../../src/components/ui/Sheet', () => ({
  default: ({ open, onClose, title, dismissOnBackdrop = true, showClose = true, children }) => (
    open ? (
      <div role="dialog" aria-label={title} data-dismiss={String(dismissOnBackdrop)} data-close={String(showClose)}>
        {showClose && <button type="button" onClick={onClose}>CloseSheet</button>}
        {children}
      </div>
    ) : null
  ),
}))

import BudgetSheet from '../../../../src/components/categories/BudgetSheet'

describe('BudgetSheet', () => {
  beforeEach(() => {
    upsertBudgetMock.mockReset()
    removeBudgetMock.mockReset()
  })

  it('disables all budget rows and blocks sheet close while a budget save is in progress', async () => {
    let resolveSave
    upsertBudgetMock.mockImplementationOnce(() => new Promise((resolve) => { resolveSave = resolve }))

    const onClose = vi.fn()
    render(<BudgetSheet open={true} onClose={onClose} budgets={[]} byCategory={{}} />)

    const allInputs = Array.from(document.querySelectorAll('input[name^="budget-"]'))
    const foodInput = document.querySelector('input[name="budget-food"]')
    const secondInput = allInputs.find((input) => input !== foodInput)

    fireEvent.change(foodInput, { target: { value: '5000' } })
    const setBtn = screen.getByRole('button', { name: 'Set Food & Dining budget' })

    act(() => {
      fireEvent.click(setBtn)
    })

    expect(foodInput).toBeDisabled()
    expect(secondInput).toBeDisabled()

    const dialog = screen.getByRole('dialog', { name: 'Category Budgets' })
    expect(dialog.dataset.dismiss).toBe('false')
    expect(dialog.dataset.close).toBe('false')

    await act(async () => {
      resolveSave({ id: 'b1' })
    })

    expect(foodInput).not.toBeDisabled()
    expect(secondInput).not.toBeDisabled()
  })

  it('shows validation errors on the active row immediately', () => {
    const onClose = vi.fn()
    render(<BudgetSheet open={true} onClose={onClose} budgets={[]} byCategory={{}} />)

    const foodInput = document.querySelector('input[name="budget-food"]')
    fireEvent.change(foodInput, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set Food & Dining budget' }))

    expect(screen.getAllByText(/Amount cannot be zero/i).length).toBeGreaterThanOrEqual(1)
  })
})
