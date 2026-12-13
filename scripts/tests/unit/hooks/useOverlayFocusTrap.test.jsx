import { render, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import useOverlayFocusTrap from '../../../../src/hooks/useOverlayFocusTrap'

function Overlay({ onClose, label }) {
  const ref = useOverlayFocusTrap(true, { onClose, restoreFocus: false })
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
      <button type="button">{label} action</button>
    </div>
  )
}

describe('useOverlayFocusTrap', () => {
  it('closes only the topmost overlay on Escape', () => {
    const closeParent = vi.fn()
    const closeChild = vi.fn()
    render(
      <>
        <Overlay onClose={closeParent} label="Parent" />
        <Overlay onClose={closeChild} label="Picker" />
      </>
    )

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(closeChild).toHaveBeenCalledTimes(1)
    expect(closeParent).not.toHaveBeenCalled()
  })

  it('closes a single overlay on Escape', () => {
    const onClose = vi.fn()
    render(<Overlay onClose={onClose} label="Only" />)

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('focuses inside md-outlined-text-field Shadow DOM on non-touch devices', () => {
    const innerFocus = vi.fn()
    function FieldOverlay() {
      const ref = useOverlayFocusTrap(true, {
        initialFocusSelector: 'md-outlined-text-field,input,[contenteditable]',
        restoreFocus: false,
      })
      return (
        <div ref={ref} role="dialog" aria-modal="true" tabIndex={-1}>
          <md-outlined-text-field
            ref={(node) => {
              if (node && !node.shadowRoot) {
                const sr = node.attachShadow({ mode: 'open' })
                const inner = document.createElement('input')
                inner.focus = innerFocus
                sr.appendChild(inner)
              }
            }}
          />
        </div>
      )
    }

    render(<FieldOverlay />)
    expect(innerFocus).toHaveBeenCalled()
  })
})
