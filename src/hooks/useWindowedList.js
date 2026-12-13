import { useCallback, useEffect, useRef, useState } from 'react'

export default function useWindowedList({
  count,
  estimateSize = 120,
  overscan = 8,
  enabled = true,
  resetKey = '',
  initialCount = 40,
}) {
  const containerRef = useRef(null)
  const sizeByIndexRef = useRef(new Map())
  const rafRef = useRef(0)
  const revisionRafRef = useRef(0)
  const [revision, setRevision] = useState(0)
  const [range, setRange] = useState(() => {
    const initialEnd = enabled ? Math.min(count, initialCount) : count
    return { start: 0, end: initialEnd, topPadding: 0, bottomPadding: 0 }
  })

  const getSize = useCallback((index) => {
    const measured = sizeByIndexRef.current.get(index)
    if (Number.isFinite(measured) && measured > 0) return measured
    return typeof estimateSize === 'function' ? estimateSize(index) : estimateSize
  }, [estimateSize])

  const computeRange = useCallback(() => {
    if (!enabled || count <= 0) {
      setRange((prev) => (
        prev.start === 0 && prev.end === count && prev.topPadding === 0 && prev.bottomPadding === 0
          ? prev
          : { start: 0, end: count, topPadding: 0, bottomPadding: 0 }
      ))
      return
    }

    const currentOffsets = new Array(count + 1)
    currentOffsets[0] = 0
    for (let i = 0; i < count; i++) {
      currentOffsets[i + 1] = currentOffsets[i] + getSize(i)
    }
    const totalSize = currentOffsets[count]

    const buildWindow = (nextStart, nextEnd) => {
      const topPadding = currentOffsets[nextStart]
      const renderedHeight = currentOffsets[nextEnd] - topPadding
      const bottomPadding = Math.max(0, totalSize - topPadding - renderedHeight)
      return { start: nextStart, end: nextEnd, topPadding, bottomPadding }
    }

    const containerEl = containerRef.current
    if (!containerEl) {
      setRange((prev) => {
        const next = buildWindow(0, Math.min(count, Math.max(initialCount, overscan * 2)))
        return prev.start === next.start && prev.end === next.end && prev.topPadding === next.topPadding && prev.bottomPadding === next.bottomPadding
          ? prev
          : next
      })
      return
    }

    const containerTop = containerEl.getBoundingClientRect().top + window.scrollY
    const viewportTop = Math.max(0, window.scrollY - containerTop)
    const viewportBottom = viewportTop + window.innerHeight

    // Binary search for startIndex
    let startIndex = 0
    let low = 0
    let high = count
    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      if (currentOffsets[mid] <= viewportTop) {
        startIndex = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }

    // Binary search for endIndex
    let endIndex = startIndex
    low = startIndex
    high = count
    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      if (currentOffsets[mid] <= viewportBottom) {
        endIndex = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    endIndex = Math.min(count, endIndex + 1)

    const nextStart = Math.max(0, startIndex - overscan)
    const nextEnd = Math.min(count, Math.max(nextStart, endIndex + overscan))

    setRange((prev) => {
      const next = buildWindow(nextStart, nextEnd)
      if (
        prev.start === next.start
        && prev.end === next.end
        && prev.topPadding === next.topPadding
        && prev.bottomPadding === next.bottomPadding
      ) return prev
      return next
    })
  }, [count, enabled, getSize, initialCount, overscan])

  const scheduleComputeRange = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      computeRange()
    })
  }, [computeRange])

  useEffect(() => {
    scheduleComputeRange()
  }, [scheduleComputeRange, revision])

  useEffect(() => {
    if (!enabled) return undefined

    window.addEventListener('scroll', scheduleComputeRange, { passive: true })
    window.addEventListener('resize', scheduleComputeRange)

    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      if (revisionRafRef.current) {
        cancelAnimationFrame(revisionRafRef.current)
        revisionRafRef.current = 0
      }
      window.removeEventListener('scroll', scheduleComputeRange)
      window.removeEventListener('resize', scheduleComputeRange)
    }
  }, [enabled, scheduleComputeRange])

  const lastResetKeyRef = useRef(resetKey)
  useEffect(() => {
    if (resetKey !== lastResetKeyRef.current) {
      lastResetKeyRef.current = resetKey
      sizeByIndexRef.current.clear()
      if (revisionRafRef.current) {
        cancelAnimationFrame(revisionRafRef.current)
        revisionRafRef.current = 0
      }
      setRevision((value) => value + 1)
      setRange({
        start: 0,
        end: enabled ? Math.min(count, initialCount) : count,
        topPadding: 0,
        bottomPadding: 0,
      })
    }
  }, [resetKey, count, enabled, initialCount])

  const measureElement = useCallback((index, node) => {
    if (!enabled || !node) return

    const rect = node.getBoundingClientRect()
    const height = Math.ceil(rect.height)
    if (!Number.isFinite(height) || height <= 0) return

    const previous = sizeByIndexRef.current.get(index)
    if (previous && Math.abs(previous - height) < 1) return

    const estimated = typeof estimateSize === 'function' ? estimateSize(index) : estimateSize
    const oldHeight = previous || estimated

    if (Math.abs(oldHeight - height) < 2) {
      if (!previous) sizeByIndexRef.current.set(index, height)
      return
    }

    sizeByIndexRef.current.set(index, height)
    
    if (rect.bottom < 0 || (!previous && rect.top < 0)) {
      window.scrollBy(0, height - oldHeight)
    }
    
    if (!revisionRafRef.current) {
      revisionRafRef.current = requestAnimationFrame(() => {
        revisionRafRef.current = 0
        setRevision((value) => value + 1)
      })
    }
  }, [enabled, estimateSize])

  const scrollToIndex = useCallback((index, options = {}) => {
    if (!Number.isFinite(index) || index < 0 || index >= count) return

    const containerEl = containerRef.current
    if (!containerEl) return

    const { behavior = 'smooth', block = 'center' } = options

    const containerTop = containerEl.getBoundingClientRect().top + window.scrollY
    let offset = 0
    for (let i = 0; i < index; i++) {
      offset += getSize(i)
    }
    const itemSize = getSize(index)

    let targetTop = containerTop + offset
    if (block === 'center') {
      targetTop -= Math.max(0, (window.innerHeight - itemSize) / 2)
    } else if (block === 'end') {
      targetTop -= Math.max(0, window.innerHeight - itemSize - 24)
    }

    window.scrollTo({ top: Math.max(0, targetTop), behavior })
  }, [count, getSize])

  return {
    containerRef,
    startIndex: range.start,
    endIndex: range.end,
    topPadding: range.topPadding,
    bottomPadding: range.bottomPadding,
    measureElement,
    scrollToIndex,
  }
}
