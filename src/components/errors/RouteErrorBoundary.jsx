import React from 'react'
import { Warning } from '@phosphor-icons/react'
import Button from '../ui/Button'
import { captureError } from '../../lib/errorReporting'
import { isChunkLoadError, reloadForChunkError } from '../../lib/chunkReload'

/**
 * Per-route error boundary — catches render errors on individual pages
 * without blowing up the entire app shell (nav, other routes remain intact).
 */
export class RouteErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, errorInfo) {
    if (isChunkLoadError(error) && reloadForChunkError()) return
    captureError(error, {
      context: 'RouteErrorBoundary',
      extra: {
        pathname: this.props.pathname,
        componentStack: errorInfo?.componentStack?.slice(0, 500),
      },
    })
  }

  handleRetry = () => {
    // A failed lazy import is cached by React; only a reload fetches it again.
    if (isChunkLoadError(this.state.error)) {
      window.location.reload()
      return
    }
    this.setState({ hasError: false, error: null })
  }

  handleGoHome = () => {
    window.location.assign('/')
  }

  render() {
    if (this.state.hasError) {
      const isChunkError =
        isChunkLoadError(this.state.error) ||
        this.state.error?.message?.toLowerCase().includes('failed to fetch') ||
        this.state.error?.message?.toLowerCase().includes('network error')

      return (
        <div className="flex flex-col items-center justify-center min-h-[60dvh] px-6 text-center gap-4">
          <div
            className="w-12 h-12 rounded-full flex items-center justify-center bg-warning-bg text-warning-text"
          >
            <Warning size={24} weight="duotone" aria-hidden="true" />
          </div>
          <div>
            <p className="text-[15px] font-semibold text-ink">
              {isChunkError ? 'Could not load this page' : 'Something went wrong'}
            </p>
            <p className="text-[13px] text-ink-3 mt-1 max-w-[280px]">
              {isChunkError
                ? 'Check your connection and try again.'
                : 'This screen hit an unexpected error. Other pages are unaffected.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={this.handleRetry}>
              Try again
            </Button>
            <Button variant="secondary" size="sm" onClick={this.handleGoHome}>
              Go home
            </Button>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
