import { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { M3_EASE_DECELERATE, M3_SPRING_SPATIAL } from '../../lib/animations'

import {
  Plus, X, Check, DownloadSimple, ArrowDownLeft, ArrowUpRight,
  HandCoins, Users, Percent, Calendar, CalendarDots, FileText, PencilSimple,
  DotsThreeVertical, Trash,
} from '@phosphor-icons/react'
import {
  useLoans,
  addLoanMutation,
  updateLoanMutation,
  recordLoanPaymentMutation,
  deleteLoanMutation,
  stageLoanDeleteInCache,
  restoreLoanDeleteInCache,
} from '../../hooks/useLoans'
import { accruedInterest, loanProgress } from '../../lib/loanMath'
import { useAppMutation } from '../../hooks/useAppMutation'
import { supabase } from '../../lib/supabase'
import { getAuthUserId } from '../../lib/authStore'
import { useActiveWallet } from '../../lib/walletStore'
import { useUndoableDelete } from '../../hooks/useUndoableDelete'
import { downloadCsv, toCsv } from '../../lib/csv'
import { fmt, fmtDate, daysUntil, dueLabel, dueChipClass, todayStr } from '../../lib/utils'
import { fromRupees, toRupees } from '../../lib/paise'
import { paidOnError } from '../../lib/paidOn'
import { sanitizeAmountInput, validateAmount } from '../../lib/validateAmount'
import { bandTextClass, scoreRiskBand } from '../../lib/insightBands'
import { FINANCIAL_EVENT_ACTIONS } from '../../lib/auditLog'
import { PAYMENT_MODES } from '../../lib/categories'
import PageHeaderPage from '../layout/PageHeaderPage'
import SkeletonLayout from '../common/SkeletonLayout'
import EmptyState from '../common/EmptyState'
import LoadErrorCard from '../common/LoadErrorCard'

import Button from '../ui/Button'
import Input from '../ui/Input'
import PixelDatePicker from '../ui/PixelDatePicker'
import useWindowedList from '../../hooks/useWindowedList'
import Sheet from '../ui/Sheet'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAppToast } from '../../context/ToastContext'
import { toToastMessage } from '../../lib/errorTaxonomy'
import { retryWhileBusy } from '../../lib/mutationRetry'

const LOAN_COLUMNS_EXPORT =
  'id, direction, counterparty, amount, amount_settled, interest_rate, loan_date, due_date, note, settled'
const DEEP_LINK_MAX_ATTEMPTS = 8
const DEEP_LINK_RETRY_MS = 350

