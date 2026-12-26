import { AnimatePresence, motion } from 'framer-motion'
import { M3_SPRING_SNAPPY } from '../../lib/animations'

export default function AppToast({ message, onDismiss, action, actionLabel, inline = false }) {
  const positionClass = inline
    ? 'pointer-events-auto flex items-center gap-3 bg-ink dark:bg-kosha-surface-2 backdrop-blur-md text-on-grad dark:text-ink border border-on-grad/10 dark:border-kosha-border-strong px-4 py-3 rounded-card shadow-apple-card w-full'
    : 'fixed bottom-[calc(var(--ds-nav-height)+1.25rem)] left-4 right-4 flex items-center gap-3 bg-ink dark:bg-kosha-surface-2 backdrop-blur-md text-on-grad dark:text-ink border border-on-grad/10 dark:border-kosha-border-strong px-4 py-3 rounded-card shadow-apple-card max-w-[400px] mx-auto'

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
                className="text-[#A8C7FA] dark:text-on-brand-container font-semibold text-xs shrink-0 min-h-[36px] px-3 py-1.5 rounded-pill bg-on-grad/15 dark:bg-brand-container active:bg-on-grad/25 active:scale-[0.95] transition-[background-color,transform] duration-150"
              >
                {actionLabel || 'Undo'}
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              className="text-on-grad/80 hover:text-on-grad dark:text-ink-2 dark:hover:text-ink text-xs font-semibold shrink-0 min-h-[36px] px-3 py-1.5 rounded-pill border border-on-grad/20 dark:border-kosha-border-strong active:bg-on-grad/5 active:scale-[0.95] transition-[color,background-color,transform] duration-150"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
