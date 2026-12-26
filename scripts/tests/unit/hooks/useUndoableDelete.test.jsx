import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useUndoableDelete, flushAllUndoableDeletes } from '../../../../src/hooks/useUndoableDelete'

describe('useUndoableDelete', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('commits after windowMs and invokes onCommitStart first', async () => {
    const order = []
    const commit = vi.fn(async () => { order.push('commit') })
    const restore = vi.fn()
    const onError = vi.fn()
    const onCommitStart = vi.fn(() => { order.push('start') })

    const { result } = renderHook(() => useUndoableDelete({ commit, restore, onError, windowMs: 2000 }))

    act(() => {
      result.current.schedule('txn-1', { id: 'txn-1' }, onCommitStart)
    })

    expect(commit).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(2000)
    })

    expect(onCommitStart).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledWith('txn-1', { id: 'txn-1' })
    expect(order).toEqual(['start', 'commit'])
    expect(restore).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('undoes a pending delete and restores the snapshot without committing', async () => {
    const commit = vi.fn(async () => {})
    const restore = vi.fn()

    const { result } = renderHook(() => useUndoableDelete({ commit, restore, windowMs: 2000 }))

    act(() => {
      result.current.schedule('txn-1', { id: 'txn-1', amount: 100 })
    })

    let undone
    act(() => {
      undone = result.current.undo('txn-1')
    })

    expect(undone).toBe(true)
    expect(restore).toHaveBeenCalledWith({ id: 'txn-1', amount: 100 })

    await act(async () => {
      vi.advanceTimersByTime(5000)
    })
    expect(commit).not.toHaveBeenCalled()
    expect(result.current.undo('txn-1')).toBe(false)
  })

  it('flushes the previous pending delete when a new id is scheduled', async () => {
    const commit = vi.fn(async () => {})
    const onCommitStart1 = vi.fn()
    const onCommitStart2 = vi.fn()

    const { result } = renderHook(() => useUndoableDelete({ commit, windowMs: 2000 }))

    act(() => {
      result.current.schedule('txn-1', { id: 'txn-1' }, onCommitStart1)
      result.current.schedule('txn-2', { id: 'txn-2' }, onCommitStart2)
    })

    await act(async () => {
      await Promise.resolve()
    })

    expect(onCommitStart1).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledWith('txn-1', { id: 'txn-1' })
    expect(onCommitStart2).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(commit).toHaveBeenCalledWith('txn-2', { id: 'txn-2' })
  })

  it('restores snapshot and calls onError when commit rejects', async () => {
    const err = new Error('delete failed')
    const commit = vi.fn(async () => { throw err })
    const restore = vi.fn()
    const onError = vi.fn()

    const { result } = renderHook(() => useUndoableDelete({ commit, restore, onError, windowMs: 1000 }))

    act(() => {
      result.current.schedule('txn-1', { id: 'txn-1' })
    })

    await act(async () => {
      await result.current.flush()
    })

    expect(restore).toHaveBeenCalledWith({ id: 'txn-1' })
    expect(onError).toHaveBeenCalledWith(err)
  })

  it('flushes pending deletes on visibilitychange hidden, unmount, and flushAllUndoableDeletes', async () => {
    const commit = vi.fn(async () => {})
    const { result, unmount } = renderHook(() => useUndoableDelete({ commit, windowMs: 5000 }))

    act(() => {
      result.current.schedule('txn-vis', { id: 'txn-vis' })
    })
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(commit).toHaveBeenCalledWith('txn-vis', { id: 'txn-vis' })

    act(() => {
      result.current.schedule('txn-all', { id: 'txn-all' })
    })
    await act(async () => {
      await flushAllUndoableDeletes()
    })
    expect(commit).toHaveBeenCalledWith('txn-all', { id: 'txn-all' })

    act(() => {
      result.current.schedule('txn-unmount', { id: 'txn-unmount' })
    })
    await act(async () => {
      unmount()
      await Promise.resolve()
    })
    expect(commit).toHaveBeenCalledWith('txn-unmount', { id: 'txn-unmount' })
  })
})
