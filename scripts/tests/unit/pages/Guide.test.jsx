import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal()
  const plain = (Tag) => function Plain(props) {
    const rest = { ...props }
    for (const key of ['layoutId', 'initial', 'animate', 'exit', 'transition', 'whileTap', 'whileHover']) {
      delete rest[key]
    }
    return <Tag {...rest} />
  }
  return {
    ...actual,
    motion: { div: plain('div'), span: plain('span'), button: plain('button') },
    AnimatePresence: ({ children }) => children,
    useReducedMotion: () => false,
    useDragControls: () => ({ start: vi.fn() }),
  }
})

import Guide, { getTodayTip } from '../../../../src/pages/Guide'

describe('Guide Page', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('cycles daily tips deterministically across days', () => {
    const day0 = getTodayTip(0)
    const day1 = getTodayTip(8.64e7)
    const day2 = getTodayTip(2 * 8.64e7)
    const day3 = getTodayTip(3 * 8.64e7)

    expect(new Set([day0, day1, day2]).size).toBe(3)
    expect(day3).toBe(day0)
  })

  it('renders the daily tip for the current day', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-13T10:00:00Z'))

    render(
      <MemoryRouter>
        <Guide />
      </MemoryRouter>
    )

    expect(screen.getByText('Kosha Guide')).toBeInTheDocument()
    expect(screen.getByText(getTodayTip())).toBeInTheDocument()
  })
})
