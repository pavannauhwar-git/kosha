import { useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { useAuth } from '../context/AuthContext'
import { queryClient } from '../lib/queryClient'
import { getAuthUserId } from '../lib/authStore'
import { C } from '../lib/colors'
import { saveTransactionMutation } from '../hooks/useTransactions'
import { EXPENSE_CATEGORIES } from '../lib/categories'
import CategoryIcon from '../components/categories/CategoryIcon'
import KoshaLogo from '../components/brand/KoshaLogo'
import { createFadeUp, createStagger } from '../lib/animations'
import { useAppMutation } from '../hooks/useAppMutation'
import Button from '../components/ui/Button'
import Input from '../components/ui/Input'

import { useAppToast } from '../context/ToastContext'
import { toToastMessage } from '../lib/errorTaxonomy'
import { todayStr } from '../lib/utils'
import { resolvePostAuthPath } from '../lib/invites'
import { sanitizeAmountInput, validateAmount } from '../lib/validateAmount.js'


const fadeUp = createFadeUp()
const stepStagger = createStagger()

const EXPENSE_CATS = EXPENSE_CATEGORIES

// ── Step indicator — green pills ──────────────────────────────────────────
function StepDots({ current, total }) {
  const shouldReduceMotion = useReducedMotion()
  return (
    <div className="flex items-center justify-center gap-2 mb-8 mt-6">
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          className={`h-1.5 rounded-pill ${shouldReduceMotion ? '' : 'transition-[width,background-color] duration-[250ms] ease-[cubic-bezier(0.05,0.7,0.1,1)]'}`}
          style={{
            width: i === current ? 20 : 6,
            background: i === current ? C.brand : C.brandBorder,
          }}
        />
      ))}
    </div>
  )
}

// ── Step 1 — Name ─────────────────────────────────────────────────────────
function StepName({ onNext, isSaving = false }) {
  const { user } = useAuth()
  const [name, setName] = useState(
    user?.user_metadata?.full_name?.split(' ')[0] || ''
  )

  return (
    <motion.div
      key="step-name"
      variants={stepStagger}
      initial="hidden" animate="show"
      className="flex flex-col"
    >
      <motion.p variants={fadeUp} className="text-caption text-ink-3 font-medium mb-2">
        Step 1 of 2
      </motion.p>
      <motion.h2 variants={fadeUp} className="text-display font-bold text-ink tracking-tight mb-2">
        What should we call you?
      </motion.h2>
      <motion.p variants={fadeUp} className="text-label text-ink-3 mb-8">
        This appears on your dashboard greeting.
      </motion.p>

      <motion.div variants={fadeUp} className="mb-3">
        <form onSubmit={e => { e.preventDefault(); if (name.trim() && !isSaving) onNext(name.trim()) }}>
          <Input
            placeholder="Your first name"
            value={name}
            disabled={isSaving}
            onChange={e => setName(e.target.value)}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- wizard step: user actively navigated here, single-input screen
            autoFocus
            enterKeyHint="next"
          />
        </form>
      </motion.div>

      <motion.div variants={fadeUp}>
        <Button
          variant="primary"
          size="md"
          fullWidth
          onClick={() => onNext(name.trim())}
          disabled={!name.trim() || isSaving}
          loading={isSaving}
        >
          {isSaving ? 'Saving…' : 'Continue'}
        </Button>
      </motion.div>
    </motion.div>
  )
}

