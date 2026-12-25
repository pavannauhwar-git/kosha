import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useDragControls, useReducedMotion } from 'framer-motion'
import { X } from '@phosphor-icons/react'
import useOverlayFocusTrap from '../../hooks/useOverlayFocusTrap'
import { M3_EASE_ACCELERATE, M3_SPRING_SNAPPY } from '../../lib/animations'

// While a sheet is open the keyboard handling pins the page at the top (see
// useKeyboardInset), so remember where the list was and go back there after.
let savedPageScroll = null

function savePageScroll() {
  savedPageScroll = { y: window.scrollY, path: window.location.pathname }
}

function restorePageScroll() {
  const saved = savedPageScroll
  savedPageScroll = null
  if (!saved || saved.path !== window.location.pathname) return
  window.requestAnimationFrame(() => {
    if (Math.abs(window.scrollY - saved.y) > 1) window.scrollTo(0, saved.y)
  })
}

/**
 * Sheet — the single overlay primitive for the app.
 *
 * Replaces every hand-rolled `.sheet-panel`, the MUI SwipeableDrawer wrapper,
 * the Radix dialog in BudgetSheet, and the raw Framer dialogs. It bakes in:
 *   - focus trapping + Escape-to-close + focus restoration (useOverlayFocusTrap)
 *   - touch-aware initial focus (won't auto-pop the mobile keyboard)
 *   - the shared `.sheet-backdrop` / `.sheet-panel` styling + spring animation
 *   - dialog a11y semantics (role="dialog", aria-modal, aria-label)
 *
 * Variants:
 *   - "bottom" (default): full-width bottom sheet (the dominant pattern)
 *   - "center": centered modal dialog (replaces EditProfileNameDialog-style overlays)
 *
 * @param {boolean}  open
 * @param {Function} onClose
 * @param {string}   [title]                 rendered in the header; also the aria-label fallback
 * @param {string}   [ariaLabel]             explicit aria-label (use when there is no visible title)
 * @param {'bottom'|'center'} [variant]
 * @param {boolean}  [dismissOnBackdrop=true] tap-outside to close (set false while saving)
 * @param {boolean}  [showHandle=true]       drag handle (bottom variant only)
 * @param {boolean}  [showClose=true]        header close (X) button
 * @param {string}   [initialFocusSelector]  selector to focus on open (desktop only; touch focuses container)
 * @param {string}   [className]             extra classes on the panel
 * @param {string}   [contentClassName]      classes on the scrollable content wrapper
 * @param {React.ReactNode} children
 */
