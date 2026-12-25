import { useEffect, useRef, useState } from 'react'
import { animate, useReducedMotion } from 'framer-motion'
import { M3_EASE_DECELERATE } from '../../lib/animations'

/**
 * Smoothly rolls a numeric amount whenever `value` changes (e.g., Balance ↔ Safe
 * toggle or live balance updates), while rendering `value` immediately on initial
 * mount and snapping when `prefers-reduced-motion` is enabled.
 */
export default function AnimatedAmount({
  value,
  format,
  renderParts,
  duration = 0.34,
  className = '',
  style,
}) {
  const shouldReduceMotion = useReducedMotion()
  const isFiniteTarget = typeof value === 'number' && Number.isFinite(value)
  const [displayValue, setDisplayValue] = useState(value)
  const currentRef = useRef(isFiniteTarget ? value : 0)
  const hasSeenFiniteRef = useRef(isFiniteTarget)

  useEffect(() => {
    if (!isFiniteTarget || shouldReduceMotion) {
      currentRef.current = isFiniteTarget ? value : 0
      if (isFiniteTarget) hasSeenFiniteRef.current = true
      return undefined
    }

    // First time a finite value arrives (e.g. initial load resolving from null),
    // snap immediately instead of rolling up from 0.
    if (!hasSeenFiniteRef.current) {
      hasSeenFiniteRef.current = true
      currentRef.current = value
      const rafId = requestAnimationFrame(() => setDisplayValue(value))
      return () => cancelAnimationFrame(rafId)
    }

    const from = currentRef.current
    if (from === value) return undefined

    const bothIntegers = Number.isInteger(from) && Number.isInteger(value)
    const controls = animate(from, value, {
      duration,
      ease: M3_EASE_DECELERATE,
      onUpdate: (latest) => {
        const stepped = bothIntegers
          ? Math.round(latest)
          : Math.round(latest * 100) / 100
        currentRef.current = stepped
        setDisplayValue(stepped)
      },
      onComplete: () => {
        currentRef.current = value
        setDisplayValue(value)
      },
    })

    return () => controls.stop()
  }, [value, isFiniteTarget, shouldReduceMotion, duration])

  const effectiveValue = (!isFiniteTarget || shouldReduceMotion || displayValue == null) ? value : displayValue

  if (typeof renderParts === 'function') {
    return (
      <span className={className} style={style}>
        {renderParts(effectiveValue)}
      </span>
    )
  }

  return (
    <span className={className} style={style}>
      {typeof format === 'function' ? format(effectiveValue) : effectiveValue}
    </span>
  )
}
