import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockUseReducedMotion, mockAnimate } = vi.hoisted(() => ({
  mockUseReducedMotion: vi.fn(() => false),
  mockAnimate: vi.fn((from, to, opts) => {
    opts?.onUpdate?.(to)
    opts?.onComplete?.()
    return { stop: vi.fn() }
  }),
}))

vi.mock('framer-motion', () => ({
  useReducedMotion: mockUseReducedMotion,
  animate: mockAnimate,
}))

import AnimatedAmount from '../../../../src/components/ui/AnimatedAmount'

describe('AnimatedAmount', () => {
  beforeEach(() => {
    mockUseReducedMotion.mockReturnValue(false)
    mockAnimate.mockClear()
  })

  it('renders initial formatted value immediately without starting from zero', () => {
    render(<AnimatedAmount value={12500} format={(v) => `₹${v}`} />)
    expect(screen.getByText('₹12500')).toBeInTheDocument()
    expect(mockAnimate).not.toHaveBeenCalled()
  })

  it('animates smoothly when numeric value changes', () => {
    const { rerender } = render(<AnimatedAmount value={1000} format={(v) => `₹${v}`} />)
    rerender(<AnimatedAmount value={2500} format={(v) => `₹${v}`} />)

    expect(mockAnimate).toHaveBeenCalledTimes(1)
    expect(mockAnimate.mock.calls[0][0]).toBe(1000)
    expect(mockAnimate.mock.calls[0][1]).toBe(2500)
    expect(screen.getByText('₹2500')).toBeInTheDocument()
  })

  it('snaps immediately without calling animate when reduced motion is enabled', () => {
    mockUseReducedMotion.mockReturnValue(true)
    const { rerender } = render(<AnimatedAmount value={1000} format={(v) => `₹${v}`} />)
    rerender(<AnimatedAmount value={2500} format={(v) => `₹${v}`} />)

    expect(mockAnimate).not.toHaveBeenCalled()
    expect(screen.getByText('₹2500')).toBeInTheDocument()
  })

  it('supports custom renderParts output', () => {
    render(
      <AnimatedAmount
        value={420}
        renderParts={(val) => (
          <>
            <span>₹{val}</span>
            <span>.00</span>
          </>
        )}
      />
    )
    expect(screen.getByText('₹420')).toBeInTheDocument()
    expect(screen.getByText('.00')).toBeInTheDocument()
  })
})