// ── Step 3 — First transaction ────────────────────────────────────────────
function StepFirstTransaction({ onFinish, onSkip, isFinishing = false, onSavingChange }) {
  const [amount,   setAmount]   = useState('')
  const [desc,     setDesc]     = useState('')
  const [category, setCategory] = useState('food')
  const [txnType,  setTxnType]  = useState('expense')
  const [error,    setError]    = useState(null)
  const [savedFirstTxn, setSavedFirstTxn] = useState(false)

  const saveTransaction = useAppMutation(saveTransactionMutation, { context: 'onboarding:firstTransaction' })

  const draftIdRef = useRef(null)
  if (!draftIdRef.current) draftIdRef.current = crypto.randomUUID()
  const isSubmitting = useRef(false)
  const busy = saveTransaction.isPending || isFinishing

  async function handleSave() {
    if (isSubmitting.current || busy) return
    if (!savedFirstTxn) {
      if (!amount || !desc.trim()) return
      const amountValidation = validateAmount(amount, { allowZero: false })
      if (!amountValidation.ok) {
        setError(amountValidation.error)
        return
      }
      isSubmitting.current = true
      onSavingChange?.(true)
      setError(null)
      try {
        await saveTransaction.mutateAsync({
          clientId: draftIdRef.current,
          payload: {
            date:         todayStr(),
            type:         txnType,
            description:  desc.trim(),
            amount:       Number(amountValidation.paise) / 100,
            category:     txnType === 'expense' ? category : 'salary',
            is_repayment: false,
            payment_mode: 'upi',
          },
        })
        draftIdRef.current = null
        setSavedFirstTxn(true)
        await onFinish()
      } catch (e) {
        setError(e.message)
      } finally {
        isSubmitting.current = false
        onSavingChange?.(false)
      }
      return
    }

    isSubmitting.current = true
    setError(null)
    try {
      await onFinish()
    } finally {
      isSubmitting.current = false
    }
  }

  return (
    <motion.div
      key="step-txn"
      variants={stepStagger}
      initial="hidden" animate="show"
      className="flex flex-col"
    >
      <motion.p variants={fadeUp} className="text-caption text-ink-3 font-medium mb-2">
        Step 2 of 2
      </motion.p>
      <motion.h2 variants={fadeUp} className="text-display font-bold text-ink tracking-tight mb-2">
        Add your first transaction
      </motion.h2>
      <motion.p variants={fadeUp} className="text-label text-ink-3 mb-8">
        Start with something recent so your dashboard can calibrate correctly.
      </motion.p>

      <motion.div variants={fadeUp} className="grid grid-cols-2 gap-2 mb-3">
        <motion.button
          type="button"
          disabled={busy || savedFirstTxn}
          onClick={() => setTxnType('expense')}
          whileTap={{ scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 400, damping: 22 }}
          className={`h-10 rounded-card text-[12px] font-semibold border transition-colors duration-150 disabled:opacity-50 ${
            txnType === 'expense'
              ? 'bg-expense-bg text-expense-text border-expense-border'
              : 'bg-kosha-surface text-ink-3 border-kosha-border'
          }`}
        >
          I spent
        </motion.button>
        <motion.button
          type="button"
          disabled={busy || savedFirstTxn}
          onClick={() => setTxnType('income')}
          whileTap={{ scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 400, damping: 22 }}
          className={`h-10 rounded-card text-[12px] font-semibold border transition-colors duration-150 disabled:opacity-50 ${
            txnType === 'income'
              ? 'bg-income-bg text-income-text border-income-border'
              : 'bg-kosha-surface text-ink-3 border-kosha-border'
          }`}
        >
          I received
        </motion.button>
      </motion.div>

      <motion.div variants={fadeUp} className="mb-3">
        <form onSubmit={e => { e.preventDefault(); handleSave(); }} className="space-y-3">
          <Input
            type="text"
            inputMode="decimal"
            placeholder="Amount"
            value={amount}
            disabled={busy || savedFirstTxn}
            onChange={e => {
              const clean = sanitizeAmountInput(e.target.value)
              if (clean !== null) setAmount(clean)
            }}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- wizard step: user actively navigated here, single-input screen
            autoFocus
            enterKeyHint="next"
          />
          <Input
            placeholder={txnType === 'expense' ? 'What was it for?' : 'Where did it come from?'}
            value={desc}
            disabled={busy || savedFirstTxn}
            onChange={e => setDesc(e.target.value)}
            enterKeyHint="done"
          />
        </form>
      </motion.div>

      {txnType === 'expense' && (
        <motion.div variants={fadeUp} className="grid grid-cols-4 gap-2 mb-5 max-h-64 overflow-y-auto">
          {EXPENSE_CATS.map(cat => (
            <motion.button
              key={cat.id}
              type="button"
              disabled={busy || savedFirstTxn}
              onClick={() => setCategory(cat.id)}
              whileTap={{ scale: 0.93 }}
              animate={category === cat.id ? { scale: [1, 1.1, 1] } : { scale: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 18 }}
              className={`flex flex-col items-center gap-1 p-2 rounded-card border transition-colors duration-150 disabled:opacity-50
                ${category === cat.id
                  ? 'border-brand bg-brand-container'
                  : 'border-kosha-border bg-kosha-surface'}`}
            >
              <CategoryIcon categoryId={cat.id} size={16} />
              <span className="text-[11px] font-medium text-ink-3 text-center leading-tight truncate w-full">
                {cat.label.split(' ')[0]}
              </span>
            </motion.button>
          ))}
        </motion.div>
      )}

      {error && (
        <p className="text-caption text-expense-text mb-3" role="alert" aria-live="polite">{error}</p>
      )}

      <motion.div variants={fadeUp} className="mb-3">
        <Button
          variant="primary"
          size="md"
          fullWidth
          onClick={handleSave}
          disabled={(!savedFirstTxn && (!amount || !desc.trim())) || busy}
          loading={busy}
        >
          {saveTransaction.isPending ? 'Saving…' : (savedFirstTxn ? 'Continue to dashboard' : 'Add & go to dashboard')}
        </Button>
      </motion.div>

      <motion.div variants={fadeUp}>
        <Button
          variant="ghost"
          size="md"
          fullWidth
          onClick={onSkip}
          disabled={busy}
        >
          Skip — go to dashboard
        </Button>
      </motion.div>
    </motion.div>
  )
}

