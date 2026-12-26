import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className, ...rest }) => <div className={className} {...rest}>{children}</div>,
    p: ({ children, className, ...rest }) => <p className={className} {...rest}>{children}</p>,
  },
  AnimatePresence: ({ children }) => <>{children}</>,
  useDragControls: () => ({ start: vi.fn() }),
  useReducedMotion: () => true,
}))

vi.mock('../../../../src/hooks/useOverlayFocusTrap', () => ({
  default: () => ({ current: null }),
}))

import PixelDatePicker from '../../../../src/components/ui/PixelDatePicker'

describe('PixelDatePicker PageUp / PageDown clamping (L1)', () => {
  it('clamps 31 March PageUp to 28 February in non-leap year 2026', () => {
    const onChange = vi.fn()
    render(<PixelDatePicker value="2026-03-31" onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: /31 Mar 2026/i }))
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'PageUp' })
    fireEvent.keyDown(dialog, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledWith('2026-02-28')
  })

  it('clamps 31 January PageDown to 28 February in non-leap year 2026', () => {
    const onChange = vi.fn()
    render(<PixelDatePicker value="2026-01-31" onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: /31 Jan 2026/i }))
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'PageDown' })
    fireEvent.keyDown(dialog, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledWith('2026-02-28')
  })

  it('clamps 31 March PageUp to 29 February in leap year 2024', () => {
    const onChange = vi.fn()
    render(<PixelDatePicker value="2024-03-31" onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: /31 Mar 2024/i }))
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'PageUp' })
    fireEvent.keyDown(dialog, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledWith('2024-02-29')
  })
})
