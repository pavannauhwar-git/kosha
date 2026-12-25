import { describe, it, expect } from 'vitest'
import { classifyRouteTransition, isSubRoute } from '../../../../src/lib/animations'

describe('animations route transition classification', () => {
  it('identifies sub-routes accurately', () => {
    expect(isSubRoute('/bills')).toBe(true)
    expect(isSubRoute('/loans')).toBe(true)
    expect(isSubRoute('/settings')).toBe(true)
    expect(isSubRoute('/guide')).toBe(true)
    expect(isSubRoute('/about')).toBe(true)
    expect(isSubRoute('/report-bug')).toBe(true)
    expect(isSubRoute('/reconciliation')).toBe(true)

    expect(isSubRoute('/')).toBe(false)
    expect(isSubRoute('/transactions')).toBe(false)
    expect(isSubRoute('/monthly')).toBe(false)
    expect(isSubRoute('/analytics')).toBe(false)
    expect(isSubRoute('/obligations')).toBe(false)
    expect(isSubRoute('/splitwise')).toBe(false)
  })

  it('returns none on initial load and same-path navigation, and tab on top-level switches', () => {
    expect(classifyRouteTransition(null, '/')).toBe('none')
    expect(classifyRouteTransition('/', '/')).toBe('none')
    expect(classifyRouteTransition('/', '/transactions')).toBe('tab')
    expect(classifyRouteTransition('/transactions', '/monthly')).toBe('tab')
    expect(classifyRouteTransition('/obligations', '/splitwise')).toBe('tab')
  })

  it('classifies entering a sub-page as push, returning as pop, and browser POP as pop', () => {
    expect(classifyRouteTransition('/obligations', '/bills')).toBe('push')
    expect(classifyRouteTransition('/', '/settings')).toBe('push')
    expect(classifyRouteTransition('/settings', '/about')).toBe('push')
    expect(classifyRouteTransition('/settings', '/about', 'POP')).toBe('pop')

    expect(classifyRouteTransition('/bills', '/obligations')).toBe('pop')
    expect(classifyRouteTransition('/settings', '/')).toBe('pop')
    expect(classifyRouteTransition('/guide', '/transactions')).toBe('pop')
  })
})
