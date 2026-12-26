import { useEffect, useState, useRef, useCallback } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { useAuth } from '../../context/AuthContext'
import { getActiveWalletUserId, useActiveWallet } from '../../lib/walletStore'
import { queryClient } from '../../lib/queryClient'
import { supabase } from '../../lib/supabase'
import { recordRuntimeRoute } from '../../lib/runtimeMonitor'
import {
  fetchMonthSummary,
  syncRecurringTransactions,
  balanceAsOfKey,
  fetchBalanceAsOf,
  ALL_TIME_BALANCE_DATE,
  futureTransactionsSummaryKey,
  fetchFutureTransactionSummary,
  inFlightDeletedTxnIds,
} from '../../hooks/useTransactions'
import { M3_SPRING_SNAPPY } from '../../lib/animations'
import { fromRupees, toRupees } from '../../lib/paise'
import { ROUTE_PRELOADERS } from './AppRoutes'
import { NAV, BOTTOM_NAV_HIDE_ON } from './Navigation'

export const DASHBOARD_RECENT_COLUMNS =
  'id, user_id, date, created_at, type, amount, description, category, investment_vehicle, is_repayment, payment_mode, notes, source_transaction_id, linked_split_expense_id, linked_split_settlement_id, linked_bill_id, linked_loan_id'

const _scrollPositions = new Map()

export function ScrollManager() {
  const location = useLocation()
  const navType = useNavigationType()

  useEffect(() => {
    const key = location.key || 'default'

    if (navType === 'POP') {
      const y = _scrollPositions.get(key) ?? 0
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)))
    } else {
      window.scrollTo(0, 0)
    }

    const onScroll = () => { _scrollPositions.set(key, window.scrollY) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [location.key, navType])

  return null
}

export function RuntimeRouteTracker() {
  const location = useLocation()

  useEffect(() => {
    const path = `${location.pathname}${location.search || ''}`
    recordRuntimeRoute(path)
  }, [location.pathname, location.search])

  return null
}

