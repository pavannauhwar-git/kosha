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

  it('classifies initial load and top-level tab switches as tab', () => {
    expect(classifyRouteTransition(null, '/')).toBe('tab')
    expect(classifyRouteTransition('/', '/')).toBe('tab')
    expect(classifyRouteTransition('/', '/transactions')).toBe('tab')
    expect(classifyRouteTransition('/transactions', '/monthly')).toBe('tab')
    expect(classifyRouteTransition('/obligations', '/splitwise')).toBe('tab')
  })

  it('classifies entering a sub-page as push and returning as pop', () => {
    expect(classifyRouteTransition('/obligations', '/bills')).toBe('push')
    expect(classifyRouteTransition('/', '/settings')).toBe('push')
    expect(classifyRouteTransition('/settings', '/about')).toBe('push')

    expect(classifyRouteTransition('/bills', '/obligations')).toBe('pop')
    expect(classifyRouteTransition('/settings', '/')).toBe('pop')
    expect(classifyRouteTransition('/guide', '/transactions')).toBe('pop')
  })
})