export default function Loans({
  embedded = false,
  showAddExternal,
  onShowAddChange,
  isViewingPartner: isViewingPartnerProp,
} = {}) {
  const activeWalletUserId = useActiveWallet()
  const navigate = useNavigate()
  const isViewingPartner = isViewingPartnerProp ?? (!!activeWalletUserId && activeWalletUserId !== getAuthUserId())

  const { given, taken, settled, loading, settledLoading, loadError: loansLoadError, refetch: refetchLoans } = useLoans()
  const [searchParams, setSearchParams] = useSearchParams()
  const deepLinkTxnId = searchParams.get('repaymentTxn')
  const deepLinkLoanId = searchParams.get('repaymentLoan')
  const deepLinkType = searchParams.get('repaymentType')
  const deepLinkTabHint = searchParams.get('repaymentTab')
  const deepLinkAmountRaw = searchParams.get('repaymentAmount')
  const deepLinkDate = searchParams.get('repaymentDate')
  const deepLinkCounterpartyRaw = searchParams.get('repaymentCounterparty')

  const inferredInitialTab =
    deepLinkTabHint === 'given' || deepLinkTabHint === 'taken' || deepLinkTabHint === 'settled'
      ? deepLinkTabHint
      : deepLinkType === 'expense'
        ? 'taken'
        : 'given'

  const [tab, setTab] = useState(inferredInitialTab)
  const [showAddInternal, setShowAddInternal] = useState(false)
  const showAdd = showAddExternal !== undefined ? showAddExternal : showAddInternal
  const setShowAdd = onShowAddChange || setShowAddInternal

  const [editLoan, setEditLoan] = useState(null)
  const [payLoan, setPayLoan] = useState(null)      // loan object being paid
  const { pushToast, dismissToast } = useAppToast()
  const actionGuard = useRef(false)
  const shouldReduceMotion = useReducedMotion()
  const lastFabPointerUpRef = useRef(0)
  // One ID per open sheet, so a retry after a lost response can't save twice.
  const loanDraftIdRef = useRef(null)
  const paymentDraftIdRef = useRef(null)
  const [overflowLoanId, setOverflowLoanId] = useState(null)
  const overflowLoanRef = useRef(null)
  const [highlightLoanId, setHighlightLoanId] = useState(null)
  const [hiddenIds, setHiddenIds] = useState(() => new Set())

  useEffect(() => {
    if (!overflowLoanId) return
    function handleClickOutside(e) {
      if (overflowLoanRef.current && !overflowLoanRef.current.contains(e.target)) {
        setOverflowLoanId(null)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('touchstart', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('touchstart', handleClickOutside)
    }
  }, [overflowLoanId])



  const { mutateAsync: addLoanAsync, isPending: isAddPending } = useAppMutation(addLoanMutation, { context: 'loans:add' })
  const { mutateAsync: updateLoanAsync, isPending: isUpdatePending } = useAppMutation(
    ({ id, updates }) => updateLoanMutation(id, updates),
    { context: 'loans:update' }
  )
  const { mutateAsync: recordLoanPaymentAsync, isPending: isPaymentPending } = useAppMutation(
    recordLoanPaymentMutation,
    { context: 'loans:recordPayment' }
  )
  const { mutateAsync: settleLoanAsync, isPending: isSettlePending } = useAppMutation(
    recordLoanPaymentMutation,
    { context: 'loans:settle' }
  )

  const isAddSaving = isAddPending || isUpdatePending
  const isPaySaving = isPaymentPending || isSettlePending

  const { mutateAsync: deleteLoanAsync } = useAppMutation(deleteLoanMutation, { context: 'loans:delete' })

  const { schedule, undo } = useUndoableDelete({
    commit: async (id) => {
      const result = await retryWhileBusy(() => deleteLoanAsync(id))
      if (result === false) {
        throw new Error('Could not delete loan. Shared wallets are view-only.')
      }
      return result
    },
    restore: ({ loan, walletUserId, txnIds }) => {
      setHiddenIds((prev) => { const n = new Set(prev); n.delete(loan.id); return n })
      restoreLoanDeleteInCache(loan, walletUserId, txnIds)
    },
    onError: (e) => pushToast(toToastMessage(e, 'Could not delete loan.'), { duration: 4200 }),
  })

  async function handleDelete(id) {
    const loan = [...given, ...taken, ...settled].find((l) => l.id === id)
    if (!loan) return false
    setHiddenIds((prev) => new Set(prev).add(id))
    const txnIds = stageLoanDeleteInCache(id, activeWalletUserId)
    const toastId = pushToast('Loan deleted.', {
      action: () => { if (undo(id)) pushToast('Deletion canceled.', { duration: 2200 }) },
      actionLabel: 'Undo',
      duration: 4200,
    })
    schedule(id, { loan: { ...loan }, walletUserId: activeWalletUserId, txnIds }, () => dismissToast(toastId))
    return true
  }

  const [deepLinkRetryTick, setDeepLinkRetryTick] = useState(0)
  const deepLinkResolvedRef = useRef('')
  const deepLinkAttemptRef = useRef({ key: '', count: 0 })

  const deepLinkKey = `${deepLinkTxnId || ''}:${deepLinkLoanId || ''}:${deepLinkTabHint || ''}:${deepLinkType || ''}:${deepLinkAmountRaw || ''}:${deepLinkDate || ''}:${deepLinkCounterpartyRaw || ''}`

  const clearRepaymentDeepLink = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      ;['repaymentTxn', 'repaymentLoan', 'repaymentTab', 'repaymentType', 'repaymentAmount', 'repaymentDate', 'repaymentCounterparty'].forEach((key) => {
        next.delete(key)
      })
      return next
    }, { replace: true })
  }, [setSearchParams])

  // ── Form state ──────────────────────────────────────────────────────
  const [form, setForm] = useState({
    direction: 'given', counterparty: '', amount: '', interest_rate: '',
    loan_date: todayStr(), due_date: '', note: '',
  })
  const [formErr, setFormErr] = useState('')

  const openAddLoanSheet = useCallback(() => {
    setEditLoan(null)
    setForm((prev) => ({
      ...prev,
      direction: tab === 'taken' ? 'taken' : 'given',
    }))
    setShowAdd(true)
  }, [setShowAdd, tab])

  // Keep embedded LoansPage FAB in sync with the active tab direction.
  const prevShowAddRef = useRef(showAdd)
  useEffect(() => {
    if (showAdd && !prevShowAddRef.current && !editLoan) {
      setForm((prev) => ({
        ...prev,
        direction: tab === 'taken' ? 'taken' : 'given',
      }))
    }
    prevShowAddRef.current = showAdd
  }, [showAdd, editLoan, tab])

  // ── Payment form state ──────────────────────────────────────────────
  const [payAmount, setPayAmount] = useState('')
  const [payDate, setPayDate] = useState(() => todayStr())
  const [payMode, setPayMode] = useState('upi')
  const [payErr, setPayErr] = useState('')

  const openPaySheet = useCallback((loan, amount = '') => {
    if (isPaySaving) return
    paymentDraftIdRef.current = null
    setPayLoan(loan)
    setPayAmount(amount)
    setPayDate(todayStr())
    setPayMode('upi')
    setPayErr('')
  }, [isPaySaving])

  const closePaySheet = useCallback(() => {
    paymentDraftIdRef.current = null
    setPayLoan(null)
    setPayAmount('')
    setPayErr('')
  }, [])

  const dismissPaySheet = useCallback(() => {
    if (isPaySaving) return
    closePaySheet()
  }, [isPaySaving, closePaySheet])

  // ── Derived data ────────────────────────────────────────────────────
  const visibleGiven = useMemo(() => given.filter(l => !hiddenIds.has(l.id)), [given, hiddenIds])
  const visibleTaken = useMemo(() => taken.filter(l => !hiddenIds.has(l.id)), [taken, hiddenIds])
  const visibleSettled = useMemo(() => settled.filter(l => !hiddenIds.has(l.id)), [settled, hiddenIds])

  const activeLoans = tab === 'given' ? visibleGiven : tab === 'taken' ? visibleTaken : visibleSettled

  const {
    containerRef: loanListRef,
    startIndex: loanStartIndex,
    endIndex: loanEndIndex,
    topPadding: loanTopPadding,
    bottomPadding: loanBottomPadding,
    measureElement: measureLoanRow,
    scrollToIndex: scrollLoanToIndex,
  } = useWindowedList({
    count: activeLoans.length,
    estimateSize: 186,
    overscan: 6,
    enabled: true,
    resetKey: `${tab}`,
    initialCount: 20,
  })

  const renderedLoans = useMemo(
    () => activeLoans.slice(loanStartIndex, loanEndIndex),
    [activeLoans, loanStartIndex, loanEndIndex]
  )

  useEffect(() => {
    if (!deepLinkTxnId && !deepLinkLoanId) {
      deepLinkResolvedRef.current = ''
      deepLinkAttemptRef.current = { key: '', count: 0 }
      return
    }

    if (loading || settledLoading) return
    if (deepLinkResolvedRef.current === deepLinkKey) return

    if (deepLinkAttemptRef.current.key !== deepLinkKey) {
      deepLinkAttemptRef.current = { key: deepLinkKey, count: 0 }
    }
    deepLinkAttemptRef.current.count += 1

    const currentAttempt = deepLinkAttemptRef.current.count
    let cancelled = false
    let retryTimer = null

    const allLoans = [...given, ...taken, ...settled]
    const normalizedCounterparty = String(deepLinkCounterpartyRaw || '').trim().toLowerCase()
    const inferredDirection = deepLinkType === 'income' ? 'given' : deepLinkType === 'expense' ? 'taken' : null
    const deepLinkAmount = Number(deepLinkAmountRaw)
    const hasAmount = Number.isFinite(deepLinkAmount) && deepLinkAmount > 0

    const fallbackLoanMatch = () => {
      if (!allLoans.length) return null

      const scored = allLoans
        .map((loan) => {
          let score = 0
          const counterparty = String(loan?.counterparty || '').trim().toLowerCase()

          if (inferredDirection && loan?.direction === inferredDirection) score += 50

          if (normalizedCounterparty) {
            if (counterparty === normalizedCounterparty) score += 90
            else if (counterparty.includes(normalizedCounterparty) || normalizedCounterparty.includes(counterparty)) score += 40
          }

          if (hasAmount) {
            const principal = Number(loan?.amount || 0)
            const settledAmt = Number(loan?.amount_settled || 0)
            const remaining = Math.max(0, principal - settledAmt)

            if (deepLinkAmount <= principal + 0.01) score += 10
            if (deepLinkAmount <= settledAmt + 0.01) score += 8
            if (!loan?.settled && deepLinkAmount <= remaining + 0.01) score += 8
          }

          if (deepLinkDate && loan?.loan_date && loan.loan_date <= deepLinkDate) score += 4

          return { loan, score }
        })
        .sort((a, b) => b.score - a.score)

      const top = scored[0]
      const second = scored[1]
      if (!top) return null

      const minScore = normalizedCounterparty
        ? 70
        : hasAmount
          ? 65
          : Number.POSITIVE_INFINITY

      const hasClearLead = !second || (top.score - second.score) >= 20
      return top.score >= minScore && hasClearLead ? top.loan : null
    }

    const resolveDeepLink = async () => {
      let targetLoan = null

      const normalizeId = (value) => (value == null ? '' : String(value).trim())
      const normalizedTxnId = normalizeId(deepLinkTxnId)

      if (deepLinkLoanId) {
        targetLoan = allLoans.find((loan) => normalizeId(loan.id) === normalizeId(deepLinkLoanId)) || null
      }

      // Fast-path local resolution first to avoid network-induced focus lag.
      if (!targetLoan) {
        targetLoan = fallbackLoanMatch()
      }

      if (!targetLoan && deepLinkTxnId) {
        try {
          const userId = getAuthUserId()
          let eventQuery = supabase
            .from('financial_events')
            .select('entity_id, metadata, created_at')
            .eq('action', FINANCIAL_EVENT_ACTIONS.LOAN_PAYMENT)
            .order('created_at', { ascending: false })
            .limit(180)

          if (userId) {
            eventQuery = eventQuery.eq('user_id', userId)
          }

          const { data: eventRows } = await eventQuery
          const matchedEvent = (eventRows || []).find((row) => {
            const metadata = row?.metadata || {}
            const candidateTxnIds = [
              metadata?.rpc_result?.transaction_id,
              metadata?.transaction_id,
              metadata?.rpc_payload?.transaction_id,
              metadata?.rpc_payload?.p_transaction_id,
            ]

            return candidateTxnIds.some((candidate) => normalizeId(candidate) === normalizedTxnId)
          })

          const loanIdFromEvent =
            matchedEvent?.entity_id ||
            matchedEvent?.metadata?.rpc_result?.loan_id ||
            matchedEvent?.metadata?.loan_id ||
            matchedEvent?.metadata?.rpc_payload?.loan_id ||
            matchedEvent?.metadata?.rpc_payload?.p_loan_id ||
            null

          if (loanIdFromEvent) {
            targetLoan = allLoans.find((loan) => normalizeId(loan.id) === normalizeId(loanIdFromEvent)) || null
          }
        } catch {
          // Fall back to heuristic matching below.
        }
      }

      if (!targetLoan) {
        if (!cancelled) {
          if (currentAttempt < DEEP_LINK_MAX_ATTEMPTS) {
            retryTimer = window.setTimeout(() => {
              if (!cancelled) {
                setDeepLinkRetryTick((v) => v + 1)
              }
            }, DEEP_LINK_RETRY_MS)
            return
          }

          pushToast('Opened Loans, but could not pinpoint the linked repayment.')
          deepLinkResolvedRef.current = deepLinkKey
          clearRepaymentDeepLink()
        }
        return
      }

      if (cancelled) return

      const targetTab = targetLoan.settled
        ? 'settled'
        : targetLoan.direction === 'taken'
          ? 'taken'
          : 'given'

      setTab(targetTab)
      setHiddenIds((prev) => {
        if (!prev.has(targetLoan.id)) return prev
        const next = new Set(prev)
        next.delete(targetLoan.id)
        return next
      })
      setHighlightLoanId(targetLoan.id)

      pushToast('Opened linked repayment context.')
      deepLinkResolvedRef.current = deepLinkKey
      clearRepaymentDeepLink()

      window.setTimeout(() => {
        setHighlightLoanId((prev) => (prev === targetLoan.id ? null : prev))
      }, 2600)
    }

    void resolveDeepLink()

    return () => {
      cancelled = true
      if (retryTimer) {
        window.clearTimeout(retryTimer)
      }
    }
  }, [
    pushToast,
    deepLinkTxnId,
    deepLinkLoanId,
    deepLinkType,
    deepLinkAmountRaw,
    deepLinkDate,
    deepLinkCounterpartyRaw,
    deepLinkKey,
    loading,
    settledLoading,
    given,
    taken,
    settled,
    deepLinkRetryTick,
    clearRepaymentDeepLink,
  ])

  useEffect(() => {
    if (!highlightLoanId) return

    const index = activeLoans.findIndex((loan) => loan.id === highlightLoanId)
    if (index < 0) return

    scrollLoanToIndex(index, { behavior: 'smooth', block: 'center' })
    const timerId = window.setTimeout(() => {
      const el = document.getElementById(`loan-${highlightLoanId}`)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 70)

    return () => {
      window.clearTimeout(timerId)
    }
  }, [highlightLoanId, activeLoans, scrollLoanToIndex])

  const totalGiven = useMemo(
    () => toRupees(visibleGiven.reduce((s, l) => s + (fromRupees(l.amount) - fromRupees(l.amount_settled)), 0n)),
    [visibleGiven]
  )
  const totalTaken = useMemo(
    () => toRupees(visibleTaken.reduce((s, l) => s + (fromRupees(l.amount) - fromRupees(l.amount_settled)), 0n)),
    [visibleTaken]
  )
  const netPosition = toRupees(fromRupees(totalGiven) - fromRupees(totalTaken))

  const totalCount = visibleGiven.length + visibleTaken.length + visibleSettled.length

  const activeExposureLoans = useMemo(() => {
    const sourceList = tab === 'given' ? visibleGiven : visibleTaken
    return sourceList
      .map((loan) => {
        const remP = fromRupees(loan.amount || 0) - fromRupees(loan.amount_settled || 0)
        return {
          ...loan,
          remainingP: remP > 0n ? remP : 0n,
          remaining: toRupees(remP > 0n ? remP : 0n),
        }
      })
      .filter((loan) => loan.remainingP > 0n)
  }, [visibleGiven, visibleTaken, tab])

  const exposureConcentrationSignal = useMemo(() => {
    if (!activeExposureLoans.length) return null

    const byCounterparty = new Map()
    let totalRemainingP = 0n

    for (const loan of activeExposureLoans) {
      totalRemainingP += loan.remainingP
      const displayName = String(loan.counterparty || 'Unknown').trim() || 'Unknown'
      const key = displayName.toLowerCase()
      const existing = byCounterparty.get(key)

      if (!existing) {
        byCounterparty.set(key, {
          name: displayName,
          remainingP: loan.remainingP,
        })
      } else {
        existing.remainingP += loan.remainingP
      }
    }

    const totalRemaining = toRupees(totalRemainingP)
    const rows = [...byCounterparty.values()]
      .map((row) => ({ name: row.name, remaining: toRupees(row.remainingP) }))
      .sort((a, b) => b.remaining - a.remaining)
    const top = rows[0]
    const topSharePct = totalRemaining > 0 ? Math.round((top.remaining / totalRemaining) * 100) : 0
    const tone = scoreRiskBand(topSharePct, { high: 55, watch: 35 })

    return {
      top,
      topSharePct,
      counterparties: rows.length,
      totalRemaining,
      tone,
    }
  }, [activeExposureLoans])

  const dueRiskSignal = useMemo(() => {
    const riskyLoans = activeExposureLoans
      .map((loan) => {
        if (!loan.due_date) return null
        const days = daysUntil(loan.due_date)
        if (!Number.isFinite(days)) return null

        const progressPct = loanProgress(loan.amount, loan.amount_settled)
        const atRisk = days < 0 || (days <= 14 && progressPct < 50)
        if (!atRisk) return null

        return {
          ...loan,
          days,
          progressPct,
        }
      })
      .filter(Boolean)

    const overdueCount = riskyLoans.filter((loan) => loan.days < 0).length
    const amountAtRisk = toRupees(riskyLoans.reduce((sum, loan) => sum + loan.remainingP, 0n))
    const riskScore = (overdueCount * 2) + Math.max(0, riskyLoans.length - overdueCount)
    const tone = scoreRiskBand(riskScore, { high: 2, watch: 1 })

    return {
      count: riskyLoans.length,
      overdueCount,
      amountAtRisk,
      tone,
    }
  }, [activeExposureLoans])

  const settlementVelocitySignal = useMemo(() => {
    if (!activeExposureLoans.length) return null

    const totalPrincipal = toRupees(activeExposureLoans.reduce((sum, loan) => sum + fromRupees(loan.amount || 0), 0n))
    const totalSettled = toRupees(activeExposureLoans.reduce((sum, loan) => sum + fromRupees(loan.amount_settled || 0), 0n))
    const settlementPct = totalPrincipal > 0 ? Math.round((totalSettled / totalPrincipal) * 100) : 0

    const accruedTotal = toRupees(activeExposureLoans.reduce(
      (sum, loan) => sum + fromRupees(accruedInterest(loan.remaining, loan.interest_rate, loan.loan_date) || 0),
      0n
    ))

    const accrualLoadPct = totalSettled > 0 ? Math.round((accruedTotal / totalSettled) * 100) : null
    const tone = scoreRiskBand(accrualLoadPct ?? 0, { high: 22, watch: 8 })

    return {
      settlementPct,
      accruedTotal,
      accrualLoadPct,
      tone,
    }
  }, [activeExposureLoans])

  // ── Handlers ────────────────────────────────────────────────────────

  const resetForm = useCallback(() => {
    setForm({
      direction: 'given', counterparty: '', amount: '', interest_rate: '',
      loan_date: todayStr(), due_date: '', note: '',
    })
    setFormErr('')
  }, [])

  const closeAddLoanSheet = useCallback(() => {
    loanDraftIdRef.current = null
    setShowAdd(false)
    setEditLoan(null)
    resetForm()
  }, [resetForm, setShowAdd])

  const dismissAddLoanSheet = useCallback(() => {
    if (isAddSaving) return
    closeAddLoanSheet()
  }, [isAddSaving, closeAddLoanSheet])

  const openAddLoan = useCallback((direction = 'given') => {
    setEditLoan(null)
    setForm({
      direction: direction === 'taken' ? 'taken' : 'given',
      counterparty: '',
      amount: '',
      interest_rate: '',
      loan_date: todayStr(),
      due_date: '',
      note: '',
    })
    setFormErr('')
    setShowAdd(true)
  }, [setShowAdd])

  async function handleAdd() {
    if (isAddSaving || actionGuard.current) return
    if (!form.counterparty.trim()) { setFormErr('Enter a name'); return }
    const amountCheck = validateAmount(form.amount, { allowZero: false, min: 0 })
    if (!amountCheck.ok) { setFormErr(amountCheck.error); return }
    if (!form.loan_date) { setFormErr('Select a loan date'); return }
    if (form.due_date && form.due_date < form.loan_date) { setFormErr('The due date can’t be before the loan date'); return }
    const interestRate = String(form.interest_rate ?? '').trim() === '' ? 0 : Number(form.interest_rate)
    if (!Number.isFinite(interestRate) || interestRate < 0 || interestRate > 100) {
      setFormErr('Interest rate must be between 0 and 100% a year')
      return
    }

    const loanData = {
      direction: form.direction,
      counterparty: form.counterparty.trim(),
      amount: toRupees(amountCheck.paise),
      interest_rate: Math.round(interestRate * 100) / 100,
      loan_date: form.loan_date,
      due_date: form.due_date || null,
      note: form.note.trim() || null,
    }

    setFormErr('')

    if (editLoan) {
      const repaid = Number(editLoan.amount_settled || 0)
      if (loanData.amount < repaid) { setFormErr(`Amount can't be less than the ${fmt(repaid)} already repaid`); return }
      if (repaid > 0 && loanData.direction !== editLoan.direction) { setFormErr("Direction can't change after a repayment"); return }
    }

    actionGuard.current = true
    try {
      if (editLoan) {
        await updateLoanAsync({ id: editLoan.id, updates: loanData })
        setTab(loanData.direction)
        closeAddLoanSheet()
        return
      }

      loanDraftIdRef.current ||= crypto.randomUUID()
      await addLoanAsync({ ...loanData, id: loanDraftIdRef.current, amount_settled: 0, settled: false })
      setTab(loanData.direction)
      closeAddLoanSheet()
    } catch (e) {
      pushToast(toToastMessage(e, editLoan ? 'Could not update loan.' : 'Could not add loan.'))
    } finally {
      actionGuard.current = false
    }
  }

  async function handleRecordPayment() {
    if (actionGuard.current) return
    actionGuard.current = true

    if (!payLoan) { actionGuard.current = false; return }
    const remainingPaise = fromRupees(payLoan.amount) - fromRupees(payLoan.amount_settled)
    if (remainingPaise <= 0n) { setPayErr('This loan is already fully settled.'); actionGuard.current = false; return }
    const amountCheck = validateAmount(payAmount, { allowZero: false, min: 0 })
    if (!amountCheck.ok) { setPayErr(amountCheck.error); actionGuard.current = false; return }
    const amtPaise = amountCheck.paise
    if (amtPaise > remainingPaise) { setPayErr(`Max payment is ${fmt(toRupees(remainingPaise))}`); actionGuard.current = false; return }
    const dateErr = paidOnError(payDate)
    if (dateErr) { setPayErr(dateErr); actionGuard.current = false; return }

    setPayErr('')

    const settlesInFull = amtPaise === remainingPaise
    const save = settlesInFull ? settleLoanAsync : recordLoanPaymentAsync
    try {
      paymentDraftIdRef.current ||= crypto.randomUUID()
      await save({ loan: payLoan, paymentAmount: toRupees(amtPaise), id: paymentDraftIdRef.current, paidOn: payDate, paymentMode: payMode })
      closePaySheet()
    } catch (e) {
      pushToast(toToastMessage(e, settlesInFull ? 'Could not settle loan.' : 'Could not record payment.'))
    } finally {
      actionGuard.current = false
    }
  }

  function openEditLoan(loan) {
    setEditLoan(loan)
    setForm({
      direction: loan.direction || 'given',
      counterparty: loan.counterparty || '',
      amount: String(loan.amount || ''),
      interest_rate: loan.interest_rate ? String(loan.interest_rate) : '',
      loan_date: loan.loan_date || todayStr(),
      due_date: loan.due_date || '',
      note: loan.note || '',
    })
    setFormErr('')
    setShowAdd(true)
  }


  async function handleExportCsv() {
    try {
      const userId = activeWalletUserId
      const { data: rows, error } = await supabase
        .from('loans')
        .select(LOAN_COLUMNS_EXPORT)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })

      if (error) throw error
      if (!rows?.length) {
        pushToast('No loans to export.')
        return
      }

      const headers = ['Direction', 'Counterparty', 'Amount', 'Settled Amount', 'Interest %', 'Loan Date', 'Due Date', 'Note', 'Settled']
      const csvRows = rows.map(r => [
        r.direction, r.counterparty, r.amount, r.amount_settled,
        r.interest_rate, r.loan_date || '', r.due_date || '', r.note || '',
        r.settled ? 'yes' : 'no',
      ])
      const csv = toCsv(headers, csvRows)
      const date = todayStr()
      void downloadCsv(`kosha-loans-${date}.csv`, csv)
    } catch (e) {
      pushToast(toToastMessage(e, 'Could not export CSV.'))
    }
  }

  const payRemaining = toRupees(fromRupees(payLoan?.amount) - fromRupees(payLoan?.amount_settled))

  return (
    <PageHeaderPage
      title="Loans"
      showHeader={!embedded}
      withHeaderOffset={!embedded}
      pageClassName={embedded ? 'pb-5' : 'page'}
    >

      {/* ── Subheader ─────────────────────────────────────────────────── */}
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <p className="text-caption text-ink-3 mt-0.5">
          {totalCount} loan{totalCount !== 1 ? 's' : ''} · {visibleGiven.length + visibleTaken.length} active
        </p>
        <div className="flex items-center gap-2">
          {totalCount > 0 && !isViewingPartner && (
            <Button variant="secondary" size="sm" icon={<DownloadSimple size={14} />} onClick={handleExportCsv}>
              Export CSV
            </Button>
          )}
        </div>
      </div>

      {/* ── Tabs ──────────────────────────────────────────────────────── */}
      <div className="mb-2.5 grid grid-cols-3 gap-2" role="group" aria-label="Show loans">
        {[
          { key: 'given', label: 'Given', count: visibleGiven.length, pillClass: 'bg-income-bg', textClass: 'text-income-text border-income-border shadow-card' },
          { key: 'taken', label: 'Taken', count: visibleTaken.length, pillClass: 'bg-expense-bg', textClass: 'text-expense-text border-expense-border shadow-card' },
          { key: 'settled', label: 'Settled', count: visibleSettled.length, pillClass: 'bg-repay-bg', textClass: 'text-repay-text border-repay-border shadow-card' },
        ].map(t => (
          <button
            key={t.key}
            type="button"
            aria-pressed={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`relative h-9 sm:h-10 w-full rounded-card text-[11px] sm:text-[12px] font-semibold transition-colors duration-200
              ${tab === t.key ? t.textClass : 'bg-kosha-surface text-ink-3 border border-kosha-border'}`}
          >
            {tab === t.key && (
              <motion.span
                layoutId="loans-tab-pill"
                aria-hidden="true"
                className={`absolute inset-0 rounded-card ${t.pillClass}`}
                transition={M3_SPRING_SPATIAL}
              />
            )}
            <span className="relative z-10">{t.label} ({t.count})</span>
          </button>
        ))}
      </div>

      <motion.div
        key={tab}
        initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={shouldReduceMotion ? { duration: 0.01 } : M3_SPRING_SPATIAL}
        className="space-y-3"
      >

        {/* ── Summary card ──────────────────────────────────────────────── */}
        {activeLoans.length > 0 && tab !== 'settled' && (
          <div className="card p-3.5 sm:p-4">
            <div className="grid grid-cols-1 gap-3">
              {tab === 'given' ? (
                <div className="mini-panel px-3 py-2.5">
                  <p className="text-caption text-ink-3 mb-1">You&apos;re owed</p>
                  <p className="text-base font-semibold amt-income tabular-nums leading-none">{fmt(totalGiven)}</p>
                  <p className="text-caption text-ink-3 mt-1">{visibleGiven.length} loan{visibleGiven.length !== 1 ? 's' : ''}</p>
                </div>
              ) : (
                <div className="mini-panel px-3 py-2.5">
                  <p className="text-caption text-ink-3 mb-1">You owe</p>
                  <p className="text-base font-semibold amt-expense tabular-nums leading-none">{fmt(totalTaken)}</p>
                  <p className="text-caption text-ink-3 mt-1">{visibleTaken.length} loan{visibleTaken.length !== 1 ? 's' : ''}</p>
                </div>
              )}
            </div>

            <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {exposureConcentrationSignal && (
                <div className="mini-panel p-3.5">
                  <p className="text-[11px] text-ink-3 tracking-wide">Exposure concentration</p>
                  <p className={`text-label font-semibold tabular-nums mt-1 ${bandTextClass(exposureConcentrationSignal.tone)}`}>
                    {exposureConcentrationSignal.topSharePct}%
                  </p>
                  <p className="text-caption text-ink-2 mt-1 truncate" title={exposureConcentrationSignal.top.name}>
                    {exposureConcentrationSignal.top.name}
                  </p>
                  <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                    {exposureConcentrationSignal.counterparties} counterparties · {fmt(exposureConcentrationSignal.totalRemaining)}
                  </p>
                </div>
              )}

              {dueRiskSignal && (
                <div className="mini-panel p-3.5">
                  <p className="text-[11px] text-ink-3 tracking-wide">At-risk due loans</p>
                  <p className={`text-label font-semibold tabular-nums mt-1 ${bandTextClass(dueRiskSignal.tone)}`}>
                    {dueRiskSignal.count} flagged
                  </p>
                  <p className="text-caption text-ink-2 mt-1 tabular-nums">
                    {fmt(dueRiskSignal.amountAtRisk)} at risk
                  </p>
                  <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                    {dueRiskSignal.overdueCount} overdue · {Math.max(0, dueRiskSignal.count - dueRiskSignal.overdueCount)} near due
                  </p>
                </div>
              )}

              {settlementVelocitySignal && (
                <div className="mini-panel p-3.5">
                  <p className="text-[11px] text-ink-3 tracking-wide">Settlement velocity</p>
                  <p className="text-label font-semibold text-ink mt-1 tabular-nums">
                    {settlementVelocitySignal.settlementPct}% settled
                  </p>
                  <p className="text-caption text-ink-2 mt-1 tabular-nums">
                    Interest ≈ {fmt(settlementVelocitySignal.accruedTotal)} on current balances
                  </p>
                  <p className={`text-[11px] mt-1 tabular-nums ${bandTextClass(settlementVelocitySignal.tone, 'text-ink-3')}`}>
                    {settlementVelocitySignal.accrualLoadPct == null
                      ? 'Accrual load builds once settlements begin'
                      : `Accrual load ${settlementVelocitySignal.accrualLoadPct}% of settled value`}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-3 mini-panel px-3 py-2.5">
              <div className="flex items-center justify-between">
                <p className="text-caption text-ink-3">Net position</p>
                <p className={`text-base font-semibold tabular-nums leading-none ${netPosition >= 0 ? 'amt-income' : 'amt-expense'}`}>
                  {netPosition >= 0 ? '+' : ''}{fmt(netPosition)}
                </p>
              </div>
              <p className="text-caption text-ink-3 mt-0.5">
                {netPosition > 0 ? 'In your favor' : netPosition < 0 ? 'You owe more' : 'Balanced'}
              </p>
            </div>
          </div>
        )}

        {/* ── Loading / Empty states ────────────────────────────────────── */}
        {loading && activeLoans.length === 0 ? (
          <SkeletonLayout
            className="space-y-3"
            sections={[
              { type: 'block', height: 'h-[120px]' },
              { type: 'block', height: 'h-[100px]' },
              { type: 'block', height: 'h-[100px]' },
            ]}
          />
        ) : loansLoadError ? (
          <LoadErrorCard title="Couldn’t load your loans" onRetry={refetchLoans} />
        ) : (
          <div className="space-y-3">
            {tab !== 'settled' && activeLoans.length === 0 && (
              <EmptyState
                className="py-8"
                imageUrl="/illustrations/empty_loans.webp"
                title={tab === 'given' ? 'No loans given' : 'No loans taken'}
                description={isViewingPartner
                  ? (tab === 'given' ? 'This partner has not lent any money.' : 'This partner has not borrowed any money.')
                  : (tab === 'given' ? 'Track money you\u2019ve lent to friends, family, or others.' : 'Track money you\u2019ve borrowed from others.')}
                actionLabel={isViewingPartner ? undefined : "Add a loan"}
                onAction={isViewingPartner ? undefined : () => openAddLoan(tab)}
              />
            )}

            {tab === 'settled' && settledLoading && visibleSettled.length === 0 && (
              <div className="card p-4">
                <p className="section-label">Settled loans</p>
                <p className="text-[12px] text-ink-3 mt-1">Loading history…</p>
              </div>
            )}

            {tab === 'settled' && !settledLoading && visibleSettled.length === 0 && (
              <EmptyState
                className="py-8"
                imageUrl="/illustrations/settled_loans.webp"
                title="No settled loans"
                description="Loans you fully repay will show up here."
                actionLabel="View active"
                onAction={() => setTab('given')}
              />
            )}

            {/* ── Loan cards ───────────────────────────────────────────── */}
            <div ref={loanListRef} className="space-y-2.5" style={{ overflowAnchor: 'none' }}>
              {loanTopPadding > 0 && <div aria-hidden="true" style={{ height: `${loanTopPadding}px` }} />}
              {renderedLoans.map((loan, localIndex) => {
                const rowIndex = loanStartIndex + localIndex
                const remaining = +loan.amount - +loan.amount_settled
                const pct = loanProgress(loan.amount, loan.amount_settled)
                const interest = accruedInterest(loan.amount - (loan.amount_settled || 0), loan.interest_rate, loan.loan_date)
                const days = loan.due_date ? daysUntil(loan.due_date) : null
                const isOptimistic = loan.__optimistic || String(loan.id || '').startsWith('optimistic-')

                return (
                  <motion.div
                    id={`loan-${loan.id}`}
                    key={loan.id}
                    ref={(node) => measureLoanRow(rowIndex, node)}
                    initial={isOptimistic ? { opacity: 0, y: 10 } : false}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.22, ease: M3_EASE_DECELERATE }}
                    className={`card p-3 sm:p-3.5 ${highlightLoanId === loan.id ? 'txn-focus-highlight' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      {/* Active loan layout */}
                      {!loan.settled && (
                        <div className="flex-1 min-w-0">
                          {/* Direction icon + counterparty */}
                          <div className="flex items-center gap-2 mb-1">
                            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0
                          ${loan.direction === 'given' ? 'bg-income-bg' : 'bg-expense-bg'}`}>
                              {loan.direction === 'given'
                                ? <ArrowUpRight size={14} className="text-income-text" />
                                : <ArrowDownLeft size={14} className="text-expense-text" />}
                            </div>
                            <p className="text-[13px] sm:text-sm font-semibold text-ink truncate">
                              {loan.counterparty}
                            </p>
                          </div>

                          {/* Amount */}
                          <p className={`text-[17px] sm:text-lg font-semibold tabular-nums mb-1 ${loan.direction === 'given' ? 'amt-income' : 'amt-expense'}`}>
                            {fmt(+loan.amount)}
                          </p>

                          {/* Interest if applicable */}
                          {interest > 0 && (
                            <p className="text-[11px] text-ink-3 mb-1">
                              ≈ +{fmt(Math.round(interest * 100) / 100)} interest on the current balance ({loan.interest_rate}%/yr, simple)
                            </p>
                          )}

                          {/* Progress bar (active loans only) */}
                          <div className="mb-2">
                            <div className="h-1.5 bg-kosha-border rounded-pill overflow-hidden mb-1">
                              <motion.div
                                className={`h-full w-full origin-left rounded-pill will-change-transform ${loan.direction === 'given' ? 'bg-income-text' : 'bg-expense-text'}`}
                                initial={shouldReduceMotion ? false : { scaleX: 0 }}
                                animate={{ scaleX: Math.max(0, Math.min(1, pct / 100)) }}
                                transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.5, ease: [0.05, 0.7, 0.1, 1] }}
                              />
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-ink-3 tabular-nums">
                                {fmt(+loan.amount_settled)} / {fmt(+loan.amount)}
                              </span>
                              <span className={`text-[11px] font-semibold tabular-nums ${pct >= 100 ? 'text-income-text' : 'text-ink-3'}`}>
                                {pct}%
                              </span>
                            </div>
                          </div>

                          {/* Meta chips */}
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-pill bg-kosha-surface-2 text-ink-3 border border-kosha-border">
                              {loan.direction === 'given' ? 'Given' : 'Taken'} {fmtDate(loan.loan_date)}
                            </span>
                            {loan.due_date && days !== null && (
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-pill ${dueChipClass(days)}`}>
                                {dueLabel(days)}
                              </span>
                            )}
                            {loan.interest_rate > 0 && (
                              <span className="text-[11px] text-ink-3">{loan.interest_rate}%/yr</span>
                            )}
                            {loan.interest_rate === 0 && (
                              <span className="text-[11px] text-ink-3">0% interest</span>
                            )}
                            {isOptimistic && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-pill bg-warning-bg text-warning-text">
                                Syncing…
                              </span>
                            )}
                          </div>

                          {/* Note */}
                          {loan.note && (
                            <p className="text-[11px] text-ink-3 mt-1.5 truncate">{loan.note}</p>
                          )}
                        </div>
                      )}

                      {/* Actions */}
                      {!loan.settled && !isViewingPartner && (
                        <div className="flex flex-col gap-2 shrink-0">
                          <Button
                            onClick={() => openEditLoan(loan)}
                            disabled={isOptimistic || isAddSaving || isPaySaving}
                            variant="secondary"
                            size="sm"
                            icon={<PencilSimple size={13} />}
                          >
                            Edit
                          </Button>
                          <Button
                            onClick={() => openPaySheet(loan)}
                            disabled={isOptimistic || isAddSaving || isPaySaving}
                            variant="success"
                            size="sm"
                            icon={<HandCoins size={13} />}
                          >
                            Payment
                          </Button>
                          <Button
                            onClick={() => openPaySheet(loan, toRupees(fromRupees(loan.amount) - fromRupees(loan.amount_settled)).toFixed(2))}
                            disabled={isOptimistic || isAddSaving || isPaySaving || remaining <= 0}
                            variant="tonal"
                            size="sm"
                            icon={<Check size={13} />}
                            className="bg-warning-bg text-warning-text border border-warning-border hover:brightness-95"
                          >
                            Settle
                          </Button>
                          <Button
                            onClick={() => handleDelete(loan.id)}
                            disabled={isOptimistic || isAddSaving || isPaySaving}
                            variant="danger"
                            size="sm"
                            icon={<X size={13} />}
                          >
                            Delete
                          </Button>
                        </div>
                      )}

                      {/* Settled loan — compact full-width card */}
                      {loan.settled && (
                        <div className="flex-1 min-w-0">

                          {/* Header: icon + name + settled badge + 3-dot */}
                          <div className="flex items-center gap-2 mb-2">
                            <div className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0
                              ${loan.direction === 'given' ? 'bg-income-bg' : 'bg-expense-bg'}`}>
                              {loan.direction === 'given'
                                ? <ArrowUpRight size={12} className="text-income-text" />
                                : <ArrowDownLeft size={12} className="text-expense-text" />}
                            </div>
                            <p className="text-[13px] font-semibold text-ink truncate flex-1">
                              {loan.counterparty}
                            </p>
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded-pill bg-income-bg text-income-text border border-income-border shrink-0">
                              Settled <Check size={10} weight="bold" />
                            </span>
                            {!isViewingPartner && (
                              <div className="relative shrink-0" ref={overflowLoanId === loan.id ? overflowLoanRef : null}>
                                <button
                                  type="button"
                                  onClick={() => setOverflowLoanId(overflowLoanId === loan.id ? null : loan.id)}
                                  disabled={isOptimistic}
                                  className="w-7 h-7 flex items-center justify-center rounded-full text-ink-3 active:bg-kosha-surface-2 transition-colors disabled:opacity-40"
                                  aria-label="More options"
                                >
                                  <DotsThreeVertical size={15} />
                                </button>
                                {overflowLoanId === loan.id && (
                                  <div className="absolute right-0 top-full mt-1 z-30 bg-kosha-surface rounded-2xl border border-kosha-border shadow-apple-card min-w-[200px] overflow-hidden">
                                    <button
                                      type="button"
                                      onClick={() => { setOverflowLoanId(null); handleDelete(loan.id) }}
                                      className="w-full flex items-start gap-2.5 px-3.5 py-3 text-left active:bg-kosha-surface-2 transition-colors"
                                    >
                                      <Trash size={14} className="text-expense-text mt-0.5 shrink-0" />
                                      <div>
                                        <p className="text-[13px] font-semibold text-expense-text leading-snug">Delete loan</p>
                                        <p className="text-[11px] text-ink-3 mt-0.5 leading-snug">Linked repayment transactions will also be removed</p>
                                      </div>
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Compact stats row */}
                          <div className="flex items-center gap-2 flex-wrap mb-2">
                            <span className={`text-[15px] font-semibold tabular-nums ${
                              loan.direction === 'given' ? 'amt-income' : 'amt-expense'
                            }`}>{fmt(+loan.amount)}</span>
                          </div>

                          {/* Date + interest chips */}
                          <div className="flex items-center gap-1.5 flex-wrap mb-2">
                            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-pill bg-kosha-surface-2 text-ink-3 border border-kosha-border">
                              {loan.direction === 'given' ? 'Given' : 'Taken'} {fmtDate(loan.loan_date)}
                            </span>
                            {loan.due_date && (
                              <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-pill bg-kosha-surface-2 text-ink-3 border border-kosha-border">
                                Due {fmtDate(loan.due_date)}
                              </span>
                            )}
                            {loan.interest_rate > 0 && (
                              <span className="text-[11px] text-ink-3">{loan.interest_rate}%/yr</span>
                            )}
                          </div>

                          {/* Note */}
                          {loan.note && (
                            <div className="flex items-start gap-1.5 bg-kosha-surface-2 rounded-xl px-2.5 py-1.5 border border-kosha-border mb-2">
                              <FileText size={11} className="text-ink-3 mt-0.5 shrink-0" />
                              <p className="text-[11px] text-ink-3 leading-relaxed">{loan.note}</p>
                            </div>
                          )}

                          {/* View history link */}
                          <button
                            type="button"
                            onClick={() => navigate(`/transactions?linked_loan=${loan.id}`)}
                            className="flex items-center gap-1 text-[11px] font-semibold text-brand active:opacity-60 transition-opacity w-fit"
                          >
                            <Calendar size={10} />
                            View repayment history
                          </button>

                        </div>
                      )}
                    </div>
                  </motion.div>
                )
              })}
              {loanBottomPadding > 0 && <div aria-hidden="true" style={{ height: `${loanBottomPadding}px` }} />}
            </div>
          </div>
        )}

      </motion.div>

      {/* ── Record Payment Sheet ──────────────────────────────────────── */}
      <Sheet
        open={!!payLoan}
        onClose={dismissPaySheet}
        dismissOnBackdrop={!isPaySaving}
        showClose={!isPaySaving}
        title="Record Payment"
        initialFocusSelector='md-outlined-text-field[name="payment-amount"]'
        contentClassName="px-5 pt-2 overflow-x-hidden"
      >

                {/* Loan context */}
                <div className="mini-panel p-3 mb-4">
                  <div className="flex items-center gap-2 mb-1">
                    <div className={`w-6 h-6 rounded-md flex items-center justify-center
                      ${payLoan?.direction === 'given' ? 'bg-income-bg' : 'bg-expense-bg'}`}>
                      {payLoan?.direction === 'given'
                        ? <ArrowUpRight size={12} className="text-income-text" />
                        : <ArrowDownLeft size={12} className="text-expense-text" />}
                    </div>
                    <p className="text-[13px] font-semibold text-ink">{payLoan?.counterparty}</p>
                  </div>
                  <div className="flex items-center gap-3 text-[12px] text-ink-3">
                    <span>Total: {fmt(+(payLoan?.amount || 0))}</span>
                    <span>Paid: {fmt(+(payLoan?.amount_settled || 0))}</span>
                    <span className="font-semibold text-ink">Remaining: {fmt(payRemaining)}</span>
                  </div>
                </div>

                {/* Amount input */}
                <div className="mb-3">
                  <Input
                    label="Amount"
                    name="payment-amount"
                    icon={<span className="text-brand font-bold">₹</span>}
                    type="text" inputMode="decimal"
                    placeholder="0"
                    value={payAmount}
                    disabled={isPaySaving}
                    onChange={(e) => {
                      const next = sanitizeAmountInput(e.target.value)
                      if (next === null) return
                      setPayAmount(next)
                      setPayErr('')
                    }}
                  />
                </div>

                <p className="text-[11px] text-ink-3 mb-2">
                  Maximum you can record now: {fmt(payRemaining)}
                </p>

                {/* Paid-on date */}
                <div className="list-card mb-3">
                  <div className="list-row w-full">
                    <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 flex items-center justify-center shrink-0 border border-kosha-border">
                      <Calendar size={14} className="text-ink-3" />
                    </div>
                    <span className="flex-1 text-[15px] text-ink">Paid on</span>
                    <PixelDatePicker
                      name="payment-date"
                      value={payDate}
                      onChange={(nextDate) => { setPayDate(nextDate); setPayErr('') }}
                      sheetTitle="When was it paid?"
                      disabled={isPaySaving}
                    />
                  </div>
                </div>

                {/* Quick fill buttons */}
                <div className="flex gap-2 mb-3 flex-wrap">
                  {(() => {
                    const options = [
                      { label: 'Full', value: payRemaining.toFixed(2) },
                      payRemaining >= 2 ? { label: 'Half', value: (Math.round(payRemaining * 50) / 100).toFixed(2) } : null,
                    ].filter(Boolean)
                    return options.map(o => (
                      <button key={o.label}
                        type="button"
                        disabled={isPaySaving}
                        onClick={() => setPayAmount(String(o.value))}
                        className="px-3 py-1.5 rounded-pill text-xs font-semibold border
                                   bg-kosha-surface text-ink-2 border-kosha-border disabled:opacity-50
                                   active:scale-[0.97] transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.2,0,0,1)]"
                      >
                        {o.label} ({fmt(Number(o.value))})
                      </button>
                    ))
                  })()}
                </div>

                <div className="mb-3">
                  <p className="text-[11px] font-semibold text-ink-3 uppercase tracking-wide mb-2">Paid with</p>
                  <div className="flex flex-wrap gap-2">
                    {PAYMENT_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPayMode(m.id)}
                        disabled={isPaySaving}
                        aria-pressed={payMode === m.id}
                        className={`min-h-[36px] px-3 py-1.5 rounded-pill text-xs font-semibold border transition-[background-color,border-color,color] duration-150
                          ${payMode === m.id
                            ? 'bg-brand-container text-on-brand-container border-brand/20'
                            : 'bg-kosha-surface text-ink-2 border-kosha-border'}`}
                      >{m.label}</button>
                    ))}
                  </div>
                </div>

                {payErr && (
                  <p className="text-expense-text text-sm mb-3" role="alert" aria-live="polite">
                    {payErr}
                  </p>
                )}

                <div className="sticky bottom-0 pt-2 pb-2 bg-gradient-to-t from-kosha-surface via-kosha-surface to-transparent">
                  <Button
                    variant="primary"
                    size="xl"
                    fullWidth
                    onClick={handleRecordPayment}
                    disabled={isPaySaving}
                    loading={isPaySaving}
                  >
                    {isPaySaving ? 'Recording…' : 'Record Payment'}
                  </Button>
                </div>
      </Sheet>

      {/* ── Add Loan Sheet ────────────────────────────────────────────── */}
      <Sheet
        open={showAdd}
        onClose={dismissAddLoanSheet}
        dismissOnBackdrop={!isAddSaving}
        showClose={!isAddSaving}
        title={editLoan ? 'Edit Loan' : 'Add Loan'}
        initialFocusSelector='input[name="loan-counterparty"]'
        contentClassName="px-5 pt-2 overflow-x-hidden"
      >

                {/* Direction toggle */}
                <div className="grid grid-cols-2 gap-2 mb-4">
                  <button
                    type="button"
                    disabled={isAddSaving}
                    onClick={() => setForm(f => ({ ...f, direction: 'given' }))}
                    className={`h-11 flex items-center justify-center gap-2 rounded-card text-[13px] font-semibold border transition-[transform,background-color,border-color,color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.97] disabled:opacity-50
                      ${form.direction === 'given'
                        ? 'bg-income-bg text-income-text border-income-border'
                        : 'bg-kosha-surface text-ink-3 border-kosha-border'}`}
                  >
                    <ArrowUpRight size={16} /> I Gave
                  </button>
                  <button
                    type="button"
                    disabled={isAddSaving}
                    onClick={() => setForm(f => ({ ...f, direction: 'taken' }))}
                    className={`h-11 flex items-center justify-center gap-2 rounded-card text-[13px] font-semibold border transition-[transform,background-color,border-color,color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.97] disabled:opacity-50
                      ${form.direction === 'taken'
                        ? 'bg-expense-bg text-expense-text border-expense-border'
                        : 'bg-kosha-surface text-ink-3 border-kosha-border'}`}
                  >
                    <ArrowDownLeft size={16} /> I Took
                  </button>
                </div>

                {/* Counterparty */}
                <div className="list-card mb-3">
                  <label className="list-row w-full cursor-pointer">
                    <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 flex items-center justify-center shrink-0 border border-kosha-border">
                      <Users size={14} className="text-ink-3" />
                    </div>
                    <input className="flex-1 bg-transparent text-[15px] text-ink outline-none min-w-0 disabled:opacity-50"
                      name="loan-counterparty"
                      placeholder={form.direction === 'given' ? 'Who did you lend to?' : 'Who did you borrow from?'}
                      value={form.counterparty}
                      disabled={isAddSaving}
                      onChange={e => setForm(f => ({ ...f, counterparty: e.target.value }))}
                      onPointerUp={(e) => e.currentTarget.focus()}
                    />
                  </label>
                </div>

                {/* Amount */}
                <div className="mb-3">
                  <Input
                    label="Amount"
                    icon={<span className="text-brand font-bold">₹</span>}
                    type="text" inputMode="decimal"
                    placeholder="0"
                    value={form.amount}
                    disabled={isAddSaving}
                    onChange={(e) => {
                      const next = sanitizeAmountInput(e.target.value)
                      if (next === null) return
                      setForm(f => ({ ...f, amount: next }))
                    }}
                  />
                </div>

                {/* Interest rate */}
                <div className="list-card mb-3">
                  <label className="list-row w-full cursor-pointer">
                    <div className="w-8 h-8 rounded-chip bg-warning-bg flex items-center justify-center shrink-0">
                      <Percent size={14} className="text-warning-text" />
                    </div>
                    <span className="text-[15px] text-ink-3 shrink-0">Interest</span>
                    <input className="flex-1 bg-transparent text-[15px] text-ink outline-none text-right min-w-0 disabled:opacity-50"
                      type="text" inputMode="decimal" pattern="[0-9.]*" name="loan-interest-rate" placeholder="0"
                      value={form.interest_rate}
                      disabled={isAddSaving}
                      onChange={e => setForm(f => ({ ...f, interest_rate: e.target.value }))}
                      onPointerUp={(e) => e.currentTarget.focus()}
                    />
                    <span className="text-[13px] text-ink-3 shrink-0">% /yr</span>
                  </label>
                </div>

                {/* Loan date */}
                <div className="list-card mb-3">
                  <div className="list-row w-full">
                    <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 flex items-center justify-center shrink-0 border border-kosha-border">
                      <Calendar size={14} className="text-ink-3" />
                    </div>
                    <span className="flex-1 text-[15px] text-ink">Loan Date</span>
                    <PixelDatePicker
                      name="loan-date"
                      value={form.loan_date}
                      onChange={(nextDate) => setForm(f => ({ ...f, loan_date: nextDate }))}
                      sheetTitle="Select loan date"
                      disabled={isAddSaving}
                    />
                  </div>
                </div>

                {/* Due date */}
                <div className="list-card mb-3">
                  <div className="list-row w-full">
                    <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 border border-kosha-border flex items-center justify-center shrink-0">
                      <CalendarDots size={14} className="text-brand" />
                    </div>
                    <span className="flex-1 text-[15px] text-ink">Expected Repayment</span>
                    <PixelDatePicker
                      name="loan-due-date"
                      value={form.due_date}
                      onChange={(nextDate) => setForm(f => ({ ...f, due_date: nextDate }))}
                      sheetTitle="Select repayment date"
                      clearable
                      disabled={isAddSaving}
                    />
                  </div>
                </div>

                {/* Note */}
                <div className="list-card mb-3">
                  <label className="list-row w-full cursor-pointer">
                    <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 flex items-center justify-center shrink-0 border border-kosha-border">
                      <FileText size={14} className="text-ink-3" />
                    </div>
                    <input className="flex-1 bg-transparent text-[15px] text-ink outline-none min-w-0 disabled:opacity-50"
                      name="loan-note"
                      placeholder="Note (optional)"
                      value={form.note}
                      disabled={isAddSaving}
                      onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
                      onPointerUp={(e) => e.currentTarget.focus()}
                    />
                  </label>
                </div>

                {formErr && (
                  <p className="text-expense-text text-sm mb-3" role="alert" aria-live="polite">
                    {formErr}
                  </p>
                )}

                <div className="sticky bottom-0 pt-2 pb-2 bg-gradient-to-t from-kosha-surface via-kosha-surface to-transparent">
                  <Button
                    variant="primary"
                    size="xl"
                    fullWidth
                    onClick={handleAdd}
                    disabled={isAddSaving}
                    loading={isAddSaving}
                  >
                    {isAddSaving ? (editLoan ? 'Saving…' : 'Adding…') : (editLoan ? 'Save Changes' : 'Add Loan')}
                  </Button>
                </div>
      </Sheet>

      {/* FAB */}
      {!embedded && !isViewingPartner && (
        <button
          type="button"
          className="fab-loans"
          aria-label="Add loan"
          onPointerUp={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return
            lastFabPointerUpRef.current = Date.now()
            openAddLoanSheet()
          }}
          onClick={() => {
            if (Date.now() - lastFabPointerUpRef.current < 700) return
            openAddLoanSheet()
          }}
        >
          <Plus size={24} className="text-brand-on" />
        </button>
      )}


    </PageHeaderPage>
  )
}
