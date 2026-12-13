import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('../../../../src/components/ui/Sheet', () => ({
  default: function MockSheet({ open, title, children }) {
    if (!open) return null
    return (
      <div role="dialog" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    )
  },
}))

import PickerNavigator from '../../../../src/components/common/PickerNavigator'

describe('PickerNavigator', () => {
  it('calls onPrev and onNext from navigation arrows', () => {
    const onPrev = vi.fn()
    const onNext = vi.fn()
    const { container } = render(
      <PickerNavigator label="Nov 2026" month={11} year={2026} onPrev={onPrev} onNext={onNext} />
    )

    const buttons = container.querySelectorAll('button')
    fireEvent.click(buttons[0])
    fireEvent.click(buttons[2])

    expect(onPrev).toHaveBeenCalledTimes(1)
    expect(onNext).toHaveBeenCalledTimes(1)
  })

  it('syncs draft month/year from latest props on open and applies selected month', () => {
    const onSelectMonthYear = vi.fn()
    const { rerender } = render(
      <PickerNavigator
        label="Jan 2025"
        mode="month"
        month={1}
        year={2025}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onSelectMonthYear={onSelectMonthYear}
      />
    )

    rerender(
      <PickerNavigator
        label="Oct 2026"
        mode="month"
        month={10}
        year={2026}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onSelectMonthYear={onSelectMonthYear}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Oct 2026/i }))
    expect(screen.getByRole('dialog', { name: 'Jump to month' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Mar' }))
    fireEvent.click(screen.getByText('Apply'))

    expect(onSelectMonthYear).toHaveBeenCalledTimes(1)
    expect(onSelectMonthYear).toHaveBeenCalledWith({ month: 3, year: 2026 })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('syncs draft year in year mode and applies selection', () => {
    const onSelectYear = vi.fn()
    const { rerender } = render(
      <PickerNavigator
        label="2024"
        mode="year"
        year={2024}
        minYear={2020}
        maxYear={2026}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onSelectYear={onSelectYear}
      />
    )

    rerender(
      <PickerNavigator
        label="2025"
        mode="year"
        year={2025}
        minYear={2020}
        maxYear={2026}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onSelectYear={onSelectYear}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /2025/i }))
    expect(screen.getByRole('dialog', { name: 'Jump to year' })).toBeInTheDocument()

    fireEvent.click(screen.getByText('Apply'))
    expect(onSelectYear).toHaveBeenCalledTimes(1)
    expect(onSelectYear).toHaveBeenCalledWith(2025)
  })

  it('closes without invoking callbacks when Cancel is clicked', () => {
    const onSelectMonthYear = vi.fn()
    render(
      <PickerNavigator
        label="Dec 2026"
        mode="month"
        month={12}
        year={2026}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onSelectMonthYear={onSelectMonthYear}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Dec 2026/i }))
    fireEvent.click(screen.getByText('Cancel'))

    expect(onSelectMonthYear).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