export function RecurringSync() {
  const { user } = useAuth()
  const activeWalletUserId = useActiveWallet()

  useEffect(() => {
    const authUserId = user?.id
    if (!authUserId || activeWalletUserId !== authUserId) return undefined

    let midnightTimer = null
    const run = () => { void syncRecurringTransactions(authUserId) }
    const scheduleMidnight = () => {
      const now = new Date()
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5)
      midnightTimer = setTimeout(() => {
        run()
        scheduleMidnight()
      }, next.getTime() - now.getTime())
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') run()
    }

    run()
    scheduleMidnight()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(midnightTimer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [user?.id, activeWalletUserId])

  return null
}

export function DashboardWarmPrefetch() {
  const { user } = useAuth()
  const activeWalletUserId = useActiveWallet()

  useEffect(() => {
    if (!user?.id) return

    let cancelled = false
    const now = new Date()
    const year = now.getFullYear()
    const month = now.getMonth() + 1
    const todayISO = `${year}-${String(month).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

    const runPrefetch = async () => {
      const targetUserId = activeWalletUserId || getActiveWalletUserId() || user.id
      if (cancelled) return
      try {
        await Promise.all([
          queryClient.prefetchQuery({
            queryKey: ['transactionsRecent', 5, targetUserId],
            queryFn: async () => {
              const { data, error } = await supabase
                .from('transactions')
                .select(DASHBOARD_RECENT_COLUMNS)
                .eq('user_id', targetUserId)
                .order('date', { ascending: false })
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .limit(5)

              if (error) throw error
              return (data || []).filter((r) => !inFlightDeletedTxnIds.has(r.id))
            },
            staleTime: 15 * 1000,
          }),
          queryClient.prefetchQuery({
            queryKey: ['todayExpenses', todayISO, targetUserId],
            queryFn: async () => {
              const { data, error } = await supabase
                .from('transactions')
                .select('amount')
                .eq('user_id', targetUserId)
                .eq('type', 'expense')
                .eq('date', todayISO)

              if (error) throw error
              return toRupees((data || []).reduce((sum, row) => sum + fromRupees(row.amount), 0n))
            },
            staleTime: 30 * 1000,
          }),
          queryClient.prefetchQuery({
            queryKey: ['month', year, month, targetUserId],
            queryFn: () => fetchMonthSummary(year, month, targetUserId),
            staleTime: 30 * 1000,
          }),
          queryClient.prefetchQuery({
            queryKey: balanceAsOfKey(ALL_TIME_BALANCE_DATE, targetUserId),
            queryFn: () => fetchBalanceAsOf(ALL_TIME_BALANCE_DATE, targetUserId),
            staleTime: 30 * 1000,
          }),
          queryClient.prefetchQuery({
            queryKey: futureTransactionsSummaryKey(todayISO, targetUserId),
            queryFn: () => fetchFutureTransactionSummary(todayISO, targetUserId),
            staleTime: 30 * 1000,
          }),
        ])
      } catch (error) {
        if (!cancelled) {
          console.warn('[Kosha] dashboard warm prefetch failed', error)
        }
      }
    }

    const timer = setTimeout(() => {
      if (!cancelled) void runPrefetch()
    }, 150)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [user?.id, activeWalletUserId])

  return null
}

export function EagerChunkPreloader() {
  useEffect(() => {
    const loaders = NAV.map(({ path }) => ROUTE_PRELOADERS[path]).filter(Boolean)
    let handle = null
    const chunkTimers = []

    const run = () => {
      loaders.forEach((load, i) => {
        chunkTimers.push(setTimeout(() => void load().catch(() => { }), i * 80))
      })
    }

    if (typeof requestIdleCallback !== 'undefined') {
      handle = requestIdleCallback(run, { timeout: 4000 })
    } else {
      handle = setTimeout(run, 1500)
    }

    return () => {
      chunkTimers.forEach((t) => clearTimeout(t))
      if (typeof requestIdleCallback !== 'undefined' && handle) {
        cancelIdleCallback(handle)
      } else {
        clearTimeout(handle)
      }
    }
  }, [])

  return null
}

export function QueryErrorRecovery({ inline = false } = {}) {
  const qc = useQueryClient()
  const [hasErrors, setHasErrors] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let timerId = null
    const syncErrorState = () => {
      if (timerId !== null) clearTimeout(timerId)
      timerId = setTimeout(() => {
        timerId = null
        const errored = qc.getQueryCache().findAll({
          predicate: (q) => q.state.status === 'error' && q.getObserversCount() > 0,
        })
        setHasErrors(errored.length > 0)
      }, 0)
    }

    syncErrorState()
    const unsubscribe = qc.getQueryCache().subscribe(syncErrorState)
    return () => {
      if (timerId !== null) clearTimeout(timerId)
      unsubscribe()
    }
  }, [qc])

  useEffect(() => {
    if (!hasErrors) setDismissed(false)
  }, [hasErrors])

  const containerClass = inline
    ? 'pointer-events-auto flex items-center gap-3 bg-ink dark:bg-kosha-bg text-on-grad border border-on-grad/10 px-4 py-3 rounded-card shadow-card-lg w-full backdrop-blur-md'
    : 'fixed bottom-[calc(var(--ds-nav-height)+1rem)] left-4 right-4 flex items-center gap-3 bg-ink dark:bg-kosha-bg text-on-grad border border-on-grad/10 px-4 py-3 rounded-card shadow-card-lg max-w-[400px] mx-auto backdrop-blur-md'

  return (
    <AnimatePresence>
      {hasErrors && !dismissed && (
        <motion.div
          key="query-error-recovery"
          initial={{ opacity: 0, y: 20, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.96 }}
          transition={M3_SPRING_SNAPPY}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={containerClass}
          style={inline ? undefined : { zIndex: 'var(--ds-z-toast)' }}
        >
          <span className="text-[13px] font-medium flex-1">Something didn&apos;t load correctly.</span>
          <button
            type="button"
            onClick={() => {
              qc.refetchQueries({ predicate: (q) => q.state.status === 'error' && q.getObserversCount() > 0 })
              setDismissed(true)
            }}
            className="text-on-grad text-xs font-semibold shrink-0 px-3 py-1.5 rounded-pill bg-on-grad/15 active:bg-on-grad/25"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss retry banner"
            className="text-on-grad/70 hover:text-on-grad text-xs shrink-0 px-1"
          >
            ✕
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function ShellStatusBanners({ inline = false } = {}) {
  const location = useLocation()
  const [isOffline, setIsOffline] = useState(() => {
    if (typeof navigator === 'undefined') return false
    return !navigator.onLine
  })
  const [, setUpdateDismissed] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [swRegistration, setSwRegistration] = useState(null)
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null)
  const [installDismissed, setInstallDismissed] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [installMessage, setInstallMessage] = useState('')
  const installMessageTimerRef = useRef(null)
  const swListenersAttachedRef = useRef(false)

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(swUrl, registration) {
      if (registration) {
        setSwRegistration(registration)
        swListenersAttachedRef.current = true
      }
    },
    onRegisterError(error) {
      console.warn('[Kosha] SW register failed', error)
    },
  })

  useEffect(() => {
    if (!import.meta.env.DEV) return
    if (typeof window === 'undefined') return

    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) {
          void registration.unregister()
        }
      })
    }

    if ('caches' in window) {
      void caches.keys().then((keys) => {
        for (const key of keys) {
          void caches.delete(key)
        }
      })
    }
  }, [])

  const announceInstallMessage = useCallback((message, timeout = 2200) => {
    if (installMessageTimerRef.current) {
      window.clearTimeout(installMessageTimerRef.current)
    }
    setInstallMessage(message)
    installMessageTimerRef.current = window.setTimeout(() => {
      setInstallMessage('')
      installMessageTimerRef.current = null
    }, timeout)
  }, [])

  useEffect(() => {
    // refetchOnReconnect: 'always' (queryClient.js) refreshes the screens in
    // view; invalidating everything here fetched them twice.
    const handleOnline = () => setIsOffline(false)
    const handleOffline = () => setIsOffline(true)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    const handleBeforeInstallPrompt = (event) => {
      event.preventDefault()
      setDeferredInstallPrompt(event)
      setInstallDismissed(false)
    }

    const handleInstalled = () => {
      setDeferredInstallPrompt(null)
      setInstallDismissed(true)
      announceInstallMessage('Kosha installed successfully.')
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    window.addEventListener('appinstalled', handleInstalled)

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
      window.removeEventListener('appinstalled', handleInstalled)
    }
  }, [announceInstallMessage])

  useEffect(() => {
    if (!swRegistration) return undefined

    // update() rejects when offline or when the server is unreachable; the
    // next check retries, so the failure needs no report.
    const checkForUpdate = () => {
      swRegistration.update().catch(() => { })
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') checkForUpdate()
    }
    document.addEventListener('visibilitychange', handleVisibility)

    const intervalId = window.setInterval(checkForUpdate, 30 * 60 * 1000)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.clearInterval(intervalId)
    }
  }, [swRegistration])

  useEffect(() => {
    if (needRefresh) {
      setUpdateDismissed(false)
      setUpdating(false)
    }
  }, [needRefresh])

  useEffect(() => {
    return () => {
      if (installMessageTimerRef.current) {
        window.clearTimeout(installMessageTimerRef.current)
      }
    }
  }, [])

  const navHidden = BOTTOM_NAV_HIDE_ON.some((path) => location.pathname.startsWith(path))
  const bottomClass = navHidden ? 'bottom-4' : 'bottom-[calc(var(--ds-nav-height)+1rem)]'
  const showUpdatePrompt = needRefresh
  const showInstallPrompt = !!deferredInstallPrompt && !installDismissed

  async function handleAppUpdate() {
    setUpdating(true)
    try {
      await updateServiceWorker(true)
      setTimeout(() => {
        window.location.reload()
      }, 1200)
    } catch {
      setUpdating(false)
      announceInstallMessage('Could not update right now. Please retry.')
    }
  }

  async function handleInstall() {
    const prompt = deferredInstallPrompt
    if (!prompt || typeof prompt.prompt !== 'function') return

    setInstalling(true)
    try {
      await prompt.prompt()
      const choice = await prompt.userChoice
      if (choice?.outcome === 'accepted') {
        announceInstallMessage('Install started.')
      } else {
        announceInstallMessage('Install dismissed.', 1800)
      }
    } catch {
      announceInstallMessage('Install is unavailable right now.')
    } finally {
      setInstalling(false)
      setDeferredInstallPrompt(null)
      setInstallDismissed(true)
    }
  }

  const wrapperClass = inline
    ? 'pointer-events-none flex flex-col justify-end gap-2 w-full'
    : `pointer-events-none fixed left-4 right-4 mx-auto max-w-[400px] space-y-2 flex flex-col justify-end ${bottomClass}`

  return (
    <div className={wrapperClass} style={inline ? undefined : { zIndex: 'var(--ds-z-toast)' }}>
      <AnimatePresence>
        {isOffline && (
          <motion.div
            key="shell-offline"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={M3_SPRING_SNAPPY}
            role="status"
            aria-live="polite"
            className="pointer-events-auto flex items-center gap-2 rounded-card border border-warning-border bg-warning-bg px-3 py-2.5 text-warning-text shadow-card"
          >
            <span className="text-[12px] font-semibold">You&apos;re offline. You can browse, but changes need a connection.</span>
          </motion.div>
        )}
        {showUpdatePrompt && (
          <motion.div
            key="shell-update"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={M3_SPRING_SNAPPY}
            className="pointer-events-auto flex items-center gap-2 rounded-card border border-kosha-border bg-kosha-surface px-3 py-2.5 shadow-card"
          >
            <span className="flex-1 text-[12px] leading-snug text-ink-2">
              An update is required to continue.
            </span>
            <button
              type="button"
              onClick={() => { void handleAppUpdate() }}
              disabled={updating}
              className="rounded-pill bg-brand-dark px-3 py-1 text-[11px] font-semibold text-brand-on disabled:opacity-60"
            >
              {updating ? 'Updating…' : 'Update Now'}
            </button>
          </motion.div>
        )}
        {showInstallPrompt && (
          <motion.div
            key="shell-install"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={M3_SPRING_SNAPPY}
            className="pointer-events-auto flex items-center gap-2 rounded-card border border-kosha-border bg-kosha-surface px-3 py-2.5 shadow-card"
          >
            <span className="flex-1 text-[12px] leading-snug text-ink-2">Install Kosha for faster launch and offline shell support.</span>
            <button
              type="button"
              onClick={() => {
                setInstallDismissed(true)
                setDeferredInstallPrompt(null)
              }}
              className="rounded-pill border border-kosha-border bg-kosha-surface-2 px-2.5 py-1 text-[11px] font-semibold text-ink-2"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={() => { void handleInstall() }}
              disabled={installing}
              className="rounded-pill bg-brand-dark px-3 py-1 text-[11px] font-semibold text-brand-on disabled:opacity-60"
            >
              {installing ? 'Installing…' : 'Install'}
            </button>
          </motion.div>
        )}
        {!showInstallPrompt && !isOffline && installMessage && (
          <motion.div
            key="shell-install-msg"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={M3_SPRING_SNAPPY}
            role="status"
            aria-live="polite"
            className="pointer-events-auto rounded-card bg-ink dark:bg-kosha-bg border border-on-grad/10 px-3 py-2.5 text-[12px] font-medium text-on-grad shadow-card"
          >
            {installMessage}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
