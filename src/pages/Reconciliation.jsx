import { lazy, Suspense, useMemo, useState, useEffect, useCallback, useRef } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { M3_SPRING_SNAPPY } from '../lib/animations'
import { Warning, ArrowRight, ClockCounterClockwise, House, LinkSimple, ArrowCounterClockwise, Check } from '@phosphor-icons/react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAppMutation } from '../hooks/useAppMutation'
import { useAuth } from '../context/AuthContext'
import { useActiveWallet } from '../lib/walletStore'
import PartnerViewBanner from '../components/common/PartnerViewBanner'
import PageBackHeaderPage from '../components/layout/PageBackHeaderPage'
import SkeletonLayout from '../components/common/SkeletonLayout'
import EmptyState from '../components/common/EmptyState'
import LoadErrorCard from '../components/common/LoadErrorCard'
import FilterRow from '../components/common/FilterRow'
import { useAppToast } from '../context/ToastContext'
import { toToastMessage } from '../lib/errorTaxonomy'
import Button from '../components/ui/Button'
import Select from '../components/ui/Select'
import Input from '../components/ui/Input'
import { useTransactions, saveTransactionMutation, TRANSACTION_INSIGHTS_COLUMNS } from '../hooks/useTransactions'
import {
  clearLearnedReconciliationAliases,
  reportReconciliationFalsePositive,
  useReconciliationReviews,
  upsertReconciliationReview,
} from '../hooks/useReconciliationReviews'
import useWindowedList from '../hooks/useWindowedList'

import { EXPENSE_CATEGORIES, PAYMENT_MODES } from '../lib/categories'
import { fmt, fmtDate } from '../lib/utils'
import {
  buildLearnedStatementAliases,
  matchStatementEntries,
  parseStatementLines,
  statementDateRange,
} from '../lib/statementMatching'
import {
  buildReconciliationInsights,
  getReviewedReconciliationIds,
  setReviewedReconciliationIds,
} from '../lib/reconciliation'
import { detectConfidenceDrift, getDriftMessage, identifyDemotedAliases, calculateAliasQuality, identifyMerchantsInCooldown } from '../lib/reconciliationMetrics'
import { C } from '../lib/colors'

const ReconciliationOverviewPanel = lazy(() => import('../components/reconciliation/ReconciliationOverviewPanel'))

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'missing-category', label: 'Missing category' },
  { id: 'missing-details', label: 'Missing details' },
  { id: 'duplicates', label: 'Potential duplicates' },
]

const REVIEW_STATE_FILTERS = [
  { id: 'queue', label: 'In queue' },
  { id: 'linked', label: 'Linked' },
  { id: 'reviewed', label: 'Reviewed' },
]

const STATEMENT_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unlinked', label: 'Needs review' },
  { id: 'unmatched', label: 'No match' },
  { id: 'invalid', label: 'Can’t read' },
]
const STATEMENT_PAGE_SIZE = 20
const NO_ROWS = []