// ── Main Onboarding page ──────────────────────────────────────────────────
export default function Onboarding() {
  const navigate = useNavigate()
  const { profile, updateProfile } = useAuth()

  const [step,   setStep]   = useState(0)
  const [finishError, setFinishError] = useState('')
  const [savingTxn, setSavingTxn] = useState(false)
  const savingNameRef = useRef(false)
  const { pushToast } = useAppToast()

  const updateProfileMutation = useAppMutation(updateProfile, { context: 'onboarding:saveProfile' })
  const finishMutation = useAppMutation(updateProfile, { context: 'onboarding:finish' })

  // If already onboarded (e.g. user navigated here manually), send to dashboard
  // Use an effect so we don't navigate before render
  // (AuthGuard also handles this, but being explicit avoids flash)

  async function handleNameNext(displayName) {
    if (savingNameRef.current || updateProfileMutation.isPending) return
    savingNameRef.current = true
    try {
      await updateProfileMutation.mutateAsync({ display_name: displayName })
    } catch (e) {
      pushToast(toToastMessage(e, 'Could not save profile details.'))
    } finally {
      savingNameRef.current = false
    }
    setStep(1)
  }

  async function finish() {
    if (finishMutation.isPending) return
    try {
      // ── Optimistic cache patch ────────────────────────────────────────────
      // Google OAuth fires a *second* SIGNED_IN event after token exchange,
      // which triggers loadProfile() → queryClient.fetchQuery(). If that
      // re-fetch completes after updateProfile()'s setProfile() call but
      // reads stale DB data (onboarded: false), it silently overwrites the
      // update and leaves the user stuck on /onboarding forever.
      //
      // Fix: patch the query cache with onboarded:true BEFORE the DB await.
      // queryClient.fetchQuery without staleTime:0 returns cached data, so
      // any concurrent loadProfile re-fetch will see this patch and bail out
      // of the network call — the overwrite can't happen.
      try {
        const userId = getAuthUserId()
        const cacheKey = ['user-profile', userId]
        const cached = queryClient.getQueryData(cacheKey)
        if (cached) {
          queryClient.setQueryData(cacheKey, { ...cached, onboarded: true })
        }
      } catch {
        // authStore not ready — non-fatal, the DB call below still runs
      }

      // If testing UI and already onboarded, skip the DB update to prevent 403 Forbidden
      if (!profile?.onboarded) {
        await finishMutation.mutateAsync({ onboarded: true })
      }

      // Use setTimeout(0) to step past React's batching boundary so the
      // setProfile() call inside updateProfile has committed before AuthGuard
      // evaluates the new profile state.
      setTimeout(() => navigate(resolvePostAuthPath('/'), { replace: true }), 0)
    } catch (e) {
      console.error('[Kosha] Onboarding finish failed', e)
      setFinishError(e.message || 'Could not save profile. Please try again.')
    }
  }

  return (
    <div className="min-h-dvh bg-kosha-bg flex flex-col px-5 pt-[max(3rem,calc(env(safe-area-inset-top)+1rem))] pb-[max(2.5rem,calc(env(safe-area-inset-bottom)+1rem))]">
      <div className="w-full max-w-sm mx-auto flex flex-col flex-1">

        {/* Header row: Logo + Skip button */}
        <div className="flex items-center justify-between mb-4">
          <KoshaLogo size={36} />
          <button
            type="button"
            onClick={finish}
            disabled={finishMutation.isPending || savingTxn}
            className="text-[13px] font-semibold text-ink-3 hover:text-ink transition-colors duration-150 disabled:opacity-40"
          >
            {finishMutation.isPending ? 'Saving…' : 'Skip to dashboard →'}
          </button>
        </div>
        {finishError && (
          <p className="text-[12px] text-expense-text font-medium mb-2 text-right">{finishError}</p>
        )}
        <div className="flex justify-center mb-2">
          <img src="/illustrations/onboarding_hero.webp" alt="Welcome to Kosha" className="w-48 h-auto illustration" />
        </div>

        <StepDots current={step} total={2} />

        <AnimatePresence mode="wait">
          {step === 0 && (
            <StepName key="name" onNext={handleNameNext} isSaving={updateProfileMutation.isPending} />
          )}
          {step === 1 && (
            <StepFirstTransaction
              key="txn"
              onFinish={finish}
              onSkip={finish}
              isFinishing={finishMutation.isPending}
              onSavingChange={setSavingTxn}
            />
          )}
        </AnimatePresence>

      </div>

    </div>
  )
}
