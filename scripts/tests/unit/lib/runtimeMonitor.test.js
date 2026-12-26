import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  recordRuntimeRoute,
  getRuntimeDiagnostics,
  clearRuntimeDiagnostics,
} from '../../../../src/lib/runtimeMonitor'

describe('runtimeMonitor clearRuntimeDiagnostics (M17)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearRuntimeDiagnostics()
  })

  it('clears in-memory store, sessionStorage, and cancels pending debounced writes', () => {
    recordRuntimeRoute('/transactions?month=2026-03')
    expect(getRuntimeDiagnostics().recentRoutes.length).toBe(1)

    clearRuntimeDiagnostics()
    vi.runAllTimers()

    expect(getRuntimeDiagnostics().recentRoutes).toEqual([])
    expect(getRuntimeDiagnostics().recentEvents).toEqual([])
    expect(sessionStorage.getItem('kosha:runtime-monitor-v1')).toBeNull()
    vi.useRealTimers()
  })
})
