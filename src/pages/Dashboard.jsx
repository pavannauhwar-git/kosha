import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { motion } from 'framer-motion'
import { M3_EASE_DECELERATE } from '../lib/animations'

import { Plus, Wallet, TrendDown, ArrowRight } from '@phosphor-icons/react'
import {
  useRecentTransactions,
  useMonthSummary,
  useBalanceAsOf,
  useFutureTransactionSummary,
  useDailyExpenseTotals,
  ALL_TIME_BALANCE_DATE,
} from '../hooks/useTransactions'
import { fromRupees, toRupees } from '../lib/paise'
// NOTE: Deletion is delegated to useTransactionDeleter which uses removeTransactionMutation.
import { useTransactionDeleter } from '../hooks/useTransactionDeleter'
import { useLiabilities } from '../hooks/useLiabilities'
import { useCategoryLabel } from '../hooks/useUserCategories'
import { useBudgets, budgetMap as buildBudgetMap } from '../hooks/useBudgets'

import { useAuth } from '../context/AuthContext'
import AddTransactionSheet from '../components/transactions/AddTransactionSheet'
import { fmt, daysUntil } from '../lib/utils'
import { savingsRate, netCashflow, billsDueByMonthEnd, sumAmounts, projectMonthClose } from '../lib/cashflow'
import { bandTextClass, scoreRiskBand } from '../lib/insightBands'
import { useNavigate } from 'react-router-dom'
import Button from '../components/ui/Button'
import DashboardHeroCard from '../components/cards/dashboard/DashboardHeroCard'
import DashboardRecentTransactions from '../components/dashboard/DashboardRecentTransactions'
import SpendingPaceTracker from '../components/dashboard/SpendingPaceTracker'
import PageHeaderPage from '../components/layout/PageHeaderPage'
import LoadErrorCard from '../components/common/LoadErrorCard'
import { useAppToast } from '../context/ToastContext'
import { getAuthUserId } from '../lib/authStore'
import { useActiveWallet } from '../lib/walletStore'
import PartnerViewBanner from '../components/common/PartnerViewBanner'
import { getReminderPrefs, maybeNotify, REMINDER_PREFS_EVENT } from '../lib/reminders'
import { computeWeeklySpendDrift } from '../lib/weeklyDrift'
import { rankedCategoryShare } from '../lib/analyticsMetrics'

function DashboardRecentSkeleton() {
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="section-label">Latest</p>
        <div className="h-3 w-14 rounded-full shimmer opacity-75" />
      </div>
      <div className="list-card">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={`recent-skeleton-${i}`} className="px-4 py-3 flex items-center gap-3">
            <div className="w-8 h-8 rounded-full shimmer opacity-80 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="h-3 w-2/5 rounded-full shimmer opacity-85" />
              <div className="mt-1.5 h-2.5 w-1/4 rounded-full shimmer opacity-70" />
            </div>
            <div className="h-3 w-16 rounded-full shimmer opacity-80" />
          </div>
        ))}
      </div>
    </div>
  )
}

function DashboardSectionCue({ title, subtitle }) {
  return (
    <div className="px-0.5">
      <p className="section-label">{title}</p>
      {subtitle && (
        <p className="text-[11px] text-ink-3 mt-0.5">{subtitle}</p>
      )}
    </div>
  )
}

