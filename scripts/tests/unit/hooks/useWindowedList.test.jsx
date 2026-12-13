import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import useWindowedList from '../../../../src/hooks/useWindowedList'

describe('useWindowedList', () => {
  it('resets topPadding and bottomPadding to 0 synchronously when resetKey changes', () => {
    const { result, rerender } = renderHook(
      ({ resetKey }) => useWindowedList({ count: 5, estimateSize: 50, enabled: true, resetKey }),
      { initialProps: { resetKey: 'a' } }
    )

    expect(result.current.topPadding).toBe(0)
    expect(result.current.bottomPadding).toBe(0)

    act(() => {
      rerender({ resetKey: 'b' })
    })

    expect(result.current.topPadding).toBe(0)
    expect(result.current.bottomPadding).toBe(0)
    expect(result.current.startIndex).toBe(0)
  })

  it('does not attach window scroll or resize listeners when enabled is false', () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    renderHook(() => useWindowedList({ count: 5, estimateSize: 50, enabled: false, resetKey: 'static' }))

    const eventTypes = addSpy.mock.calls.map(([type]) => type)
    expect(eventTypes).not.toContain('scroll')
    expect(eventTypes).not.toContain('resize')
    addSpy.mockRestore()
  })
})
