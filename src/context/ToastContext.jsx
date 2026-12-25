import { createContext, useContext, useMemo } from 'react'
import useToast from '../hooks/useToast'
import AppToast from '../components/common/AppToast'

const ToastContext = createContext(null)
const ToastViewContext = createContext(null)

export function ToastProvider({ children, renderToast = true }) {
  const { toast, toastAction, toastActionLabel, pushToast, dismissToast } = useToast()

  const value = useMemo(() => ({ pushToast, dismissToast }), [pushToast, dismissToast])
  const viewValue = useMemo(
    () => ({ message: toast, onDismiss: dismissToast, action: toastAction, actionLabel: toastActionLabel }),
    [toast, dismissToast, toastAction, toastActionLabel]
  )

  return (
    <ToastContext.Provider value={value}>
      <ToastViewContext.Provider value={viewValue}>
        {children}
        {renderToast && (
          <AppToast
            message={toast}
            onDismiss={dismissToast}
            action={toastAction}
            actionLabel={toastActionLabel}
          />
        )}
      </ToastViewContext.Provider>
    </ToastContext.Provider>
  )
}

export function ToastViewport({ inline = false }) {
  const view = useContext(ToastViewContext)
  if (!view) return null
  return (
    <AppToast
      message={view.message}
      onDismiss={view.onDismiss}
      action={view.action}
      actionLabel={view.actionLabel}
      inline={inline}
    />
  )
}

export function useAppToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useAppToast must be used within <ToastProvider>')
  return ctx
}
