import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { UsersThree, Handshake, ArrowRight, CheckCircle, XCircle } from '@phosphor-icons/react'
import { useAuth } from '../context/AuthContext'
import { captureMutationError } from '../lib/errorReporting'
import { supabase } from '../lib/supabase'
import { previewSplitGroupInviteMutation, consumeSplitGroupInviteMutation } from '../hooks/useSplitwise'
import {
  consumeInviteToken,
  walletInviteReasonMessage,
  PENDING_WALLET_INVITE_KEY,
  PENDING_SPLIT_INVITE_KEY,
  savePendingInvite,
  readPendingInvite,
  clearPendingInvite,
} from '../lib/invites'
import KoshaLogo from '../components/brand/KoshaLogo'
import Button from '../components/ui/Button'
import { createFadeUp, createStagger } from '../lib/animations'

const fadeUp = createFadeUp()
const stagger = createStagger()

export default function InviteLanding() {
  const params = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { user, loading: authLoading, reloadLinkedData } = useAuth()

  // Snapshot the invite token from the URL on first mount and then strip
  // it out of the address bar. Two reasons:
  //   1. Referrer-header leakage — without this, navigating to ANY external
  //      link from this page leaks the (single-use) invite token in the
  //      Referer header.
  //   2. Diagnostics hygiene — `window.location.pathname` is read by
  //      runtimeMonitor, Sentry breadcrumbs, and PWA cache keys; we don't
  //      want the secret embedded in any of those even briefly.
  // Use a lazy state initializer so re-renders never re-read the (now-empty)
  // URL params or access a ref during render.
  const [{ token, splitToken }] = useState(() => ({
    token: params.token || (!params.splitToken && location.pathname === '/join' ? readPendingInvite(PENDING_WALLET_INVITE_KEY) : undefined),
    splitToken: params.splitToken || (location.pathname === '/splitwise/join' ? readPendingInvite(PENDING_SPLIT_INVITE_KEY) : undefined),
  }))

  const isSplitwise = !!splitToken
  const activeToken = splitToken || token
  const cleanPath = isSplitwise ? '/splitwise/join' : '/join'

  const [status, setStatus] = useState(() => {
    if (!activeToken) return 'error'
    return isSplitwise ? 'loading' : 'preview'
  }) // loading, preview, error, success
  const [details, setDetails] = useState(() => {
    if (!activeToken || isSplitwise) return null
    // Wallet linked invite
    // Since we don't have a preview RPC for wallet invites yet,
    // we'll just show a generic "Linked Wallet" invitation
    return {
      type: 'wallet',
      title: 'Linked Wallet',
      subtitle: 'Live Financial Sync',
      icon: <Handshake size={32} weight="duotone" className="text-brand" />,
      data: { token: activeToken },
    }
  })
  const [error, setError] = useState(() => (activeToken ? '' : 'No invite token found.'))
  const [busy, setBusy] = useState(false)
  const navTimerRef = useRef(null)

  useEffect(() => {
    return () => { if (navTimerRef.current) clearTimeout(navTimerRef.current) }
  }, [])

  // One-shot URL cleanup. We deliberately do NOT add `activeToken` as a
  // dependency — we only want this to fire the first time the component
  // mounts with a token present, never again.
  useEffect(() => {
    if (!activeToken) return
    try {
      // Persist the token before clearing the URL so the
      // login/signup flow can still recover it after redirect (Login.jsx
      // and Onboarding.jsx both read these keys).
      const storageKey = isSplitwise ? PENDING_SPLIT_INVITE_KEY : PENDING_WALLET_INVITE_KEY
      savePendingInvite(storageKey, activeToken)
    } catch {
      // sessionStorage / localStorage can throw in private mode or sandboxed
      // iframes — fall through; the invite flow continues via React state.
    }
    if (location.pathname !== cleanPath) {
      navigate(cleanPath, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (authLoading || !activeToken || !isSplitwise) return undefined
    let cancelled = false

    async function loadPreview() {
      try {
        const preview = await previewSplitGroupInviteMutation(activeToken)
        if (cancelled) return
        setDetails({
          type: 'splitwise',
          title: preview.group_name || 'Shared Trip',
          subtitle: 'Group Transfer Sync',
          icon: <UsersThree size={32} weight="duotone" className="text-brand" />,
          data: preview,
        })
        setStatus('preview')
      } catch (e) {
        if (cancelled) return
        console.error('Invite preview failed', e)
        setStatus('error')
        const msg = e.message || ''
        if (msg.includes('idx_split_group_members_group_name_unique')) {
          setError('You are already a member of this group.')
        } else {
          setError(msg || 'This invite link is invalid or has expired.')
        }
      }
    }

    void loadPreview()
    return () => { cancelled = true }
  }, [authLoading, activeToken, isSplitwise])

  const displayStatus = authLoading ? 'loading' : status

  async function handleAccept() {
    if (!user) {
      // Save token and go to login
      const storageKey = isSplitwise ? PENDING_SPLIT_INVITE_KEY : PENDING_WALLET_INVITE_KEY
      savePendingInvite(storageKey, activeToken)
      navigate('/login', { state: { from: cleanPath } })
      return
    }

    setBusy(true)
    try {
      if (isSplitwise) {
        const group = await consumeSplitGroupInviteMutation(activeToken)
        clearPendingInvite(PENDING_SPLIT_INVITE_KEY)
        setStatus('success')
        const openGroupId = group?.id || group?.group_id || null
        navTimerRef.current = setTimeout(() => {
          navigate('/splitwise', {
            replace: true,
            ...(openGroupId ? { state: { openGroupId } } : {}),
          })
        }, 1500)
      } else {
        const result = await consumeInviteToken({
          supabaseClient: supabase,
          inviteToken: activeToken,
          userId: user.id
        })
        if (!result.consumed) throw new Error(walletInviteReasonMessage(result.reason))
        clearPendingInvite(PENDING_WALLET_INVITE_KEY)
        try {
          await reloadLinkedData?.()
        } catch (reloadErr) {
          console.warn('[Kosha] Wallet invite accepted, but linked wallet reload failed:', reloadErr)
        }
        setStatus('success')
        navTimerRef.current = setTimeout(() => { navigate('/', { replace: true }) }, 1500)
      }
    } catch (e) {
      captureMutationError(e, { context: 'inviteLanding:consume' })
      const msg = e.message || ''
      if (msg.includes('idx_split_group_members_group_name_unique')) {
        setError('You are already a member of this group.')
      } else {
        setError(msg || 'Failed to accept invitation.')
      }
      setStatus('error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-dvh bg-kosha-bg px-4 flex flex-col items-center justify-center overscroll-none" style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom)' }}>
      <div className="w-full max-w-[400px] py-12">
        <AnimatePresence mode="wait">
          {displayStatus === 'loading' && (
            <motion.div
              key="loader"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col items-center gap-4"
            >
              <KoshaLogo size={48} className="animate-pulse motion-reduce:animate-none" />
              <p className="text-label text-ink-3 font-medium">Validating invitation...</p>
            </motion.div>
          )}

          {displayStatus === 'preview' && details && (
            <motion.div
              key="preview"
              variants={stagger}
              initial="hidden"
              animate="show"
              className="space-y-4"
            >
              <motion.div variants={fadeUp} className="card p-6">
                {/* ── Header ───────────────────────────────────────────────── */}
                <div className="flex items-center gap-3 mb-6 pb-4 border-b border-kosha-border">
                  <KoshaLogo size={40} />
                  <div className="text-left">
                    <p className="text-[17px] font-bold text-ink leading-tight">Kosha</p>
                    <p className="text-[12px] text-ink-2 mt-0.5">Personal finance, simplified</p>
                  </div>
                </div>

                {/* ── Content ──────────────────────────────────────────────── */}
                <div className="text-center">
                  <div className="flex justify-center mb-6">
                    <img
                      src="/illustrations/invite_hero.webp"
                      alt="Invitation illustration"
                      className="w-48 h-48 object-contain drop-shadow-xl"
                    />
                  </div>

                  <p className="text-caption text-brand font-bold uppercase tracking-widest mb-1">
                    Invitation
                  </p>
                  <h1 className="text-[24px] font-bold text-ink leading-tight mb-2">
                    {details.title}
                  </h1>
                  <p className="text-label text-ink-3">
                    {details.subtitle}
                  </p>

                  <div className="mt-8 pt-6 border-t border-kosha-border">
                    <p className="text-[13px] text-ink-2 mb-6 leading-relaxed">
                      {details.type === 'splitwise'
                        ? 'You have been invited to join this shared trip. All expenses and settlements will stay in sync.'
                        : 'Link your wallet to share transactions, bills, and loans in real-time with your partner.'}
                    </p>

                    {user ? (
                      <Button
                        variant="primary"
                        size="xl"
                        fullWidth
                        onClick={handleAccept}
                        loading={busy}
                        iconRight={<ArrowRight size={18} weight="bold" />}
                      >
                        Accept Invitation
                      </Button>
                    ) : (
                      <div className="flex flex-col gap-3">
                        <Button
                          variant="primary"
                          size="xl"
                          fullWidth
                          onClick={() => {
                            const storageKey = isSplitwise ? PENDING_SPLIT_INVITE_KEY : PENDING_WALLET_INVITE_KEY
                            savePendingInvite(storageKey, activeToken)
                            navigate('/login?mode=signup', { state: { from: cleanPath } })
                          }}
                        >
                          Create Account to Join
                        </Button>
                        <button
                          type="button"
                          onClick={() => {
                            const storageKey = isSplitwise ? PENDING_SPLIT_INVITE_KEY : PENDING_WALLET_INVITE_KEY
                            savePendingInvite(storageKey, activeToken)
                            navigate('/login', { state: { from: cleanPath } })
                          }}
                          className="text-label font-semibold text-accent-text py-2"
                        >
                          Already a member? Sign In
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      clearPendingInvite(isSplitwise ? PENDING_SPLIT_INVITE_KEY : PENDING_WALLET_INVITE_KEY)
                      navigate(user ? '/' : '/login')
                    }}
                    className="mt-4 text-label font-semibold text-ink-3 hover:text-ink transition-colors"
                  >
                    Maybe later
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}

          {displayStatus === 'error' && (
            <motion.div
              key="error"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="card p-8 text-center"
            >
              <div className="mx-auto w-16 h-16 rounded-card bg-expense-bg flex items-center justify-center mb-6">
                <XCircle size={32} weight="duotone" className="text-expense-text" />
              </div>
              <h2 className="text-[20px] font-bold text-ink mb-2">Invitation Error</h2>
              <p className="text-label text-ink-2 mb-8 leading-relaxed">
                {error}
              </p>
              <Button
                variant="secondary"
                size="lg"
                fullWidth
                onClick={() => {
                  clearPendingInvite(isSplitwise ? PENDING_SPLIT_INVITE_KEY : PENDING_WALLET_INVITE_KEY)
                  navigate('/')
                }}
              >
                Back to dashboard
              </Button>
            </motion.div>
          )}

          {displayStatus === 'success' && (
            <motion.div
              key="success"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex flex-col items-center text-center gap-6"
            >
              <div className="w-20 h-20 rounded-full bg-income-bg flex items-center justify-center text-income-text">
                <CheckCircle size={48} weight="fill" />
              </div>
              <div>
                <h2 className="text-[22px] font-bold text-ink mb-2">Welcome aboard!</h2>
                <p className="text-label text-ink-3">Redirecting to your shared workspace...</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
