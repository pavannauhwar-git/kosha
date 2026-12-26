import { BrowserRouter, useLocation } from 'react-router-dom'
import { useState, useEffect, useMemo } from 'react'
import { MotionConfig } from 'framer-motion'
import { ThemeProvider, CssBaseline } from '@mui/material'
import { getMuiTheme } from './lib/muiTheme'
import { AuthProvider, useAuth } from './context/AuthContext'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { queryPersister } from './lib/queryPersister'
import { queryClient, PERSISTED_CACHE_MAX_AGE, isSearchQueryKey } from './lib/queryClient'
import { useUserCategories } from './hooks/useUserCategories'
import useKeyboardInset from './hooks/useKeyboardInset'
import { ToastProvider, ToastViewport } from './context/ToastContext'

import { AnimatedRoutes, PageFallback } from './components/app/AppRoutes'
import { BottomNav, BOTTOM_NAV_HIDE_ON } from './components/app/Navigation'
import { GlobalRealtimeSync } from './components/app/GlobalRealtimeSync'
import {
  ScrollManager,
  RuntimeRouteTracker,
  DashboardWarmPrefetch,
  RecurringSync,
  EagerChunkPreloader,
  QueryErrorRecovery,
  ShellStatusBanners,
} from './components/app/AppBehaviors'

/** Keeps custom categories registered in the module-level store for all components */
function CustomCategoryLoader() {
  const { user } = useAuth()
  useUserCategories({ enabled: !!user })
  return null
}

function AppContent() {
  const { loading: authLoading } = useAuth()
  const location = useLocation()
  if (authLoading) return <PageFallback pathname={location.pathname} />
  return <AppShell />
}

function AppShell() {
  const location = useLocation()
  const navHidden = BOTTOM_NAV_HIDE_ON.some((path) => location.pathname.startsWith(path))
  const overlayBottomClass = navHidden ? 'bottom-4' : 'bottom-[calc(var(--ds-nav-height)+1rem)]'
  useKeyboardInset()

  // Opt in to modern Navigation API for Predictive Back swipe preview on Android 14+ / Pixel
  useEffect(() => {
    if (typeof window === 'undefined' || !('navigation' in window)) return

    const handleNavigate = (event) => {
      if (event.navigationType === 'traverse' && event.canIntercept) {
        event.intercept({
          async handler() {}
        })
      }
    }

    window.navigation.addEventListener('navigate', handleNavigate)
    return () => {
      window.navigation.removeEventListener('navigate', handleNavigate)
    }
  }, [])

  return (
    <ToastProvider renderToast={false}>
      <div className="relative min-h-dvh flex flex-col bg-kosha-bg">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:top-2 focus:left-2 focus:rounded-pill focus:bg-ink dark:focus:bg-kosha-bg focus:px-4 focus:py-2 focus:text-on-grad focus:shadow-card"
        >
          Skip to content
        </a>
        <ScrollManager />
        <RuntimeRouteTracker />
        <CustomCategoryLoader />
        <EagerChunkPreloader />
        <main id="main-content" role="main" tabIndex={-1} className="flex-1 outline-none">
          <AnimatedRoutes />
        </main>
        <BottomNav />
        <div
          className={`pointer-events-none fixed left-4 right-4 mx-auto max-w-[400px] flex flex-col justify-end gap-2 ${overlayBottomClass}`}
          style={{ zIndex: 'var(--ds-z-toast)' }}
        >
          <ShellStatusBanners inline />
          <QueryErrorRecovery inline />
          <ToastViewport inline />
        </div>
      </div>
    </ToastProvider>
  )
}

export default function App() {
  const [mode, setMode] = useState(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  const muiTheme = useMemo(() => getMuiTheme(mode), [mode])

  useEffect(() => {
    const observer = new MutationObserver(() => {
      const isDark = document.documentElement.classList.contains('dark')
      setMode(isDark ? 'dark' : 'light')
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  return (
    <ThemeProvider theme={muiTheme}>
      <CssBaseline />
      <MotionConfig reducedMotion="user">
        <BrowserRouter>
          <AuthProvider>
            <PersistQueryClientProvider
              client={queryClient}
              persistOptions={{
                persister: queryPersister,
                maxAge: PERSISTED_CACHE_MAX_AGE,
                buster: import.meta.env.VITE_APP_VERSION,
                dehydrateOptions: {
                  shouldDehydrateMutation: () => false,
                  shouldDehydrateQuery: (query) => {
                    const key0 = Array.isArray(query.queryKey) ? query.queryKey[0] : null
                    if (key0 === 'kosha-active-wallet') return false
                    if (isSearchQueryKey(query.queryKey)) return false
                    return query.state.status === 'success'
                  },
                },
              }}
            >
              <GlobalRealtimeSync />
              <DashboardWarmPrefetch />
              <RecurringSync />
              <AppContent />
            </PersistQueryClientProvider>
          </AuthProvider>
        </BrowserRouter>
      </MotionConfig>
    </ThemeProvider>
  )
}
