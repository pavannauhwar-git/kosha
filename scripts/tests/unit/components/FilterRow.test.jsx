import { render } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import FilterRow from '../../../../src/components/common/FilterRow'

describe('FilterRow', () => {
  it('locks scrolling to horizontal axis so tall chip hit areas never scroll vertically', () => {
    const { container } = render(
      <FilterRow className="mb-2">
        <button type="button" className="chip-control">All</button>
      </FilterRow>
    )

    const row = container.firstChild
    expect(row.className).toContain('overflow-x-auto')
    expect(row.className).toContain('overflow-y-hidden')
    expect(row.className).toContain('touch-pan-x')
    expect(row.className).toContain('overscroll-x-contain')
    expect(row.className).toContain('mb-2')
  })
})
