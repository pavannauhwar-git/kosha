import { AnimatePresence, motion } from 'framer-motion'
import { M3_SPRING_SNAPPY } from '../../lib/animations'

export default function AppToast({ message, onDismiss, action, actionLabel, inline = false }) {
  const positionClass = inline
    ? 'pointer-events-auto flex items-center gap-3 bg-ink dark:bg-kosha-bg backdrop-blur-md text-on-grad border border-on-grad/10 px-4 py-3 rounded-card shadow-apple-card w-full'
    : 'fixed bottom-[calc(var(--ds-nav-height)+1.25rem)] left-4 right-4 flex items-center gap-3 bg-ink dark:bg-kosha-bg backdrop-blur-md text-on-grad border border-on-grad/10 px-4 py-3 rounded-card shadow-apple-card max-w-[400px] mx-auto'

  return (
    <>
      {/* Screen readers only announce changes to a live region that is already
          in the page, so this one stays mounted while the visible toast animates. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {message || ''}
      </div>
      <AnimatePresence>
        {message && (
          <motion.div
            key="app-toast"
            initial={{ opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.96 }}
            transition={M3_SPRING_SNAPPY}
            className={positionClass}
            style={inline ? undefined : { zIndex: 'var(--ds-z-toast)' }}
          >
            <span className="text-[13px] font-medium flex-1" aria-hidden="true">{message}</span>
            {action && (
              <button
                type="button"
                onClick={action}
                className="text-[#A8C7FA] font-semibold text-xs shrink-0 px-2.5 py-1 rounded-pill bg-on-grad/15 active:bg-on-grad/25 active:scale-[0.95] transition-[background-color,transform] duration-150"
              >
                {actionLabel || 'Undo'}
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              className="text-on-grad/70 hover:text-on-grad text-xs font-semibold shrink-0 px-2 py-1 rounded-pill border border-on-grad/20 active:bg-on-grad/5 active:scale-[0.95] transition-[color,background-color,transform] duration-150"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