export default function Dashboard() {
  const navigate = useNavigate()

  const [now, setNow] = useState(() => new Date())
  const [reminderPrefs, setReminderPrefsState] = useState(() => getReminderPrefs())

  useEffect(() => {
    let cancelled = false
    let intervalId = null
    let timeoutId = null

    const tick = () => {
      if (cancelled) return
      const next = new Date()
      setNow(prev => {
        if (
          prev.getFullYear() !== next.getFullYear() ||
          prev.getMonth() !== next.getMonth() ||
          prev.getDate() !== next.getDate() ||
          prev.getHours() !== next.getHours()
        ) return next
        return prev
      })
    }

    const msUntilNextMinute = (60 - new Date().getSeconds()) * 1000
    timeoutId = setTimeout(() => {
      if (cancelled) return
      tick()
      intervalId = setInterval(tick, 60_000)
    }, msUntilNextMinute)

    return () => {
      cancelled = true
      if (timeoutId) clearTimeout(timeoutId)
      if (intervalId) clearInterval(intervalId)
    }
  }, [])

  const { profile } = useAuth()
  const activeWalletUserId = useActiveWallet()
  const walletReady = !!activeWalletUserId
  const isViewingPartner = !!activeWalletUserId && activeWalletUserId !== getAuthUserId()

  const [showAdd, setShowAdd] = useState(false)
  const [editTxn, setEditTxn] = useState(null)
  const [addType, setAddType] = useState('expense')
  const [duplicateTxn, setDuplicateTxn] = useState(null)
  const [heroMode, setHeroMode] = useState('balance')
  const { pushToast } = useAppToast()

  // ── Data fetching ─────────────────────────────────────────────────────
  const {
    data: recent = [],
    loading: recentLoading,
    fetching: recentFetching,
  } = useRecentTransactions(5)
  const {
    data: summary,
    loading: summaryLoading,
    fetching: summaryFetching,
    error: summaryError,
    refetch: refetchSummary,
  } = useMonthSummary(now.getFullYear(), now.getMonth() + 1)
  const { data: dailyExpenseTotals = {} } = useDailyExpenseTotals(84)
  const todayISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const {
    balance: runningBalance,
    loading: runningBalanceLoading,
    fetching: runningBalanceFetching,
    error: runningBalanceError,
    refetch: refetchBalance,
  } = useBalanceAsOf(ALL_TIME_BALANCE_DATE)
  const { data: futureSummary } = useFutureTransactionSummary(todayISO)
  const { pending: bills = [], loading: billsLoading } = useLiabilities({ includePaid: false })
  const { budgets } = useBudgets()
  const bMap = useMemo(() => buildBudgetMap(budgets), [budgets])

  const todayBalance = useMemo(() => {
    if (typeof runningBalance !== 'number') return null
    if (!futureSummary?.count) return runningBalance
    return toRupees(fromRupees(runningBalance) - fromRupees(futureSummary.net))
  }, [runningBalance, futureSummary])

  const heroLoading = !walletReady || summaryLoading || runningBalanceLoading || billsLoading
  const isBackgroundFetching = walletReady && ((!summaryLoading && summaryFetching) || (!runningBalanceLoading && runningBalanceFetching) || (!recentLoading && recentFetching))

  // ── Derived values ─────────────────────────────────────────────────────
  const earned = summary?.earned || 0
  const spent = summary?.expense || 0
  const invested = summary?.investment || 0
  const repayments = summary?.repayments || 0
  const inflow = earned + repayments
  const rate = savingsRate(earned, spent)

  const hour = now.getHours()
  const greetingMeta = useMemo(() => {
    const greetings = [
      { text: 'Good night', emoji: '🌌✨' },     // 00: 12 AM (Deep space)
      { text: 'Good night', emoji: '🌙☁️' },     // 01: 1 AM (Moon and cloud)
      { text: 'Good night', emoji: '🌠🌌' },     // 02: 2 AM (Shooting star)
      { text: 'Good night', emoji: '✨☁️' },     // 03: 3 AM (Quiet sparkles)
      { text: 'Good night', emoji: '🌒🌿' },     // 04: 4 AM (Pre-dawn nature)
      { text: 'Good morning', emoji: '🌅☕️' },   // 05: 5 AM (Sunrise coffee)
      { text: 'Good morning', emoji: '🌤️🪴' },   // 06: 6 AM (Morning light)
      { text: 'Good morning', emoji: '☀️🥐' },   // 07: 7 AM (Breakfast)
      { text: 'Good morning', emoji: '☀️🌿' },   // 08: 8 AM (Fresh morning)
      { text: 'Good morning', emoji: '🌤️🌻' },   // 09: 9 AM (Cheerful morning)
      { text: 'Good morning', emoji: '☀️✨' },   // 10: 10 AM (Bright optimism)
      { text: 'Good morning', emoji: '☕️🍃' },   // 11: 11 AM (Mid-morning tea/coffee)
      { text: 'Good afternoon', emoji: '☀️🍋' }, // 12: 12 PM (Refreshing noon)
      { text: 'Good afternoon', emoji: '☀️🌳' }, // 13: 1 PM (Afternoon shade)
      { text: 'Good afternoon', emoji: '🌤️🦋' }, // 14: 2 PM (Afternoon breeze)
      { text: 'Good afternoon', emoji: '🍵🌿' }, // 15: 3 PM (Afternoon calm)
      { text: 'Good afternoon', emoji: '🌇✨' }, // 16: 4 PM (Golden hour)
      { text: 'Good evening', emoji: '🌅🕊️' },   // 17: 5 PM (Sunset peace)
      { text: 'Good evening', emoji: '🌆🍷' },   // 18: 6 PM (Evening relax)
      { text: 'Good evening', emoji: '🍽️🕯️' },   // 19: 7 PM (Dinner candlelight)
      { text: 'Good evening', emoji: '🛋️🍵' },   // 20: 8 PM (Cozy couch)
      { text: 'Good night', emoji: '📚🌙' },     // 21: 9 PM (Evening reading)
      { text: 'Good night', emoji: '🌌🕯️' },     // 22: 10 PM (Late night ambient)
      { text: 'Good night', emoji: '🌙☁️' },     // 23: 11 PM (Drifting to sleep)
    ]
    return greetings[hour] || { text: 'Hello', emoji: '👋✨' }
  }, [hour])

  const firstName = useMemo(
    () => profile?.display_name?.split(' ')[0] || '',
    [profile?.display_name]
  )

  const categoryLabel = useCategoryLabel()

  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const dayOfMonth = now.getDate()
  const daysRemaining = Math.max(1, daysInMonth - dayOfMonth + 1)
  const currentMonthParam = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const weeklyDriftSignal = useMemo(() => computeWeeklySpendDrift(dailyExpenseTotals, now), [dailyExpenseTotals, now])

  const billsDueTotal = useMemo(() => sumAmounts(billsDueByMonthEnd(bills, now)), [bills, now])
  const safeHorizonLabel = useMemo(
    () => `till ${new Date(now.getFullYear(), now.getMonth() + 1, 0).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`,
    [now]
  )

  // ── Spendable today ────────────────────────────────────────────────────
  const spendableToday = useMemo(() => {
    if (heroLoading) return { daily: 0, remaining: 0, pendingBillsTotal: 0 }
    const remaining = netCashflow({ income: earned, repayments, expense: spent, investment: invested })
    const pendingBillsTotal = billsDueTotal
    const afterBills = Math.max(0, remaining - pendingBillsTotal)
    const daily = daysRemaining > 0 ? Math.round(afterBills / daysRemaining) : 0
    return { daily, remaining: afterBills, pendingBillsTotal }
  }, [earned, repayments, spent, invested, billsDueTotal, daysRemaining, heroLoading])

  // ── Budget burn rate ───────────────────────────────────────────────────
  const burnRate = useMemo(() => {
    if (heroLoading || inflow <= 0) return null
    const totalOutflow = spent + invested
    const paceExpected = (dayOfMonth / daysInMonth) * 100
    const paceActual = Math.round((totalOutflow / inflow) * 100)
    const projection = projectMonthClose({
      income: earned,
      repayments,
      expense: spent,
      investment: invested,
      byCategory: summary?.byCategory,
      unpaidBillsDue: billsDueTotal,
      daysElapsed: dayOfMonth,
      daysInMonth,
    })
    const ahead = !projection.early && projection.netAtClose < 0
    return { paceActual, paceExpected: Math.round(paceExpected), ahead }
  }, [earned, repayments, inflow, spent, invested, summary?.byCategory, billsDueTotal, dayOfMonth, daysInMonth, heroLoading])

  // ── Runway balance (days left vs money left) ───────────────────────
  const runwayBalance = useMemo(() => {
    if (heroLoading || inflow <= 0) return null

    const daysLeftPct = Math.round((daysRemaining / Math.max(1, daysInMonth)) * 100)
    const moneyLeftPctRaw = Math.round((spendableToday.remaining / inflow) * 100)
    const moneyLeftPct = Math.max(0, Math.min(100, moneyLeftPctRaw))
    const gapPct = daysLeftPct - moneyLeftPct
    const band = scoreRiskBand(gapPct, { high: 12, watch: 4 })

    return {
      daysLeftPct,
      moneyLeftPct,
      gapPct,
      band,
    }
  }, [inflow, spendableToday.remaining, daysRemaining, daysInMonth, heroLoading])

  // ── Category pressure signal ─────────────────────────────────────────
  const categoryPressureSignal = useMemo(() => {
    if (heroLoading || spent <= 0) return null
    const top = rankedCategoryShare(summary?.byCategory)
    if (!top) return null

    const { categoryId, amount } = top
    const sharePct = Math.round((amount / spent) * 100)
    const budgetLimit = Number(bMap?.get(categoryId)?.monthly_limit || 0)
    const budgetPct = budgetLimit > 0 ? Math.round((amount / budgetLimit) * 100) : null
    const band = scoreRiskBand(sharePct, { high: 36, watch: 24 })

    return {
      categoryId,
      label: categoryLabel(categoryId) || categoryId,
      topCategoryLabel: categoryLabel(categoryId) || categoryId,
      amount,
      sharePct,
      budgetPct,
      band,
    }
  }, [summary?.byCategory, spent, bMap, categoryLabel, heroLoading])

  // ── Bill clustering signal ───────────────────────────────────────────
  const billClusterSignal = useMemo(() => {
    if (!bills.length) return null

    const weeklyBuckets = [
      { count: 0, amount: 0 },
      { count: 0, amount: 0 },
      { count: 0, amount: 0 },
      { count: 0, amount: 0 },
    ]

    let overdueCount = 0
    let overdueAmount = 0

    for (const bill of bills) {
      const days = daysUntil(bill.due_date)
      if (!Number.isFinite(days)) continue

      const amount = Number(bill.amount || 0)

      if (days < 0) {
        overdueCount += 1
        overdueAmount += amount
        continue
      }

      if (days > 30) continue

      const bucketIndex = Math.min(3, Math.floor(days / 7))
      weeklyBuckets[bucketIndex].count += 1
      weeklyBuckets[bucketIndex].amount += amount
    }

    const densest = weeklyBuckets.reduce((best, bucket, index) => {
      if (bucket.count > best.count) {
        return { index, count: bucket.count, amount: bucket.amount }
      }
      return best
    }, { index: -1, count: 0, amount: 0 })

    if (densest.count === 0 && overdueCount === 0) return null

    return {
      overdueCount,
      overdueAmount,
      densestWeek: densest.index + 1,
      densestCount: densest.count,
      densestAmount: densest.amount,
    }
  }, [bills])

  // ── Due soon bills ─────────────────────────────────────────────────────
  const { dueSoonCount, dueSoonAmount } = useMemo(() => {
    let count = 0
    let amount = 0
    for (const b of bills) {
      const days = daysUntil(b.due_date)
      if (days >= 0 && days <= 7) {
        count += 1
        amount += Number(b.amount || 0)
      }
    }
    return { dueSoonCount: count, dueSoonAmount: amount }
  }, [bills])

  // ── Upcoming bills (next 3) ────────────────────────────────────────────
  const upcomingBills = useMemo(() => {
    return bills
      .filter(b => daysUntil(b.due_date) >= 0)
      .sort((a, b) => new Date(a.due_date) - new Date(b.due_date))
      .slice(0, 3)
  }, [bills])

  const nextUpcomingBillDays = useMemo(() => {
    if (!upcomingBills.length) return null
    const days = daysUntil(upcomingBills[0].due_date)
    return Number.isFinite(days) ? days : null
  }, [upcomingBills])

  const billsControlSubtitle = useMemo(() => {
    const overdueCount = billClusterSignal?.overdueCount || 0

    if (overdueCount > 0 && dueSoonCount > 0) {
      return `${overdueCount} overdue · ${dueSoonCount} due in next 7 days`
    }

    if (overdueCount > 0) return `${overdueCount} overdue bill${overdueCount === 1 ? '' : 's'} need attention`
    if (dueSoonCount > 0) return `${dueSoonCount} bill${dueSoonCount === 1 ? '' : 's'} due in next 7 days`

    if (nextUpcomingBillDays != null && nextUpcomingBillDays > 30) {
      return `No bills due in next 30 days. Next bill is in ${nextUpcomingBillDays} days.`
    }
    if (nextUpcomingBillDays != null) return `Next bill is due in ${nextUpcomingBillDays} days.`

    return 'Review upcoming bills'
  }, [billClusterSignal?.overdueCount, dueSoonCount, nextUpcomingBillDays])

  const attentionItems = useMemo(() => {
    const items = []
    const expenseMonthRoute = `/transactions?month=${currentMonthParam}&type=expense`

    if (billClusterSignal?.overdueCount > 0) {
      items.push({
        id: 'overdue-bills',
        priority: 100,
        tone: 'high',
        title: `${billClusterSignal.overdueCount} overdue bill${billClusterSignal.overdueCount === 1 ? '' : 's'}`,
        message: `${fmt(billClusterSignal.overdueAmount)} is overdue. Clear these first to reduce compounding stress.`,
        actionLabel: 'Open bills',
        route: '/bills',
      })
    }

    if (dueSoonCount > 0) {
      items.push({
        id: 'due-soon-bills',
        priority: 85,
        tone: 'watch',
        title: `${dueSoonCount} bill${dueSoonCount === 1 ? '' : 's'} due in 7 days`,
        message: `${fmt(dueSoonAmount)} coming up soon. Reserve cash and schedule payments now.`,
        actionLabel: 'Plan payments',
        route: '/bills',
      })
    }

    if (weeklyDriftSignal?.hasData && weeklyDriftSignal.status === 'high') {
      items.push({
        id: 'weekly-drift-high',
        priority: 75,
        tone: 'high',
        title: 'Weekly spend drift is high',
        message: `This week is ${weeklyDriftSignal.driftPct}% above your usual pace.`,
        actionLabel: 'Review transactions',
        route: expenseMonthRoute,
      })
    } else if (weeklyDriftSignal?.hasData && weeklyDriftSignal.status === 'watch') {
      items.push({
        id: 'weekly-drift-watch',
        priority: 60,
        tone: 'watch',
        title: 'Weekly spend drift is rising',
        message: `This week is ${weeklyDriftSignal.driftPct}% above your usual pace.`,
        actionLabel: 'Inspect outflows',
        route: expenseMonthRoute,
      })
    }

    if (categoryPressureSignal?.band === 'high' || categoryPressureSignal?.band === 'watch') {
      const categoryRoute = categoryPressureSignal.categoryId
        ? `${expenseMonthRoute}&category=${encodeURIComponent(categoryPressureSignal.categoryId)}`
        : expenseMonthRoute

      items.push({
        id: 'category-pressure',
        priority: categoryPressureSignal.band === 'high' ? 70 : 55,
        tone: categoryPressureSignal.band === 'high' ? 'high' : 'watch',
        title: `${categoryPressureSignal.topCategoryLabel} is leading spend`,
        message: `${categoryPressureSignal.sharePct}% share this month${categoryPressureSignal.budgetPct != null ? ` (${categoryPressureSignal.budgetPct}% budget use)` : ''}.`,
        actionLabel: 'Review category',
        route: categoryRoute,
      })
    }

    return items.sort((a, b) => b.priority - a.priority).slice(0, 3)
  }, [
    billClusterSignal,
    dueSoonCount,
    dueSoonAmount,
    weeklyDriftSignal,
    categoryPressureSignal,
    currentMonthParam,
  ])

  const isNewUser = walletReady && !heroLoading && recent.length === 0 && earned === 0 && spent === 0 && invested === 0 && bills.length === 0
  const showActionQueueSection = !heroLoading && !isNewUser
  const showSpendControlSection = !heroLoading && (earned > 0 || weeklyDriftSignal?.hasData || !!categoryPressureSignal)
  const showBillsControlSection = walletReady && (dueSoonCount > 0 || upcomingBills.length > 0 || !!billClusterSignal)

  useEffect(() => {
    const refreshReminderPrefs = () => {
      setReminderPrefsState(getReminderPrefs())
    }

    window.addEventListener(REMINDER_PREFS_EVENT, refreshReminderPrefs)
    window.addEventListener('focus', refreshReminderPrefs)
    window.addEventListener('storage', refreshReminderPrefs)

    return () => {
      window.removeEventListener(REMINDER_PREFS_EVENT, refreshReminderPrefs)
      window.removeEventListener('focus', refreshReminderPrefs)
      window.removeEventListener('storage', refreshReminderPrefs)
    }
  }, [])

  // ── Reminders ─────────────────────────────────────────────────────────
  useEffect(() => {
    // Reminders are about your own money; a partner's wallet never triggers them.
    if (!reminderPrefs.enabled || isViewingPartner) return

    if (reminderPrefs.bill_due && dueSoonCount > 0) {
      maybeNotify({
        id: 'bill-due',
        title: 'Kosha reminder: bills due soon',
        body: `${dueSoonCount} bill${dueSoonCount > 1 ? 's' : ''} need attention.`,
        cooldownMs: 12 * 60 * 60 * 1000,
      })
    }

    if (reminderPrefs.spending_pace && weeklyDriftSignal?.hasData && weeklyDriftSignal.status === 'high') {
      maybeNotify({
        id: 'spending-pace',
        title: 'Kosha reminder: weekly spend drift is high',
        body: weeklyDriftSignal.driftPct != null
          ? `This week is ${weeklyDriftSignal.driftPct}% above your usual pace.`
          : 'This week is above your usual spending pace.',
        cooldownMs: 12 * 60 * 60 * 1000,
      })
    }
  }, [dueSoonCount, weeklyDriftSignal, isViewingPartner, reminderPrefs.enabled, reminderPrefs.bill_due, reminderPrefs.spending_pace])

  const { handleDelete } = useTransactionDeleter(activeWalletUserId, recent)

  const inferRepaymentTab = useCallback((txn, loanRow = null) => {
    if (loanRow?.settled) return 'settled'
    if (loanRow?.direction === 'taken') return 'taken'
    if (loanRow?.direction === 'given') return 'given'
    if (txn?.type === 'expense') return 'taken'
    if (txn?.type === 'income') return 'given'
    return null
  }, [])

  const extractRepaymentCounterparty = useCallback((txn) => {
    const description = String(txn?.description || '')
    const notes = String(txn?.notes || '')
    const counterpartyMatch =
      description.match(/^loan payment:\s*(.+)$/i) ||
      notes.match(/payment\s+(?:received\s+from|made\s+to)\s+(.+)$/i)

    return counterpartyMatch?.[1]?.trim() || ''
  }, [])

  const repaymentLoanRoute = useCallback((txn) => {
    const params = new URLSearchParams()

    if (txn?.id) params.set('repaymentTxn', String(txn.id))
    const routeLoanId = txn?.loan_id
    if (routeLoanId) params.set('repaymentLoan', String(routeLoanId))

    const routeTab = inferRepaymentTab(txn)
    if (routeTab) params.set('repaymentTab', routeTab)

    if (txn?.type) params.set('repaymentType', String(txn.type))

    const amount = Number(txn?.amount)
    if (Number.isFinite(amount) && amount > 0) {
      params.set('repaymentAmount', String(amount))
    }

    if (txn?.date) params.set('repaymentDate', String(txn.date))

    const counterparty = extractRepaymentCounterparty(txn)
    if (counterparty) params.set('repaymentCounterparty', counterparty)

    const query = params.toString()
    return query ? `/loans?${query}` : '/loans'
  }, [extractRepaymentCounterparty, inferRepaymentTab])

  const handleTap = useCallback((t) => {
    // When viewing a partner's wallet, all transactions are view-only
    if (isViewingPartner) {
      pushToast("You can only view your partner's transactions.")
      return
    }

    if (t?.is_repayment && !t?.linked_split_settlement_id) {
      pushToast('Repayments are managed from Loans.')

      navigate(repaymentLoanRoute(t))
      return
    }

    setEditTxn(t)
    setDuplicateTxn(null)
    setAddType(t.type)
    setShowAdd(true)
  }, [navigate, repaymentLoanRoute, isViewingPartner, pushToast])

  const handleDuplicate = useCallback((txn) => {
    setEditTxn(null)
    setDuplicateTxn(txn)
    setAddType(txn.type)
    setShowAdd(true)
  }, [])

  const lastFabPointerUpRef = useRef(0)
  const openAddTxnSheet = useCallback(() => {
    setEditTxn(null)
    setAddType('expense')
    setShowAdd(true)
  }, [])

  const handleHeroModeChange = useCallback((nextMode) => {
    if (nextMode !== 'balance' && nextMode !== 'safe') return
    setHeroMode(nextMode)
  }, [])

  return (
    <PageHeaderPage title="Dashboard">
      <div className="page-stack">
        {/* ── Greeting ────────────────────────────────────────────── */}
        <div className="fade-up fade-up-1 relative">
          <p className="text-[11px] text-ink-3 tracking-wide">
            {now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="text-[22px] font-semibold text-ink tracking-tight mt-1">
            {greetingMeta.text}{firstName ? `, ${firstName}` : ''} {greetingMeta.emoji}
          </h1>
          {/* Absolutely positioned — takes zero layout space, no shift */}
          <p
            className="absolute right-0 top-0 text-[11px] text-ink-4 tracking-wide"
            style={{
              opacity: isBackgroundFetching ? 1 : 0,
              transition: 'opacity 200ms cubic-bezier(0.2, 0, 0, 1)',
              pointerEvents: 'none',
              userSelect: 'none',
            }}
            aria-hidden={!isBackgroundFetching}
          >
            Syncing...
          </p>
        </div>

        {/* ── Hero card ─────────────────────────────────────────────── */}
        {!heroLoading && ((summaryError && !summary) || (runningBalanceError && runningBalance == null)) && (
          <LoadErrorCard
            title="Couldn’t load your dashboard"
            onRetry={() => {
              void refetchSummary()
              void refetchBalance()
            }}
          />
        )}

        {!isNewUser && (
          <div>
            <DashboardHeroCard
              loading={heroLoading}
              runningBalance={runningBalance}
              todayBalance={todayBalance}
              futureSummary={futureSummary}
              onInspectFuture={() => navigate('/transactions?range=upcoming')}
              rate={rate}
              earned={earned}
              spent={spent}
              invested={invested}
              billsDueTotal={billsDueTotal}
              safeHorizonLabel={safeHorizonLabel}
              heroMode={heroMode}
              onSetHeroMode={handleHeroModeChange}
            />
          </div>
        )}

        {heroLoading && !isNewUser && (
          <div className="space-y-3" aria-hidden="true">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="card p-3.5 border-0 h-[86px]">
                <div className="h-3 w-24 rounded-full shimmer opacity-65" />
                <div className="mt-3 h-5 w-20 rounded-full shimmer opacity-80" />
                <div className="mt-2 h-2.5 w-24 rounded-full shimmer opacity-55" />
              </div>
              <div className="card p-3.5 border-0 h-[86px]">
                <div className="h-3 w-20 rounded-full shimmer opacity-65" />
                <div className="mt-3 h-5 w-16 rounded-full shimmer opacity-80" />
                <div className="mt-2 h-2.5 w-24 rounded-full shimmer opacity-55" />
              </div>
            </div>
            <div className="card p-3.5 border-0 h-[126px]">
              <div className="h-3 w-28 rounded-full shimmer opacity-65" />
              <div className="mt-3 h-2 w-full rounded-pill shimmer opacity-75" />
              <div className="mt-3 h-2 w-4/5 rounded-pill shimmer opacity-65" />
            </div>
          </div>
        )}

        {showActionQueueSection && (
          <div className="card-spring-in fade-up-2">
            <DashboardSectionCue
              title="Action queue"
              subtitle="Handle the highest-impact items first."
            />
          </div>
        )}

        {!heroLoading && attentionItems.length > 0 && (
          <div className="card-spring-in fade-up-2">
            <div className="card p-3.5 border-0">
              <div className="flex items-start justify-between gap-2 mb-2.5">
                <div>
                  <p className="text-[11px] text-ink-3 tracking-wide">Attention inbox</p>
                  <p className="text-[13px] font-semibold text-ink mt-0.5">Top actions to protect this month</p>
                </div>
                <span className="text-[11px] font-semibold px-2 py-1 rounded-pill bg-kosha-surface-2 text-ink-2 border border-kosha-border tabular-nums">
                  {attentionItems.length} open
                </span>
              </div>

              <div className="space-y-2">
                {attentionItems.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-card border border-kosha-border bg-kosha-surface-2 px-3 py-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className={`text-[12px] font-semibold ${item.tone === 'high' ? 'text-warning-text' : item.tone === 'watch' ? 'text-brand' : 'text-ink'}`}>
                        {item.title}
                      </p>
                      <p className="text-[11px] text-ink-3 mt-0.5 leading-relaxed">{item.message}</p>
                    </div>
                    <Button
                      variant={item.tone === 'high' ? 'primary' : 'secondary'}
                      size="xs"
                      onClick={() => navigate(item.route)}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {item.actionLabel}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {!heroLoading && !isNewUser && attentionItems.length === 0 && (earned > 0 || spent > 0) && (
          <div className="card-spring-in fade-up-2">
            <div className="card p-3.5 border-0">
              <div className="flex items-start justify-between gap-2 mb-2.5">
                <div>
                  <p className="text-[11px] text-ink-3 tracking-wide">Attention inbox</p>
                  <p className="text-[13px] font-semibold text-ink mt-0.5">No urgent alerts right now</p>
                </div>
                <span className="text-[11px] font-semibold px-2 py-1 rounded-pill bg-income-bg text-income-text border border-income-border">
                  All clear
                </span>
              </div>

              <p className="text-[11px] text-ink-3 leading-relaxed mb-2.5">
                Keep momentum by reviewing this month&apos;s expenses and upcoming bills.
              </p>

              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="xs"
                  iconRight={<ArrowRight size={12} />}
                  onClick={() => navigate(`/transactions?month=${currentMonthParam}&type=expense`)}
                >
                  Review expenses
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  iconRight={<ArrowRight size={12} />}
                  className="shrink-0 whitespace-nowrap"
                  onClick={() => navigate('/bills')}
                >
                  Open bills
                </Button>
              </div>
            </div>
          </div>
        )}

        {isNewUser && !isViewingPartner && (
          <div className="fade-up fade-up-2">
            <div className="card p-4 border-0">
              <p className="section-label mb-1.5">Start here</p>
              <p className="text-[14px] font-semibold text-ink">Add your first transaction to unlock daily guidance.</p>
              <p className="text-[11px] text-ink-3 mt-1.5">Kosha will start showing spendable today, burn rate, and upcoming bills as soon as your month has activity.</p>
              <div className="flex gap-2 mt-3">
                <Button variant="secondary" size="sm" onClick={() => { setEditTxn(null); setAddType('expense'); setShowAdd(true) }}>
                  <Plus size={14} className="mr-1 inline" /> Add
                </Button>
                <Button variant="secondary" size="sm" onClick={() => navigate('/bills')}>
                  Add bill
                </Button>
              </div>
            </div>
          </div>
        )}

        {showSpendControlSection && (
          <div className="card-spring-in fade-up-3">
            <DashboardSectionCue
              title="Spend control"
              subtitle="Track pace, runway, and pressure before month-end."
            />
          </div>
        )}

        {/* ── Spendable today + burn rate ───────────────────────────── */}
        {!heroLoading && inflow > 0 && (
          <div className="card-spring-in fade-up-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="card p-3.5 border-0">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-7 h-7 rounded-lg bg-income-bg flex items-center justify-center">
                    <Wallet size={14} className="text-income-text" />
                  </div>
                  <p className="text-[11px] text-ink-3 tracking-wide">Spendable today</p>
                </div>
                <p className="text-[18px] font-bold tabular-nums text-ink tracking-tight">
                  {fmt(spendableToday.daily)}
                </p>
                <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                  {fmt(spendableToday.remaining)} left this month
                </p>
              </div>

              {burnRate && (
                <div className="card p-3.5 border-0">
                  <div className="flex items-center gap-2 mb-2">
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${burnRate.ahead ? 'bg-warning-bg' : 'bg-income-bg'}`}>
                      <TrendDown size={14} className={burnRate.ahead ? 'text-warning-text' : 'text-income-text'} />
                    </div>
                    <p className="text-[11px] text-ink-3 tracking-wide">Burn rate</p>
                  </div>
                  <p className={`text-[18px] font-bold tabular-nums tracking-tight ${burnRate.ahead ? 'text-warning-text' : 'text-ink'}`}>
                    {burnRate.paceActual}%
                  </p>
                  <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                    Expected {burnRate.paceExpected}% by day {dayOfMonth}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {!heroLoading && (
          <div className="card-spring-in fade-up-4">
            <SpendingPaceTracker
              dailyExpenseTotals={dailyExpenseTotals}
              now={now}
              driftData={weeklyDriftSignal}
            />
          </div>
        )}

        {!heroLoading && runwayBalance && (
          <div className="card-spring-in fade-up-5">
            <div className="card p-3.5 border-0">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[11px] text-ink-3 tracking-wide">Runway balance</p>
                <span className={`text-[11px] font-semibold px-2 py-1 rounded-pill ${runwayBalance.band === 'high' ? 'bg-warning-bg text-warning-text' : runwayBalance.band === 'watch' ? 'bg-brand-container text-on-brand-container' : 'bg-income-bg text-income-text'}`}>
                  {runwayBalance.band === 'high' ? 'Tight' : runwayBalance.band === 'watch' ? 'Watch' : 'Healthy'}
                </span>
              </div>

              <div className="mt-2.5 space-y-2.5">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[11px] text-ink-3">Days left</p>
                    <p className="text-[11px] font-semibold tabular-nums text-ink">{daysRemaining}/{daysInMonth} ({runwayBalance.daysLeftPct}%)</p>
                  </div>
                  <div className="h-1.5 rounded-pill bg-kosha-surface-2 overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: Math.max(0, Math.min(1, runwayBalance.daysLeftPct / 100)) }}
                      transition={{ duration: 0.5, ease: M3_EASE_DECELERATE }}
                      className="h-full w-full origin-left rounded-pill bg-brand will-change-transform"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[11px] text-ink-3">Money left</p>
                    <p className="text-[11px] font-semibold tabular-nums text-ink">{fmt(spendableToday.remaining)} ({runwayBalance.moneyLeftPct}%)</p>
                  </div>
                  <div className="h-1.5 rounded-pill bg-kosha-surface-2 overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: Math.max(0, Math.min(1, runwayBalance.moneyLeftPct / 100)) }}
                      transition={{ duration: 0.5, ease: M3_EASE_DECELERATE }}
                      className={`h-full w-full origin-left rounded-pill will-change-transform ${runwayBalance.band === 'high' ? 'bg-warning-text' : runwayBalance.band === 'watch' ? 'bg-accent' : 'bg-income-text'}`}
                    />
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-ink-3 mt-2">
                {runwayBalance.band === 'high'
                  ? 'Money runway is trailing time runway. Reduce optional spend until bars realign.'
                  : runwayBalance.band === 'watch'
                    ? 'Runway is slightly ahead of budget pace. Keep daily cap disciplined.'
                    : 'Money runway is aligned with days left. Current pace is sustainable.'}
              </p>
            </div>
          </div>
        )}

        {!heroLoading && categoryPressureSignal && (
          <div className="card-spring-in fade-up-6">
            <div className="card p-3.5 border-0">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-ink-3 tracking-wide">Top spend pressure</p>
                  <p className="text-[14px] font-semibold text-ink mt-1 truncate" title={categoryPressureSignal.label}>
                    {categoryPressureSignal.label}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  iconRight={<ArrowRight size={12} />}
                  onClick={() => navigate(
                    categoryPressureSignal.categoryId
                      ? `/transactions?month=${currentMonthParam}&type=expense&category=${encodeURIComponent(categoryPressureSignal.categoryId)}`
                      : `/transactions?month=${currentMonthParam}&type=expense`
                  )}
                >
                  Review
                </Button>
              </div>
              <p className={`text-[12px] tabular-nums mt-1 ${bandTextClass(categoryPressureSignal.band)}`}>
                {categoryPressureSignal.sharePct}% of spend · {fmt(categoryPressureSignal.amount)}
              </p>
              {categoryPressureSignal.budgetPct != null && (
                <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                  Budget usage: {categoryPressureSignal.budgetPct}%
                </p>
              )}
            </div>
          </div>
        )}

        {showBillsControlSection && (
          <div className="card-spring-in fade-up-7">
            <DashboardSectionCue
              title="Bills control"
              subtitle="Stay ahead of due dates and payment clusters."
            />
          </div>
        )}

        {showBillsControlSection && (
          <div className="card-spring-in fade-up-7">
            <div className="card p-3.5 border-0">
              <div className="flex items-start justify-between gap-2 mb-2.5">
                <div>
                  <p className="text-[11px] text-ink-3 tracking-wide">Bills control center</p>
                  <p className="text-[13px] font-semibold text-ink mt-0.5">{billsControlSubtitle}</p>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  iconRight={<ArrowRight size={12} />}
                  onClick={() => navigate('/bills')}
                >
                  Open bills
                </Button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-2.5">
                <div className="mini-panel px-3 py-2.5">
                  <p className="text-[11px] text-ink-3 tracking-wide">Due in 7d</p>
                  <p className="text-[13px] font-semibold tabular-nums text-ink mt-0.5">{dueSoonCount}</p>
                </div>
                <div className="mini-panel px-3 py-2.5">
                  <p className="text-[11px] text-ink-3 tracking-wide">Due amount</p>
                  <p className="text-[13px] font-semibold tabular-nums text-warning-text mt-0.5">{fmt(dueSoonAmount)}</p>
                </div>
                <div className="mini-panel px-3 py-2.5 col-span-2 sm:col-span-1">
                  <p className="text-[11px] text-ink-3 tracking-wide">Risk signal</p>
                  <p className={`text-[13px] font-semibold tabular-nums mt-0.5 ${(billClusterSignal?.overdueCount || 0) > 0 ? 'text-warning-text' : 'text-ink'}`}>
                    {(billClusterSignal?.overdueCount || 0) > 0
                      ? `${billClusterSignal.overdueCount} overdue`
                      : billClusterSignal?.densestCount > 0
                        ? `Week ${billClusterSignal.densestWeek} dense`
                        : 'Stable'}
                  </p>
                </div>
              </div>

              <div className="rounded-card bg-kosha-surface-2 overflow-hidden">
                {upcomingBills.length > 0 ? (
                  upcomingBills.map((bill, index) => {
                    const days = daysUntil(bill.due_date)
                    const dueLabel = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days}d`
                    return (
                      <div key={bill.id} className={`px-3 py-2.5 flex items-center justify-between gap-3 ${index !== upcomingBills.length - 1 ? 'border-b border-kosha-border' : ''}`}>
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] font-medium text-ink truncate">{bill.description}</p>
                          <p className="text-[11px] text-ink-3 mt-0.5">Due {dueLabel}</p>
                        </div>
                        <p className="text-[12px] font-semibold tabular-nums text-warning-text shrink-0">{fmt(Number(bill.amount || 0))}</p>
                      </div>
                    )
                  })
                ) : (
                  <div className="px-3 py-3">
                    <p className="text-[11px] text-ink-3">No upcoming bills in the next cycle.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── Recent transactions ───────────────────────────────── */}
        <div className="fade-up fade-up-3">
          {recentLoading ? <DashboardRecentSkeleton /> : (
            <DashboardRecentTransactions
              recent={recent}
              onDelete={isViewingPartner ? undefined : handleDelete}
              onTap={handleTap}
              onDuplicate={isViewingPartner ? undefined : handleDuplicate}
            />
          )}
        </div>

      </div>

      {/* FAB — hidden in partner wallet view-only mode */}
      {!isViewingPartner && (
        <button
          type="button"
          className="fab"
          aria-label="Add transaction"
          onPointerUp={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return
            lastFabPointerUpRef.current = Date.now()
            openAddTxnSheet()
          }}
          onClick={() => {
            if (Date.now() - lastFabPointerUpRef.current < 700) return
            openAddTxnSheet()
          }}
        >
          <Plus size={24} className="text-brand-on" />
        </button>
      )}

      <PartnerViewBanner />

      {!isViewingPartner && (
        <AddTransactionSheet
          open={showAdd}
          duplicateTxn={duplicateTxn}
          onClose={() => { setShowAdd(false); setDuplicateTxn(null) }}
          editTxn={editTxn}
          initialType={addType}
        />
      )}
    </PageHeaderPage>
  )
}