export default function Sheet({
  open,
  onClose,
  title,
  ariaLabel,
  variant = 'bottom',
  dismissOnBackdrop = true,
  showHandle = true,
  showClose = true,
  initialFocusSelector,
  className = '',
  contentClassName,
  backdropClassName = '',
  trapFocus = true,
  children,
}) {
  const shouldReduceMotion = useReducedMotion()
  const [animationComplete, setAnimationComplete] = useState(false)

  useEffect(() => {
    if (!open) {
      setAnimationComplete(false)
      return
    }

    // Delay focus trap activation so the slide-up transition finishes cleanly
    const delay = shouldReduceMotion ? 0 : 250
    const timer = setTimeout(() => {
      setAnimationComplete(true)
    }, delay)

    return () => clearTimeout(timer)
  }, [open, shouldReduceMotion])

  useEffect(() => {
    if (!open) return undefined
    const root = document.documentElement
    if (!root.classList.contains('sheet-open')) savePageScroll()
    root.classList.add('sheet-open')
    return () => {
      // The closing panel is still in the DOM while it animates out.
      const otherSheets = document.querySelectorAll('.sheet-panel')
      if (otherSheets.length <= 1) {
        root.classList.remove('sheet-open')
        restorePageScroll()
      }
    }
  }, [open])

  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  // Android back (and Escape before the focus trap is active) closes the
  // topmost sheet instead of leaving the page. Browsers keep their own stack
  // of watchers, so a nested picker closes before its parent sheet.
  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof window.CloseWatcher !== 'function') return undefined
    let watcher
    try {
      watcher = new window.CloseWatcher()
    } catch {
      return undefined
    }
    watcher.onclose = () => {
      onCloseRef.current?.()
    }
    return () => watcher.destroy()
  }, [open])

  const sheetRef = useOverlayFocusTrap(open && trapFocus && animationComplete, { onClose, initialFocusSelector })
  const [shakeTrigger, setShakeTrigger] = useState(0)

  const isCenter = variant === 'center'
  const defaultContentClassName = isCenter ? 'px-5 pt-2 pb-5' : 'px-5 pt-2'
  const resolvedContentClassName = contentClassName ?? defaultContentClassName

  const exitTransition = shouldReduceMotion
    ? { duration: 0.01 }
    : { duration: 0.2, ease: M3_EASE_ACCELERATE }
  const enterTransition = shouldReduceMotion
    ? { duration: 0.01 }
    : M3_SPRING_SNAPPY
  const panelClass = isCenter ? 'sheet-panel sheet-panel--center' : 'sheet-panel'
  const enter = isCenter
    ? { initial: { y: 24, opacity: 0 }, animate: { y: 0, opacity: 1, transition: enterTransition }, exit: { y: 20, opacity: 0, transition: exitTransition } }
    : { initial: { y: '100%' }, animate: { y: 0, transition: enterTransition }, exit: { y: '100%', transition: exitTransition } }

  const handleBackdropClick = () => {
    if (!animationComplete) return;
    if (dismissOnBackdrop) {
      onClose()
    } else {
      setShakeTrigger((prev) => prev + 1)
    }
  }

  // The close button and backdrop act on pointer-up (Safari can swallow the
  // click), and the browser then fires a click for the same tap. Handle the
  // tap once; a keyboard click has no pointer-up before it and still works.
  const lastPointerUpRef = useRef(0)
  const handleClosePointerUp = (e) => {
    e.stopPropagation()
    lastPointerUpRef.current = Date.now()
    onClose()
  }
  const handleCloseClick = () => {
    if (Date.now() - lastPointerUpRef.current < 700) return
    onClose()
  }
  const handleBackdropPointerUp = () => {
    lastPointerUpRef.current = Date.now()
    handleBackdropClick()
  }
  const handleBackdropTap = () => {
    if (Date.now() - lastPointerUpRef.current < 700) return
    handleBackdropClick()
  }

  const shakeAnimation = shakeTrigger > 0 && !shouldReduceMotion
    ? (isCenter ? { x: [0, -6, 6, -4, 4, 0] } : { y: [0, -8, 4, -2, 0] })
    : {}

  const shakeTransition = shakeTrigger > 0 && !shouldReduceMotion
    ? {
        ...enter.animate.transition,
        x: { type: 'tween', duration: 0.34, ease: 'easeInOut' },
        y: { type: 'tween', duration: 0.34, ease: 'easeInOut' },
      }
    : enter.animate.transition

  const animateProp = {
    ...enter.animate,
    ...shakeAnimation,
    transition: shakeTransition,
  }

  const dragControls = useDragControls()

  const renderPanel = () => (
    <motion.div
      key="sheet-panel"
      ref={sheetRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || title || 'Dialog'}
      className={`${panelClass} ${className} ${isCenter ? 'pointer-events-auto' : ''}`.trim()}
      initial={enter.initial}
      animate={animateProp}
      exit={enter.exit}
      drag={!isCenter ? 'y' : false}
      dragControls={dragControls}
      dragListener={false}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0, bottom: 0.8 }}
      onDragEnd={(e, info) => {
        if (!isCenter && (info.offset.y > 100 || info.velocity.y > 500)) {
          onClose()
        }
      }}
    >
      <div 
        className="sheet-drag-area" 
        onPointerDown={(e) => {
          if (!isCenter) dragControls.start(e)
        }}
        style={{ touchAction: 'none' }}
      >
        {showHandle && !isCenter && <div className="sheet-handle" />}
        {(title || showClose) && (
          <div className={`mb-5 flex items-center justify-between px-5 ${(!showHandle || isCenter) ? 'pt-5' : 'pt-1'}`}>
            {title ? <h2 className="text-display font-bold text-ink">{title}</h2> : <span />}
            {showClose && (
              <button
                type="button"
                onClick={handleCloseClick}
                onPointerUp={handleClosePointerUp}
                className="close-btn"
                aria-label="Close"
              >
                <X size={16} className="text-ink-3" />
              </button>
            )}
          </div>
        )}
      </div>
      <div className={resolvedContentClassName}>{children}</div>
    </motion.div>
  )

  if (typeof document === 'undefined') return null

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="sheet-backdrop"
          className={`sheet-backdrop ${backdropClassName}`.trim()}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: shouldReduceMotion ? { duration: 0.01 } : { duration: 0.18 } }}
          exit={{ opacity: 0, pointerEvents: 'none', transition: exitTransition }}
          onClick={handleBackdropTap}
          onPointerUp={handleBackdropPointerUp}
        />
      )}
      {open && (
        isCenter ? (
          <motion.div
            key="sheet-center-wrap"
            className="sheet-center-wrap"
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: exitTransition }}
          >
            {renderPanel()}
          </motion.div>
        ) : (
          renderPanel()
        )
      )}
    </AnimatePresence>,
    document.body
  )
}