export default function Reconciliation() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const targetUserId = useActiveWallet()
  const isViewingPartner = !!targetUserId && !!user?.id && targetUserId !== user.id
  const [searchParams, setSearchParams] = useSearchParams()
  const [filter, setFilter] = useState('all')
  const [reviewStateFilter, setReviewStateFilter] = useState('queue')
  const [tab, setTab] = useState('queue')
  const [paymentModeFilter, setPaymentModeFilter] = useState('')

  const [localReviewedIds, setLocalReviewedIds] = useState(() => getReviewedReconciliationIds(targetUserId))

  // Update local reviewed IDs if wallet switches (handles offline/missing-table fallback)
  useEffect(() => {
    setLocalReviewedIds(getReviewedReconciliationIds(targetUserId))
  }, [targetUserId])

  const [savingId, setSavingId] = useState(null)
  const [statementActionBusy, setStatementActionBusy] = useState(false)
  const statementActionRef = useRef(false)
  const [resettingAliases, setResettingAliases] = useState(false)
  const [confirmingReset, setConfirmingReset] = useState(false)
  const confirmingResetTimerRef = useRef(null)
  const { pushToast } = useAppToast()
  const [statementInput, setStatementInput] = useState('')
  const [debouncedStatementInput, setDebouncedStatementInput] = useState('')
  const [highlightedTxnId, setHighlightedTxnId] = useState(null)
  const focusRanForRef = useRef(null)

  const saveTransaction = useAppMutation(saveTransactionMutation, { context: 'reconciliation:updateCategory' })
  const reportFalsePositiveMutation = useAppMutation(reportReconciliationFalsePositive, { context: 'reconciliation:reportMismatch' })
  const resetLearnedAliasesMutation = useAppMutation(clearLearnedReconciliationAliases, { context: 'reconciliation:resetAliases' })
  // Separate instances bind static mutation contexts per review outcome.
  const saveReviewed = useAppMutation(upsertReconciliationReview, { context: 'reconciliation:saveReviewed' })
  const saveLinked = useAppMutation(upsertReconciliationReview, { context: 'reconciliation:saveLinked' })

  // Debounce heavy parse+match work so a large paste doesn't block typing.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedStatementInput(statementInput), 250)
    return () => clearTimeout(t)
  }, [statementInput])

  const { data, loading, error: txnError, refetch: refetchTxns } = useTransactions({
    limit: 250,
    paymentMode: paymentModeFilter || undefined,
    columns: TRANSACTION_INSIGHTS_COLUMNS,
  })
  const {
    rows: reviewRows,
    reviewedIdSet: serverReviewedIds,
    linkedIdSet,
    unavailable: reviewTableUnavailable,
    loading: reviewsLoading,
    refetch: refetchReviews,
  } = useReconciliationReviews()

  const effectiveReviewedIds = useMemo(
    () => (reviewTableUnavailable ? localReviewedIds : serverReviewedIds),
    [reviewTableUnavailable, localReviewedIds, serverReviewedIds]
  )

  useEffect(() => {
    return () => {
      if (confirmingResetTimerRef.current) {
        clearTimeout(confirmingResetTimerRef.current)
        confirmingResetTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!reviewTableUnavailable || !targetUserId) return
    setReviewedReconciliationIds(localReviewedIds, targetUserId)
  }, [reviewTableUnavailable, localReviewedIds, targetUserId])

  const insights = useMemo(
    () => buildReconciliationInsights(data, effectiveReviewedIds),
    [data, effectiveReviewedIds]
  )

  const needsMatchingInsights = tab === 'matching' || tab === 'overview'
  const needsOverviewInsights = tab === 'overview'

  const statementEntries = useMemo(
    () => (needsMatchingInsights ? parseStatementLines(debouncedStatementInput) : []),
    [debouncedStatementInput, needsMatchingInsights]
  )

  // The queue list above is the latest 250 rows and follows the payment-mode
  // chip. Matching needs every entry around the statement's dates instead.
  const statementRange = useMemo(() => statementDateRange(statementEntries), [statementEntries])
  const { data: statementRangeRows } = useTransactions({
    startDate: statementRange?.from,
    endDate: statementRange?.to,
    columns: TRANSACTION_INSIGHTS_COLUMNS,
    enabled: needsMatchingInsights && !!statementRange,
  })
  const rangeRows = statementRange && statementRangeRows.length ? statementRangeRows : NO_ROWS
  const matchingPool = useMemo(() => {
    if (!rangeRows.length) return data
    const byId = new Map()
    for (const txn of data || []) byId.set(txn.id, txn)
    for (const txn of rangeRows) byId.set(txn.id, txn)
    return [...byId.values()]
  }, [data, rangeRows])

  const demotedMerchants = useMemo(
    () => (needsMatchingInsights ? identifyDemotedAliases(reviewRows, matchingPool, 2, 30) : new Set()),
    [reviewRows, matchingPool, needsMatchingInsights]
  )

  const merchantsInCooldown = useMemo(
    () => (needsMatchingInsights ? identifyMerchantsInCooldown(reviewRows, 14) : new Set()),
    [reviewRows, needsMatchingInsights]
  )

  const aliasQualities = useMemo(
    () => (needsMatchingInsights ? calculateAliasQuality(reviewRows, matchingPool, 30) : []),
    [reviewRows, matchingPool, needsMatchingInsights]
  )

  const learnedAliases = useMemo(
    () => (needsMatchingInsights ? buildLearnedStatementAliases(reviewRows, matchingPool, demotedMerchants) : []),
    [reviewRows, matchingPool, demotedMerchants, needsMatchingInsights]
  )

  const learnedAliasCount = learnedAliases.length

  const confidenceDrift = useMemo(
    () => detectConfidenceDrift(reviewRows),
    [reviewRows]
  )

  const driftMessage = useMemo(
    () => (needsMatchingInsights ? getDriftMessage(confidenceDrift) : null),
    [confidenceDrift, needsMatchingInsights]
  )

  const statementMatches = useMemo(
    () => (needsMatchingInsights ? matchStatementEntries(statementEntries, matchingPool, { aliases: learnedAliases }) : []),
    [statementEntries, matchingPool, learnedAliases, needsMatchingInsights]
  )

  const statementSummary = useMemo(() => {
    let valid = 0
    let matched = 0
    let highConfidence = 0
    let linkedSuggestions = 0
    for (const row of statementMatches) {
      if (row.entry.isValid) valid += 1
      if (row.best) matched += 1
      if (row.confidence === 'high') highConfidence += 1
      if (row.best?.txn?.id && linkedIdSet.has(row.best.txn.id)) linkedSuggestions += 1
    }
    const total = statementMatches.length
    const conversion = matched > 0 ? Math.round((linkedSuggestions / matched) * 100) : 0
    return { total, valid, matched, highConfidence, linkedSuggestions, conversion }
  }, [statementMatches, linkedIdSet])

  const statementValidationMessage = useMemo(() => {
    const trimmed = String(statementInput || '').trim()
    if (!trimmed) return ''
    if (trimmed.length < 10) {
      return 'Paste at least one valid transaction line (format: date, description, amount).'
    }
    if (!statementEntries.some((row) => row?.isValid)) {
      return 'No valid statement lines detected. Use format like: 24/03/2026, Swiggy, 542.00'
    }
    return ''
  }, [statementInput, statementEntries])

  const canUseStatementMatches = statementValidationMessage === '' && statementSummary.valid > 0

  const [statementFilter, setStatementFilter] = useState('all')
  // The row limit resets whenever the filter or the pasted text changes.
  const statementPageKey = `${statementFilter}:${debouncedStatementInput}`
  const [statementPage, setStatementPage] = useState({ key: '', limit: STATEMENT_PAGE_SIZE })
  const statementLimit = statementPage.key === statementPageKey ? statementPage.limit : STATEMENT_PAGE_SIZE

  const statementRowsByFilter = useMemo(() => {
    const unlinked = []
    const unmatched = []
    const invalid = []
    for (const row of statementMatches) {
      if (row.best?.txn?.id && !linkedIdSet.has(row.best.txn.id)) unlinked.push(row)
      if (row.entry.isValid && !row.best) unmatched.push(row)
      if (!row.entry.isValid) invalid.push(row)
    }
    return {
      all: statementMatches,
      unlinked,
      unmatched,
      invalid,
    }
  }, [statementMatches, linkedIdSet])
  const filteredStatementRows = statementRowsByFilter[statementFilter] || statementMatches

  const recentLinkDecisions = useMemo(() => {
    if (!needsMatchingInsights) return []

    const linkedRows = (reviewRows || [])
      .filter((row) => row?.status === 'linked' && row?.transaction_id)
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
      .slice(0, 5)

    return linkedRows.map((row) => {
      const txn = (matchingPool || []).find((item) => item.id === row.transaction_id)
      const parsed = parseStatementLines(row.statement_line || '')
      return {
        transactionId: row.transaction_id,
        statementPreview: parsed?.[0]?.description || row.statement_line || 'No statement line',
        transactionLabel: txn?.description || 'Transaction',
        amount: txn?.amount || null,
        date: txn?.date || null,
      }
    })
  }, [reviewRows, matchingPool, needsMatchingInsights])

  const visibleItems = useMemo(() => {
    let base = insights.candidates
    if (reviewStateFilter === 'queue') {
      base = base.filter((item) => !effectiveReviewedIds.has(item?.txn?.id))
    } else if (reviewStateFilter === 'linked') {
      base = base.filter((item) => linkedIdSet.has(item?.txn?.id))
    } else if (reviewStateFilter === 'reviewed') {
      base = base.filter((item) => {
        const id = item?.txn?.id
        return effectiveReviewedIds.has(id) && !linkedIdSet.has(id)
      })
    }

    if (filter === 'missing-category') return base.filter((item) => item.flags.missingCategory)
    if (filter === 'missing-details') {
      return base.filter((item) => item.flags.missingDescription || item.flags.missingPaymentMode)
    }
    if (filter === 'duplicates') return base.filter((item) => item.flags.potentialDuplicate)
    return base
  }, [insights.candidates, reviewStateFilter, effectiveReviewedIds, linkedIdSet, filter])

  const {
    containerRef: queueListRef,
    startIndex: queueStartIndex,
    endIndex: queueEndIndex,
    topPadding: queueTopPadding,
    bottomPadding: queueBottomPadding,
    measureElement: measureQueueRow,
    scrollToIndex: scrollQueueToIndex,
  } = useWindowedList({
    count: visibleItems.length,
    estimateSize: 196,
    overscan: 6,
    enabled: true,
    resetKey: `${tab}:${reviewStateFilter}:${filter}:${paymentModeFilter}`,
    initialCount: 24,
  })

  const renderedQueueItems = useMemo(
    () => visibleItems.slice(queueStartIndex, queueEndIndex),
    [visibleItems, queueStartIndex, queueEndIndex]
  )

  const candidateStats = useMemo(() => {
    let queue = 0
    let linked = 0
    let reviewed = 0
    let missingCategory = 0
    let missingDetails = 0
    let duplicates = 0
    for (const item of insights.candidates) {
      const id = item?.txn?.id
      const isLinked = linkedIdSet.has(id)
      const isReviewed = effectiveReviewedIds.has(id)
      if (!isReviewed) queue += 1
      if (isLinked) linked += 1
      else if (isReviewed) reviewed += 1
      if (item.flags.missingCategory) missingCategory += 1
      if (item.flags.missingDescription || item.flags.missingPaymentMode) missingDetails += 1
      if (item.flags.potentialDuplicate) duplicates += 1
    }
    return {
      reviewCounts: { queue, linked, reviewed },
      qualityCounts: {
        all: insights.candidates.length,
        'missing-category': missingCategory,
        'missing-details': missingDetails,
        duplicates,
      },
      resolved: linked + reviewed,
    }
  }, [insights.candidates, effectiveReviewedIds, linkedIdSet])

  const reviewCounts = candidateStats.reviewCounts
  const qualityCounts = candidateStats.qualityCounts

  const reviewProgress = useMemo(() => {
    const total = insights.candidates.length
    if (!total) {
      return { total: 0, resolved: 0, queue: 0, pct: 100 }
    }

    const resolved = candidateStats.resolved
    const queue = Math.max(0, total - resolved)
    const pct = Math.round((resolved / total) * 100)

    return { total, resolved, queue, pct }
  }, [insights.candidates, candidateStats.resolved])

  const reconciliationFunnel = useMemo(() => {
    if (!needsOverviewInsights) {
      return [
        { name: 'Candidates', value: 0, fill: C.brand },
        { name: 'Reviewed', value: 0, fill: C.income },
        { name: 'Linked', value: 0, fill: C.invest },
      ]
    }

    const candidates = insights.candidates.length
    const reviewedOrLinked = reviewProgress.resolved
    const linked = reviewCounts.linked

    return [
      { name: 'Candidates', value: candidates, fill: C.brand },
      { name: 'Reviewed', value: reviewedOrLinked, fill: C.income },
      { name: 'Linked', value: linked, fill: C.invest },
    ]
  }, [insights.candidates.length, reviewProgress.resolved, reviewCounts.linked, needsOverviewInsights])

  const linkedConversion = useMemo(() => {
    const candidates = reconciliationFunnel[0]?.value || 0
    const linked = reconciliationFunnel[2]?.value || 0
    if (candidates <= 0) return 0
    return Math.round((linked / candidates) * 100)
  }, [reconciliationFunnel])

  const turnaroundDistribution = useMemo(() => {
    if (!needsOverviewInsights) {
      return {
        buckets: [],
        totalResolved: 0,
        medianDays: 0,
      }
    }

    const txnById = new Map((Array.isArray(data) ? data : []).map((txn) => [txn?.id, txn]))

    const buckets = [
      { id: '0-1', label: '0-1d', min: 0, max: 1, count: 0 },
      { id: '2-3', label: '2-3d', min: 2, max: 3, count: 0 },
      { id: '4-7', label: '4-7d', min: 4, max: 7, count: 0 },
      { id: '8-14', label: '8-14d', min: 8, max: 14, count: 0 },
      { id: '15+', label: '15+d', min: 15, max: Number.POSITIVE_INFINITY, count: 0 },
    ]

    const dayMs = 24 * 60 * 60 * 1000
    const leadTimes = []

    for (const row of (Array.isArray(reviewRows) ? reviewRows : [])) {
      if (!['reviewed', 'linked'].includes(row?.status)) continue

      const txn = txnById.get(row?.transaction_id)
      const resolvedAt = new Date(row?.updated_at || row?.created_at || 0).getTime()
      const txnAt = new Date(txn?.date || txn?.created_at || row?.created_at || 0).getTime()

      if (!Number.isFinite(resolvedAt) || !Number.isFinite(txnAt)) continue

      const daysToResolve = Math.max(0, Math.floor((resolvedAt - txnAt) / dayMs))
      leadTimes.push(daysToResolve)

      const bucket = buckets.find((item) => daysToResolve >= item.min && daysToResolve <= item.max)
      if (bucket) bucket.count += 1
    }

    const sortedLeadTimes = [...leadTimes].sort((a, b) => a - b)
    const middleIndex = Math.floor(sortedLeadTimes.length / 2)
    const medianDays = sortedLeadTimes.length
      ? (sortedLeadTimes.length % 2 === 0
          ? (sortedLeadTimes[middleIndex - 1] + sortedLeadTimes[middleIndex]) / 2
          : sortedLeadTimes[middleIndex])
      : 0

    return {
      buckets,
      totalResolved: leadTimes.length,
      medianDays: Math.round(medianDays * 10) / 10,
    }
  }, [reviewRows, data, needsOverviewInsights])

  const hasTransactions = (data || []).length > 0
  const hasActiveFilters = reviewStateFilter !== 'queue' || filter !== 'all' || !!paymentModeFilter

  useEffect(() => {
    const tabParam = searchParams.get('tab')
    const hasTab = !!(tabParam && ['queue', 'matching', 'overview'].includes(tabParam))
    const view = searchParams.get('view') || searchParams.get('state')
    const hasView = !!(view && REVIEW_STATE_FILTERS.some((item) => item.id === view))
    const quality = searchParams.get('quality') || searchParams.get('filter')
    const hasQuality = !!(quality && FILTERS.some((item) => item.id === quality))

    if (!hasTab && !hasView && !hasQuality) return

    if (hasTab) setTab(tabParam)
    if (hasView) { setReviewStateFilter(view); setTab('queue') }
    if (hasQuality) { setFilter(quality); setTab('queue') }

    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (hasTab) next.delete('tab')
      if (hasView) { next.delete('view'); next.delete('state') }
      if (hasQuality) { next.delete('quality'); next.delete('filter') }
      return next
    }, { replace: true })
    // NOTE: `searchParams` intentionally excluded — using functional setSearchParams instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setSearchParams, searchParams.get('tab'), searchParams.get('view'), searchParams.get('state'), searchParams.get('quality'), searchParams.get('filter')])

  const focusTxnId = searchParams.get('focus')

  useEffect(() => {
    if (!focusTxnId || focusRanForRef.current === focusTxnId) return

    const focusIndex = visibleItems.findIndex((item) => item?.txn?.id === focusTxnId)
    if (focusIndex < 0) return

    focusRanForRef.current = focusTxnId

    scrollQueueToIndex(focusIndex, { behavior: 'smooth', block: 'center' })
    setHighlightedTxnId(focusTxnId)

    const scrollTimer = setTimeout(() => {
      const el = document.getElementById(`recon-item-${focusTxnId}`)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 70)

    const clearTimer = setTimeout(() => setHighlightedTxnId(null), 2400)

    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('focus')
      return next
    }, { replace: true })

    return () => {
      clearTimeout(scrollTimer)
      clearTimeout(clearTimer)
    }
  }, [focusTxnId, visibleItems, scrollQueueToIndex, setSearchParams])

  const markReviewedLocal = useCallback((id) => {
    if (!id) return
    setLocalReviewedIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }, [])

  const persistReview = useCallback(async (id, status = 'reviewed', statementLine = null) => {
    if (!id) return false
    const mutation = status === 'linked' ? saveLinked : saveReviewed
    const result = await mutation.mutateAsync({
      transactionId: id,
      status,
      statementLine,
    })

    if (result?.unavailable) {
      markReviewedLocal(id)
      return false
    }

    await refetchReviews()
    return true
  }, [markReviewedLocal, refetchReviews, saveLinked, saveReviewed])

  const markReviewed = useCallback(async (id) => {
    if (isViewingPartner) return
    try {
      await persistReview(id, 'reviewed')
      pushToast('Marked as reviewed.')
    } catch (error) {
      pushToast(toToastMessage(error, 'Could not save reviewed state.'))
    }
  }, [isViewingPartner, persistReview, pushToast])

  // One statement action at a time: a double tap would otherwise send the
  // mutation twice before the button re-renders as disabled.
  const runStatementAction = useCallback(async (action) => {
    if (isViewingPartner || statementActionRef.current) return
    statementActionRef.current = true
    setStatementActionBusy(true)
    try {
      await action()
    } finally {
      statementActionRef.current = false
      setStatementActionBusy(false)
    }
  }, [isViewingPartner])

  const markLinked = useCallback((id, statementLine) => runStatementAction(async () => {
    try {
      await persistReview(id, 'linked', statementLine || null)
      pushToast('Linked to statement line.')
    } catch (error) {
      pushToast(toToastMessage(error, 'Could not save linked state.'))
    }
  }), [persistReview, pushToast, runStatementAction])

  const reportFalsePositive = useCallback((id, statementLine) => runStatementAction(async () => {
    try {
      const result = await reportFalsePositiveMutation.mutateAsync({
        transactionId: id,
        statementLine: statementLine || null,
      })
      if (result?.skipped) {
        pushToast('This entry is already reviewed, so its review was kept.')
        return
      }
      if (!result?.unavailable) await refetchReviews()
      pushToast('Marked as mismatch for future tuning.')
    } catch (error) {
      pushToast(toToastMessage(error, 'Could not report mismatch.'))
    }
  }), [refetchReviews, reportFalsePositiveMutation, pushToast, runStatementAction])

  const setCategory = useCallback(async (id, category) => {
    if (isViewingPartner || !id || !category || savingId || reviewsLoading) return
    setSavingId(id)
    try {
      await saveTransaction.mutateAsync({ id, payload: { category } })
      await persistReview(id, 'reviewed')
      pushToast('Category updated and item reconciled.')
    } catch (error) {
      pushToast(toToastMessage(error, 'Could not update category.'))
    } finally {
      setSavingId(null)
    }
  }, [isViewingPartner, savingId, reviewsLoading, persistReview, saveTransaction, pushToast])

  const resetLearnedAliases = useCallback(async () => {
    if (isViewingPartner || resettingAliases || reviewTableUnavailable) return
    if (!confirmingReset) {
      setConfirmingReset(true)
      pushToast(`This forgets ${learnedAliasCount} learned match${learnedAliasCount === 1 ? '' : 'es'}. Tap Confirm to reset.`)
      if (confirmingResetTimerRef.current) clearTimeout(confirmingResetTimerRef.current)
      confirmingResetTimerRef.current = setTimeout(() => {
        confirmingResetTimerRef.current = null
        setConfirmingReset(false)
      }, 5000)
      return
    }
    if (confirmingResetTimerRef.current) {
      clearTimeout(confirmingResetTimerRef.current)
      confirmingResetTimerRef.current = null
    }
    setConfirmingReset(false)
    setResettingAliases(true)
    try {
      await resetLearnedAliasesMutation.mutateAsync()
      await refetchReviews()
      pushToast('Learned aliases were reset.')
    } catch (error) {
      pushToast(toToastMessage(error, 'Could not reset learned aliases.'))
    } finally {
      setResettingAliases(false)
    }
  }, [isViewingPartner, resettingAliases, reviewTableUnavailable, confirmingReset, learnedAliasCount, refetchReviews, resetLearnedAliasesMutation, pushToast])

  const TABS = [
    { id: 'queue', label: 'Queue', count: reviewProgress.queue },
    { id: 'matching', label: 'Matching', count: statementSummary.total || null },
    { id: 'overview', label: 'Overview', count: null },
  ]

  return (
    <PageBackHeaderPage
      title="Reconciliation"
      onBack={() => navigate(-1)}
      rightSlot={(
        <button
          type="button"
          onClick={() => navigate('/')}
          className="w-9 h-9 rounded-pill flex items-center justify-center bg-kosha-surface-2 transition-[transform,background-color] duration-200 ease-[var(--ds-spring-fast)] active:scale-95 active:bg-kosha-border"
          aria-label="Go to home"
        >
          <House size={16} className="text-ink-2" />
        </button>
      )}
      contentClassName="page page--no-nav min-h-0"
    >
      <div className="page-stack">
      <PartnerViewBanner />

      {/* ── Summary strip ──────────────────────────────────── */}
      <div className="fade-up fade-up-1 card p-0 overflow-hidden">
        <div className="px-4 py-5 bg-kosha-card-header border-b border-kosha-border flex items-center justify-between gap-4">
          <div className="flex flex-col items-start text-left min-w-0">
            <p className="text-[22px] font-bold text-ink tracking-tight leading-tight truncate">Reconciliation</p>
            <p className="text-[12px] text-ink-3 mt-1 leading-relaxed">
              {reviewProgress.queue > 0
                ? `${reviewProgress.queue} item${reviewProgress.queue > 1 ? 's' : ''} need attention`
                : 'Queue clear. Your records look healthy.'}
            </p>
          </div>
          <img src="/illustrations/reconciliation_empty.webp" alt="Reconciliation" className="w-24 sm:w-40 h-auto object-contain illustration shrink-0" />
        </div>

        <div className="px-4 py-3.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="mini-panel px-3 py-2.5">
              <p className="text-[11px] text-ink-3">Queue</p>
              <p className="text-[15px] font-semibold text-ink tabular-nums mt-1">{insights.counts.queue}</p>
            </div>
            <div className="mini-panel px-3 py-2.5">
              <p className="text-[11px] text-ink-3">Linked</p>
              <p className="text-[15px] font-semibold text-income-text tabular-nums mt-1">{reviewCounts.linked}</p>
            </div>
            <div className="mini-panel px-3 py-2.5">
              <p className="text-[11px] text-ink-3">No category</p>
              <p className="text-[15px] font-semibold text-warning-text tabular-nums mt-1">{insights.counts.missingCategory}</p>
            </div>
            <div className="mini-panel px-3 py-2.5">
              <p className="text-[11px] text-ink-3">Duplicates</p>
              <p className="text-[15px] font-semibold text-expense-text tabular-nums mt-1">{insights.counts.potentialDuplicate}</p>
            </div>
          </div>

          <div className="mt-3.5 mini-panel px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 mb-1">
              <p className="text-[11px] font-semibold text-ink-3">Review progress</p>
              <p className="text-[11px] text-ink-3 tabular-nums">{reviewProgress.resolved}/{reviewProgress.total || 0}</p>
            </div>
            <ReviewProgressBar pct={reviewProgress.pct} />
          </div>
        </div>
      </div>

      {confidenceDrift?.drifting && Number(confidenceDrift?.drift || 0) >= 25 && (
        <div className="rounded-card border border-warning-border bg-warning-bg px-3 py-2.5 flex items-start gap-2">
          <Warning size={14} className="text-warning-text shrink-0 mt-0.5" />
          <div>
            <p className="text-[12px] font-semibold text-warning-text">Match quality is declining</p>
            <p className="text-[11px] text-ink-3 mt-0.5">
              Recent linking confidence dropped by {confidenceDrift.drift}% versus baseline. Review links carefully before confirming.
            </p>
          </div>
        </div>
      )}

      {/* ── Tab bar ────────────────────────────────────────── */}
      <div className="fade-up fade-up-2 card-inset p-1.5 grid grid-cols-3 gap-1">
        {TABS.map((t) => {
          const active = t.id === tab
          return (
            <motion.button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              whileTap={{ scale: 0.98 }}
              transition={{ duration: 0.12 }}
              aria-pressed={active}
              className={`relative h-10 rounded-card text-[11px] sm:text-[12px] font-semibold transition-colors duration-150 border
                ${active
                  ? 'text-brand border-brand/20 shadow-card'
                  : 'bg-transparent text-ink-3 border-transparent hover:bg-kosha-surface'}`}
            >
              {active && (
                <motion.span
                  layoutId="recon-tab-pill"
                  aria-hidden="true"
                  className="absolute inset-0 rounded-card bg-kosha-surface shadow-card"
                  transition={M3_SPRING_SNAPPY}
                />
              )}
              <span className="relative z-10 inline-flex items-center">
                {t.label}
                {t.count != null && (
                  <span className={`ml-1 text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${active ? 'bg-brand-container text-on-brand-container' : 'bg-kosha-surface-2 text-ink-3'}`}>
                    {t.count}
                  </span>
                )}
              </span>
            </motion.button>
          )
        })}
      </div>

      {/* ── TAB: Queue ─────────────────────────────────────── */}
      {tab === 'queue' && (
        <>
          <div className="sticky-toolbar">
            <FilterRow className="mb-2">
              {REVIEW_STATE_FILTERS.map((chip) => {
                const active = chip.id === reviewStateFilter
                const count = reviewCounts[chip.id] || 0
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setReviewStateFilter(chip.id)}
                    aria-pressed={active}
                    className={`chip-control ${active ? 'chip-control-active' : 'chip-control-muted'}`}
                  >
                    {chip.label}
                    <span className={`text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${active ? 'bg-black/10 text-current' : 'bg-kosha-surface-2 text-ink-3'}`}>
                      {count}
                    </span>
                  </button>
                )
              })}
            </FilterRow>

            <FilterRow>
              {FILTERS.map((chip) => {
                const active = chip.id === filter
                const count = qualityCounts[chip.id] || 0
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setFilter(chip.id)}
                    aria-pressed={active}
                    className={`chip-control ${active ? 'chip-control-active' : 'chip-control-muted'}`}
                  >
                    {chip.label}
                    <span className={`text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${active ? 'bg-black/10 text-current' : 'bg-kosha-surface-2 text-ink-3'}`}>
                      {count}
                    </span>
                  </button>
                )
              })}
            </FilterRow>

            <FilterRow className="mt-2">
              <button
                type="button"
                onClick={() => setPaymentModeFilter('')}
                aria-pressed={!paymentModeFilter}
                className={`chip-control ${!paymentModeFilter ? 'chip-control-active' : 'chip-control-muted'}`}
              >
                All payment modes
              </button>

              {PAYMENT_MODES.map((mode) => {
                const active = paymentModeFilter === mode.id
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setPaymentModeFilter(mode.id)}
                    aria-pressed={active}
                    className={`chip-control ${active ? 'chip-control-active' : 'chip-control-muted'}`}
                  >
                    {mode.label}
                  </button>
                )
              })}
            </FilterRow>
          </div>

          {loading ? (
            <SkeletonLayout
              sections={[
                { type: 'block', height: 'h-[160px]' },
                { type: 'block', height: 'h-[160px]' },
                { type: 'block', height: 'h-[160px]' },
              ]}
            />
          ) : txnError && data.length === 0 ? (
            <LoadErrorCard title="Couldn’t load your transactions" onRetry={refetchTxns} />
          ) : !hasTransactions && !hasActiveFilters ? (
            <EmptyState
              className="py-6"
              imageUrl="/illustrations/reconciliation_empty.webp"
              title="Nothing to reconcile yet"
              description="Add transactions first. Reconciliation checks will surface here."
              actionLabel="Go to transactions"
              onAction={() => navigate('/transactions')}
            />
          ) : visibleItems.length === 0 ? (
            <EmptyState
              className="py-6"
              imageUrl="/illustrations/all_done.webp"
              title={hasActiveFilters ? 'No items for selected filters' : 'Queue is clear'}
              description={
                hasActiveFilters
                  ? 'Try resetting filters to inspect the full reconciliation queue.'
                  : reviewStateFilter === 'queue'
                  ? 'No pending items right now. Your data quality looks good.'
                  : 'Try switching view or quality filters to inspect more items.'
              }
              actionLabel={hasActiveFilters ? 'Reset filters' : 'Open transactions'}
              onAction={hasActiveFilters
                ? () => {
                    setReviewStateFilter('queue')
                    setFilter('all')
                    setPaymentModeFilter('')
                  }
                : () => navigate('/transactions')}
            />
          ) : (
            <div ref={queueListRef} className="space-y-2.5" style={{ overflowAnchor: 'none' }}>
              {queueTopPadding > 0 && <div aria-hidden="true" style={{ height: `${queueTopPadding}px` }} />}
                {renderedQueueItems.map((item, localIndex) => {
                  const rowIndex = queueStartIndex + localIndex
                  const txn = item.txn
                  const disabled = savingId === txn.id
                  return (
                    <div
                      key={txn.id}
                      ref={(node) => measureQueueRow(rowIndex, node)}
                      id={`recon-item-${txn.id}`}
                      className={`card p-4 ${highlightedTxnId === txn.id ? 'txn-focus-highlight' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink truncate">
                            {txn.description || 'No description'}
                          </p>
                          <p className="text-caption text-ink-3 mt-0.5">
                            {fmtDate(txn.date)} · {txn.type} · {fmt(Number(txn.amount || 0))}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate(`/transactions?focus=${txn.id}`)}
                          className="chip-control chip-control-sm bg-kosha-surface text-ink-2 border-kosha-border hover:bg-kosha-surface-2 whitespace-nowrap"
                        >
                          Open <ArrowRight size={13} />
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2 mt-3">
                        {item.flags.missingDescription && <span className="text-[11px] font-medium px-2 py-0.5 rounded-pill border bg-warning-bg text-warning-text border-warning-border">Missing description</span>}
                        {item.flags.missingCategory && <span className="text-[11px] font-medium px-2 py-0.5 rounded-pill border bg-warning-bg text-warning-text border-warning-border">Missing category</span>}
                        {item.flags.missingPaymentMode && <span className="text-[11px] font-medium px-2 py-0.5 rounded-pill border bg-warning-bg text-warning-text border-warning-border">Missing payment mode</span>}
                        {item.flags.potentialDuplicate && (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-pill border bg-expense-bg text-expense-text border-expense-border">{item.duplicateCount} potential duplicates</span>
                        )}
                      </div>
                      {!isViewingPartner && item.flags.missingCategory && txn.type === 'expense' && (
                        <div className="mt-3 pt-3 border-t border-kosha-border">
                          <Select
                            name="recon-category"
                            label="Set category"
                            className="w-full md:max-w-[240px]"
                            value=""
                            onChange={(e) => {
                              const value = e.target.value
                              if (value) {
                                void setCategory(txn.id, value)
                              }
                            }}
                            disabled={disabled}
                            placeholder="Choose category…"
                            options={EXPENSE_CATEGORIES.map((cat) => ({
                              value: cat.id,
                              label: cat.label,
                            }))}
                          />
                        </div>
                      )}

                      {!isViewingPartner && (
                        <div className="flex flex-wrap items-center justify-end gap-2 mt-3">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={disabled}
                            onClick={() => { void markReviewed(txn.id) }}
                          >
                            Mark reviewed
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                })}
              {queueBottomPadding > 0 && <div aria-hidden="true" style={{ height: `${queueBottomPadding}px` }} />}
            </div>
          )}
        </>
      )}

      {/* ── TAB: Matching ──────────────────────────────────── */}
      {tab === 'matching' && (
        <>
          <div className="card p-4">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <p className="text-sm font-semibold text-ink">Match bank statements</p>
                <p className="text-caption text-ink-3 mt-1">
                  Paste rows in date, description, amount format.
                </p>
                <p className="text-[11px] text-ink-4 mt-1">
                  Learned aliases: {learnedAliasCount}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!isViewingPartner && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    icon={<ArrowCounterClockwise size={13} />}
                    loading={resettingAliases}
                    onClick={() => { void resetLearnedAliases() }}
                    disabled={learnedAliasCount === 0 || resettingAliases || reviewTableUnavailable}
                  >
                    {resettingAliases ? 'Resetting' : confirmingReset ? 'Confirm' : 'Reset'}
                  </Button>
                )}
                <div className="w-9 h-9 rounded-full bg-ink/[0.06] text-ink flex items-center justify-center">
                  <LinkSimple size={16} />
                </div>
              </div>
            </div>

            {driftMessage && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                className={`rounded-card border mb-3 px-3 py-2.5 flex items-start gap-2 ${
                  driftMessage.severity === 'warning'
                    ? 'border-warning-border bg-warning-bg'
                    : 'border-brand/20 bg-brand-container'
                }`}
              >
                <Warning
                  size={14}
                  className={`shrink-0 mt-0.5 ${
                    driftMessage.severity === 'warning' ? 'text-warning-text' : 'text-ink'
                  }`}
                />
                <div>
                  <p className={`text-[12px] font-semibold ${
                    driftMessage.severity === 'warning' ? 'text-warning-text' : 'text-ink'
                  }`}>
                    {driftMessage.title}
                  </p>
                  <p className="text-[11px] text-ink-3 mt-0.5">{driftMessage.message}</p>
                </div>
              </motion.div>
            )}

            <Input
              type="textarea"
              rows={4}
              name="statement-input"
              label="Paste statement entries"
              value={statementInput}
              onChange={(e) => setStatementInput(e.target.value)}
              placeholder={[
                '24/03/2026, Swiggy, 542.00',
                '2026-03-22 | Uber | 318',
                '21-03-2026\tSalary\t50000',
              ].join('\n')}
            />

            {statementValidationMessage && (
              <div className="mt-3 rounded-card border border-warning-border bg-warning-bg px-3 py-2.5 flex items-start gap-2">
                <Warning size={14} className="text-warning-text shrink-0 mt-0.5" />
                <p className="text-[11px] text-warning-text">{statementValidationMessage}</p>
              </div>
            )}

            {canUseStatementMatches && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3">
                <Metric label="Lines" value={statementSummary.total} compact />
                <Metric label="Parseable" value={statementSummary.valid} tone="text-ink" compact />
                <Metric label="Matched" value={statementSummary.matched} tone="text-income-text" compact />
                <Metric label="High conf." value={statementSummary.highConfidence} tone="text-income-text" compact />
              </div>
            )}

            {canUseStatementMatches && (
              <>
                <FilterRow className="mt-3">
                  {STATEMENT_FILTERS.map((chip) => {
                    const active = chip.id === statementFilter
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setStatementFilter(chip.id)}
                        aria-pressed={active}
                        className={`chip-control ${active ? 'chip-control-active' : 'chip-control-muted'}`}
                      >
                        {chip.label}
                        <span className={`text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${active ? 'bg-black/10 text-current' : 'bg-kosha-surface-2 text-ink-3'}`}>
                          {statementRowsByFilter[chip.id].length}
                        </span>
                      </button>
                    )
                  })}
                </FilterRow>
                <div className="space-y-2 mt-3">
                  {filteredStatementRows.slice(0, statementLimit).map((row) => (
                    <StatementMatchRow
                      key={row.entry.id}
                      row={row}
                      onOpen={(id) => navigate(`/transactions?focus=${id}`)}
                      linkedIdSet={linkedIdSet}
                      onLink={(id, line) => markLinked(id, line)}
                      onReject={(id, line) => reportFalsePositive(id, line)}
                      busy={statementActionBusy}
                      readOnly={isViewingPartner}
                    />
                  ))}
                  {filteredStatementRows.length === 0 && (
                    <p className="text-caption text-ink-3 px-1">No lines in this view.</p>
                  )}
                </div>
                {filteredStatementRows.length > statementLimit && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    fullWidth
                    className="mt-2"
                    onClick={() => setStatementPage({ key: statementPageKey, limit: statementLimit + STATEMENT_PAGE_SIZE })}
                  >
                    {`Show ${Math.min(STATEMENT_PAGE_SIZE, filteredStatementRows.length - statementLimit)} more of ${filteredStatementRows.length - statementLimit} remaining`}
                  </Button>
                )}
              </>
            )}
          </div>

          {recentLinkDecisions.length > 0 && (
            <div className="card p-4">
              <div className="flex items-center gap-2 mb-2.5">
                <ClockCounterClockwise size={14} className="text-ink-4" />
                <p className="text-[12px] font-semibold text-ink-2">Recent matching decisions</p>
              </div>
              <div className="space-y-2">
                {recentLinkDecisions.map((row) => (
                  <div key={row.transactionId} className="mini-panel px-3 py-2.5">
                    <p className="text-[12px] text-ink-2 truncate">{row.statementPreview}</p>
                    <p className="text-[11px] text-ink-4 mt-0.5 truncate">
                      Linked to: {row.transactionLabel}
                      {row.amount != null ? ` · ${fmt(Number(row.amount || 0))}` : ''}
                      {row.date ? ` · ${fmtDate(row.date)}` : ''}
                    </p>
                    <button
                      type="button"
                      className="text-[11px] font-semibold text-accent-text mt-1 inline-flex items-center gap-1"
                      onClick={() => navigate(`/transactions?focus=${row.transactionId}`)}
                    >
                      Open <ArrowRight size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(aliasQualities.length > 0 || demotedMerchants.size > 0) && (
            <div className="card p-4">
              <p className="text-[12px] font-semibold text-ink-2 mb-2.5">Merchant recognition</p>
              
              {aliasQualities.length > 0 && (
                <div className="mb-3">
                  <p className="text-[11px] text-ink-3 mb-1.5">Top merchant matches (30-day)</p>
                  <div className="space-y-1">
                    {aliasQualities.slice(0, 3).map((alias) => (
                      <div key={alias.merchant} className="mini-panel px-2.5 py-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] text-ink-2 truncate">{alias.merchant}</p>
                          <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap ${
                            alias.qualityScore >= 90 ? 'bg-income-bg text-income-text'
                            : alias.qualityScore >= 70 ? 'bg-kosha-surface-2 text-ink border border-kosha-border'
                            : 'bg-warning-bg text-warning-text'
                          }`}>
                            {alias.qualityScore}%
                          </span>
                        </div>
                        <p className="text-[11px] text-ink-4 mt-0.5">{alias.successCount} linked, {alias.rejectionCount} rejected</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {demotedMerchants.size > 0 && (
                <div>
                  <p className="text-[11px] text-ink-3 mb-1.5">Skipped merchants (2+ mismatches)</p>
                  <div className="space-y-1">
                    {Array.from(demotedMerchants).slice(0, 3).map((merchant) => {
                      const inCooldown = merchantsInCooldown.has(merchant)
                      return (
                        <div key={merchant} className={`rounded-card border px-2.5 py-1.5 ${
                          inCooldown ? 'border-warning-border bg-warning-bg' : 'border-expense-border bg-expense-bg'
                        }`}>
                          <p className={`text-[11px] truncate ${inCooldown ? 'text-warning-text' : 'text-expense-text'}`}>{merchant}</p>
                          <p className="text-[11px] text-ink-4 mt-0.5">
                            {inCooldown
                              ? 'Cooldown active — paused for 14 days.'
                              : 'Cooldown completed — can be learned again.'}
                          </p>
                        </div>
                      )
                    })}
                  </div>
                  {demotedMerchants.size > 3 && (
                    <p className="text-[11px] text-ink-4 mt-1.5">+{demotedMerchants.size - 3} more</p>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ── TAB: Overview ──────────────────────────────────── */}
      {tab === 'overview' && (
        <Suspense
          fallback={(
            <SkeletonLayout
              className="space-y-3"
              sections={[
                { type: 'block', height: 'h-[140px]' },
                { type: 'block', height: 'h-[230px]' },
                { type: 'block', height: 'h-[230px]' },
              ]}
            />
          )}
        >
          <ReconciliationOverviewPanel
            reconciliationFunnel={reconciliationFunnel}
            linkedConversion={linkedConversion}
            turnaroundDistribution={turnaroundDistribution}
            statementSummary={statementSummary}
            learnedAliasCount={learnedAliasCount}
          />
        </Suspense>
      )}
      </div>


    </PageBackHeaderPage>
  )
}

function Metric({ label, value, tone = 'text-ink', compact }) {
  return (
    <div className="mini-panel p-2.5">
      <p className="text-caption text-ink-3">{label}</p>
      <p className={`${compact ? 'text-[15px]' : 'text-lg'} font-bold tabular-nums ${tone}`}>{value}</p>
    </div>
  )
}

function ReviewProgressBar({ pct }) {
  const shouldReduceMotion = useReducedMotion()
  const clamped = Math.max(0, Math.min(1, Number(pct || 0) / 100))
  return (
    <div className="h-1.5 rounded-pill bg-kosha-border overflow-hidden">
      <motion.div
        className="h-full w-full origin-left rounded-pill bg-brand will-change-transform"
        initial={shouldReduceMotion ? false : { scaleX: 0 }}
        animate={{ scaleX: clamped }}
        transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.35, ease: [0.05, 0.7, 0.1, 1] }}
      />
    </div>
  )
}

function ConfidenceBadge({ confidence }) {
  const isHigh = confidence === 'high'
  const isMed  = confidence === 'medium'

  return (
    <span
      className={`text-[11px] px-2 py-1 rounded-full font-semibold whitespace-nowrap select-none ${
        isHigh  ? 'bg-income-bg text-income-text ring-1 ring-income-text/20'
        : isMed ? 'bg-warning-bg text-warning-text'
        : 'bg-kosha-surface-2 text-ink-3'
      }`}
    >
      {confidence}
    </span>
  )
}

function StatementMatchRow({ row, onOpen, onLink, onReject, linkedIdSet, busy = false, readOnly = false }) {
  const best    = row.best
  const entry   = row.entry
  const isLinked = !!(best?.txn?.id && linkedIdSet?.has(best.txn.id))

  const borderColor = row.confidence === 'high'   ? 'border-l-income-text'
                    : row.confidence === 'medium' ? 'border-l-warning-text'
                    : 'border-l-ink-3'

  return (
    <div
      className={`rounded-card border border-kosha-border border-l-4 ${borderColor} bg-kosha-surface p-3`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-ink-2 truncate">{entry.description || entry.line}</p>
          <p className="text-caption text-ink-3 mt-0.5">
            {entry.date || 'No date'} · {entry.amount != null ? fmt(entry.amount) : 'No amount'}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <ConfidenceBadge confidence={row.confidence} />
          {isLinked && (
            <motion.span
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 18 }}
              className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full bg-income-bg text-income-text font-semibold"
            >
              <Check size={11} weight="bold" /> Linked
            </motion.span>
          )}
        </div>
      </div>

      {!entry.isValid ? (
        <div className="mt-2">
          <p className="text-caption text-expense-text">Could not parse this line.</p>
          <details className="text-caption text-ink-3 mt-1">
            <summary className="cursor-pointer font-semibold">Formatting tips</summary>
            <ul className="list-disc list-inside text-[11px] mt-1 space-y-0.5">
              <li>Include a date (e.g., 24/03/2026 or 2026-03-24)</li>
              <li>Include an amount (e.g., 542.00 or 542)</li>
              <li>Separate fields with comma, pipe, or tab</li>
              <li>Examples: &quot;24/03, Swiggy, 542&quot; or &quot;2026-03-24 | Uber | 318&quot;</li>
            </ul>
          </details>
        </div>
      ) : !best ? (
        <p className="text-caption text-ink-3 mt-2">No candidate found in current transactions.</p>
      ) : (
        <div
          className={`mt-2 rounded-card border p-2.5 ${
            isLinked ? 'border-income-border bg-income-bg' : 'border-kosha-border bg-kosha-surface'
          }`}
        >
          <p className="text-caption text-ink-3">
            Best: {best.txn.description || 'No description'} · {fmt(best.txn.amount)} · {fmtDate(best.txn.date)}
          </p>
          <div className="flex items-center gap-2 mt-2">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onOpen(best.txn.id)}
              iconRight={<ArrowRight size={12} />}
            >
              Open
            </Button>
            {!readOnly && (
              <>
                <Button
                  type="button"
                  onClick={() => { if (best?.txn?.id) void onLink(best.txn.id, entry.line) }}
                  variant="secondary"
                  size="xs"
                  disabled={busy}
                >
                  {isLinked ? 'Linked' : 'Mark linked'}
                </Button>
                {!isLinked && (
                  <Button
                    type="button"
                    onClick={() => { if (best?.txn?.id) void onReject(best.txn.id, entry.line) }}
                    variant="ghost"
                    size="xs"
                    disabled={busy}
                    className="text-expense-text hover:bg-expense-bg"
                  >
                    Report mismatch
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}