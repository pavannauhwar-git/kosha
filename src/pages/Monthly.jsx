import { useState, useMemo, useCallback, lazy, Suspense } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { M3_SPRING_SPATIAL } from '../lib/animations'
import { useNavigate } from 'react-router-dom'
import { useMonthSummary, useTransactions, useMonthExpenseDailyTotals } from '../hooks/useTransactions'
import { useBudgets, budgetMap as buildBudgetMap } from '../hooks/useBudgets'
import { repeatMerchants } from '../lib/merchants'
import { rankedCategoryShare } from '../lib/analyticsMetrics'
import { useCategoryLabel } from '../hooks/useUserCategories'
import CategorySpendingChart from '../components/categories/CategorySpendingChart'
import BudgetSheet from '../components/categories/BudgetSheet'
import { fmt } from '../lib/utils'
import { bandTextClass, scoreRiskBand } from '../lib/insightBands'
import { MONTH_NAMES } from '../lib/constants'
import { MONTH_FILTER_MIN_YEAR, MONTH_FILTER_MAX_YEAR } from '../lib/dateUtils'
import { getAuthUserId } from '../lib/authStore'
import { useActiveWallet } from '../lib/walletStore'
import PartnerViewBanner from '../components/common/PartnerViewBanner'
import PageHeaderPage from '../components/layout/PageHeaderPage'
import SkeletonLayout from '../components/common/SkeletonLayout'
import PickerNavigator from '../components/common/PickerNavigator'
import EmptyState from '../components/common/EmptyState'
import LoadErrorCard from '../components/common/LoadErrorCard'
import SectionHeader from '../components/common/SectionHeader'
import MonthHeroCard from '../components/cards/monthly/MonthHeroCard'
import MerchantIntelCard from '../components/cards/monthly/MerchantIntelCard'
import Button from '../components/ui/Button'
import { readLocalJson, writeLocalJson } from '../lib/safeStorage'
import { netCashflow, projectMonthClose, sumAmounts, PROJECTION_MIN_DAYS } from '../lib/cashflow'
import { useLiabilitiesByMonth } from '../hooks/useLiabilities'

const DailySpendTrend = lazy(() => import('../components/cards/monthly/DailySpendTrend'))
const CashflowWaterfallChart = lazy(() =>
  import('../components/analytics/AnalyticsCharts').then((m) => ({ default: m.CashflowWaterfallChart }))
)

function MonthlyChartFallback() {
  return <div className="card p-4 h-[240px] animate-pulse bg-kosha-surface-2" aria-hidden="true" />
}


const MONTHLY_MERCHANT_COLUMNS = 'id, date, type, amount, description, is_repayment'

function toPctDelta(current, previous) {
  const currentValue = Number(current || 0)
  const previousValue = Number(previous || 0)

  if (!Number.isFinite(currentValue) || !Number.isFinite(previousValue)) return null
  if (previousValue === 0) return currentValue === 0 ? 0 : null

  return Math.round(((currentValue - previousValue) / previousValue) * 100)
}

function formatPctDelta(value) {
  if (value == null) return 'New'
  if (value === 0) return '0%'
  return `${value > 0 ? '+' : ''}${value}%`
}

function deltaToneClass(value, { inverse = false } = {}) {
  if (value == null || value === 0) return 'text-ink-2'
  if (inverse) return value > 0 ? 'text-expense-text' : 'text-income-text'
  return value > 0 ? 'text-income-text' : 'text-expense-text'
}

export default function Monthly() {
  const navigate = useNavigate()
  const activeWalletUserId = useActiveWallet()
  const isViewingPartner = !!activeWalletUserId && activeWalletUserId !== getAuthUserId()

  const now = new Date()
  const currentDayOfMonth = now.getDate()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [pageDirection, setPageDirection] = useState(0)
  const monthParam = `${year}-${String(month).padStart(2, '0')}`

  const previousPeriod = useMemo(() => {
    if (month === 1) {
      return { year: year - 1, month: 12 }
    }
    return { year, month: month - 1 }
  }, [year, month])

  const { data, loading, error: monthError, refetch: refetchMonth } = useMonthSummary(year, month)
  const { data: previousMonthData } = useMonthSummary(previousPeriod.year, previousPeriod.month)
  const { data: monthlyExpenseDailyTotals = {}, loading: monthlyExpenseTotalsLoading } = useMonthExpenseDailyTotals(year, month)
  const { pending: monthPendingBills } = useLiabilitiesByMonth(year, month)
  const heavyReady = !loading
  const monthStartDate = `${year}-${String(month).padStart(2, '0')}-01`
  const monthEndDate = `${year}-${String(month).padStart(2, '0')}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`
  const { data: merchantRows = [] } = useTransactions({
    type: 'expense',
    startDate: monthStartDate,
    endDate: monthEndDate,
    enabled: true,
    columns: MONTHLY_MERCHANT_COLUMNS,
  })
  const { budgets } = useBudgets()
  const bMap = useMemo(() => buildBudgetMap(budgets), [budgets])
  const [showBudgetSheet, setShowBudgetSheet] = useState(false)

  function prev() {
    if (year <= MONTH_FILTER_MIN_YEAR && month === 1) return
    setPageDirection(-1)
    if (month === 1) {
      setMonth(12)
      setYear(y => Math.max(MONTH_FILTER_MIN_YEAR, y - 1))
    } else {
      setMonth(m => m - 1)
    }
  }

  function next() {
    if (year >= MONTH_FILTER_MAX_YEAR && month === 12) return
    setPageDirection(1)
    if (month === 12) {
      setMonth(1)
      setYear(y => Math.min(MONTH_FILTER_MAX_YEAR, y + 1))
    } else {
      setMonth(m => m + 1)
    }
  }

  const earned = data?.earned || 0
  const repayments = data?.repayments || 0
  const spent = data?.expense || 0
  const invested = data?.investment || 0
  const inflow = earned + repayments

  const allCatEntries = useMemo(
    () => Object.entries(data?.byCategory || {}).sort((a, b) => b[1] - a[1]),
    [data?.byCategory]
  )
  const categoryTotal = useMemo(
    () => allCatEntries.reduce((s, [, v]) => s + v, 0) || 1,
    [allCatEntries]
  )
  const categoryLabel = useCategoryLabel()

  const daysInSelectedMonth = new Date(year, month, 0).getDate()
  const isCurrentMonthView = year === now.getFullYear() && month === now.getMonth() + 1

  const categoryVelocitySignal = useMemo(() => {
    if (spent <= 0) return null
    const top = rankedCategoryShare(data?.byCategory)
    if (!top) return null

    const daysElapsed = isCurrentMonthView
      ? Math.max(1, Math.min(currentDayOfMonth, daysInSelectedMonth))
      : daysInSelectedMonth

    const { categoryId, amount: categorySpend } = top
    const topDaily = categorySpend / Math.max(1, daysElapsed)   // keep — used by `daily` field below
    const avgCategorySpend = spent / Math.max(1, top.rows.length)
    const ratio = avgCategorySpend > 0 ? categorySpend / avgCategorySpend : 0
    const tone = scoreRiskBand(ratio, { high: 1.4, watch: 1.15 })

    return {
      label: categoryLabel(categoryId) || categoryId,
      spend: categorySpend,
      daily: topDaily,
      sharePct: Math.round((categorySpend / spent) * 100),
      tone,
    }
  }, [data?.byCategory, spent, isCurrentMonthView, currentDayOfMonth, daysInSelectedMonth, categoryLabel])

  const budgetPressureSignal = useMemo(() => {
    const budgetRows = [...(bMap?.entries?.() || [])]
      .map(([categoryId, budgetRow]) => ({
        categoryId,
        limit: Number(budgetRow?.monthly_limit || 0),
      }))
      .filter((row) => Number.isFinite(row.limit) && row.limit > 0)

    if (!budgetRows.length) return null

    const scored = budgetRows
      .map((row) => {
        const spentValue = Number(data?.byCategory?.[row.categoryId] || 0)
        const utilization = row.limit > 0 ? Math.round((spentValue / row.limit) * 100) : 0
        return {
          ...row,
          spentValue,
          utilization,
          label: categoryLabel(row.categoryId) || row.categoryId,
        }
      })
      .sort((a, b) => b.utilization - a.utilization)

    const overrunCount = scored.filter((row) => row.utilization > 100).length
    const warningCount = scored.filter((row) => row.utilization >= 80 && row.utilization <= 100).length
    const top = scored[0] || null

    if (!top) return null

    const tone = scoreRiskBand(top.utilization, { high: 95, watch: 75 })

    return {
      top,
      overrunCount,
      warningCount,
      tone,
    }
  }, [bMap, data?.byCategory, categoryLabel])

  const dailyVariabilitySignal = useMemo(() => {
    const values = Object.values(monthlyExpenseDailyTotals)
      .map((value) => Number(value || 0))
      .filter((value) => Number.isFinite(value) && value > 0)

    if (values.length < 7) return null

    const avg = values.reduce((sum, value) => sum + value, 0) / values.length
    const variance = values.reduce((sum, value) => sum + ((value - avg) ** 2), 0) / values.length
    const std = Math.sqrt(variance)
    const cvPct = avg > 0 ? Math.round((std / avg) * 100) : 0
    const tone = scoreRiskBand(cvPct, { high: 50, watch: 25 })

    return {
      avg,
      std,
      cvPct,
      activeDays: values.length,
      tone,
    }
  }, [monthlyExpenseDailyTotals])

  const peakExpenseDay = useMemo(() => {
    const ranked = Object.entries(monthlyExpenseDailyTotals)
      .map(([dateKey, total]) => [dateKey, Number(total || 0)])
      .filter(([dateKey, total]) => !!dateKey && Number.isFinite(total) && total > 0)
      .sort((a, b) => b[1] - a[1])

    if (!ranked.length) return null

    const [dateKey, total] = ranked[0]
    return {
      date: dateKey,
      amount: Number(total || 0),
    }
  }, [monthlyExpenseDailyTotals])

  const merchantConcentrationSignal = useMemo(() => {
    if (!merchantRows.length) return null

    const { repeats: ranked, totalExpense } = repeatMerchants(merchantRows)
    if (!ranked.length || totalExpense <= 0) return null

    const top = ranked[0]
    const sharePct = Math.round((top.total / totalExpense) * 100)
    const tone = scoreRiskBand(sharePct, { high: 28, watch: 18 })

    return {
      ...top,
      sharePct,
      tone,
    }
  }, [merchantRows])

  const hasMonthData = useMemo(() => {
    const totalsPresent = inflow > 0 || spent > 0 || invested > 0
    const categoryPresent = allCatEntries.length > 0
    const planningPresent = Object.keys(monthlyExpenseDailyTotals).length > 0 || merchantRows.length > 0

    return totalsPresent || categoryPresent || planningPresent
  }, [
    inflow,
    spent,
    invested,
    allCatEntries.length,
    monthlyExpenseDailyTotals,
    merchantRows.length,
  ])

  const monthCloseSummary = useMemo(() => {
    const totalOutflow = spent + invested
    const net = netCashflow({ income: earned, repayments, expense: spent, investment: invested })

    const periodEnd = new Date(year, month, 0)
    periodEnd.setHours(0, 0, 0, 0)
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    const daysLeft = Math.max(0, Math.ceil((periodEnd.getTime() - today.getTime()) / (24 * 60 * 60 * 1000)))
    const isPastMonth = year < today.getFullYear() || (year === today.getFullYear() && month < (today.getMonth() + 1))
    const isCurrentMonth = year === today.getFullYear() && month === (today.getMonth() + 1)
    const isFutureMonth = !isPastMonth && !isCurrentMonth

    const daysInMonth = new Date(year, month, 0).getDate()
    const daysElapsed = isCurrentMonth ? Math.max(1, Math.min(today.getDate(), daysInMonth)) : daysInMonth

    const projection = projectMonthClose({
      income: earned,
      repayments,
      expense: spent,
      investment: invested,
      byCategory: data?.byCategory,
      unpaidBillsDue: sumAmounts(monthPendingBills),
      daysElapsed,
      daysInMonth,
    })
    const netAtClose = isCurrentMonth ? projection.netAtClose : net
    const isEarly = isCurrentMonth && projection.early
    const health = isEarly ? 'early' : (netAtClose >= 0 ? 'healthy' : 'at-risk')

    let statusLabel = health === 'at-risk' ? 'Needs correction' : 'On track'
    let timelineLabel = 'Days left'
    let timelineValue = String(daysLeft)
    let message = 'Outcome projection and runway.'
    let confidenceLabel = 'Confidence'
    let confidenceHint = 'Projection confidence updates as the month progresses.'

    if (isPastMonth) {
      timelineLabel = 'Status'
      timelineValue = 'Closed'
      confidenceLabel = 'Final'
      confidenceHint = 'Month is closed; values are final.'
      if (net > 0) {
        statusLabel = 'Closed positive'
        message = `Closed the month with positive cash flow of +${fmt(Math.abs(net))}. Inflow was ${fmt(inflow)} against outflow of ${fmt(totalOutflow)}.`
      } else if (net < 0) {
        statusLabel = 'Closed negative'
        message = `Closed the month with negative cash flow of -${fmt(Math.abs(net))}. Outflow exceeded inflow by ${fmt(Math.abs(net))}.`
      } else {
        statusLabel = 'Closed breakeven'
        message = `Closed the month at breakeven. Inflow and outflow both settled at ${fmt(inflow)}.`
      }
    } else if (isCurrentMonth) {
      const daysRemaining = Math.max(0, daysInMonth - daysElapsed)
      const overrunAmount = Math.max(0, -netAtClose)
      const requiredDailyCorrection = daysRemaining > 0 ? overrunAmount / daysRemaining : overrunAmount

      if (daysElapsed < 7) {
        confidenceLabel = 'Low confidence'
        confidenceHint = 'Early-month pace can change quickly with a few large transactions.'
      } else if (daysElapsed < 15) {
        confidenceLabel = 'Medium confidence'
        confidenceHint = 'Projection is stabilizing but still sensitive to large spends.'
      } else {
        confidenceLabel = 'High confidence'
        confidenceHint = 'Trend is stable enough to use for corrective planning.'
      }

      if (isEarly) {
        statusLabel = 'Too early to tell'
        message = `Kosha projects the month close from day ${PROJECTION_MIN_DAYS}. So far: ${fmt(Math.abs(net))} ${net >= 0 ? 'ahead' : 'behind'}.`
      } else if (netAtClose >= 0) {
        statusLabel = 'On track'
        message = `At current pace you are likely to close with +${fmt(Math.abs(netAtClose))} cash flow. Keep monitoring outflow over the next ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}.`
      } else {
        statusLabel = 'Needs correction'
        message = `Current pace points to a -${fmt(Math.abs(netAtClose))} close. To recover, trim average daily outflow by about ${fmt(requiredDailyCorrection)} for the remaining ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}.`
      }
    } else if (isFutureMonth) {
      timelineLabel = 'Preview'
      timelineValue = 'Future'
      confidenceLabel = 'Planning view'
      confidenceHint = 'Based on currently planned entries only.'
      statusLabel = net >= 0 ? 'Planned positive' : 'Planned deficit'
      message = net >= 0
        ? `Future month preview shows +${fmt(Math.abs(net))} based on planned entries.`
        : `Future month preview currently shows -${fmt(Math.abs(net))}. Add expected income or reduce planned outflow.`
    }

    return {
      inflow,
      totalOutflow,
      net,
      netAtClose,
      isEarly,
      daysLeft,
      health,
      statusLabel,
      timelineLabel,
      timelineValue,
      message,
      confidenceLabel,
      confidenceHint,
    }
  }, [inflow, earned, repayments, spent, invested, year, month, data?.byCategory, monthPendingBills])

  const monthOverMonthSignal = useMemo(() => {
    if (!previousMonthData) return null

    const currentOutflow = spent + invested
    const previousInflow = Number(previousMonthData.earned || 0) + Number(previousMonthData.repayments || 0)
    const previousOutflow = Number(previousMonthData.expense || 0) + Number(previousMonthData.investment || 0)
    const currentNet = monthCloseSummary.net
    const previousNet = netCashflow({
      income: previousMonthData.earned,
      repayments: previousMonthData.repayments,
      expense: previousMonthData.expense,
      investment: previousMonthData.investment,
    })

    return {
      previousLabel: `${MONTH_NAMES[previousPeriod.month - 1].slice(0, 3)} ${previousPeriod.year}`,
      inflowPct: toPctDelta(inflow, previousInflow),
      outflowPct: toPctDelta(currentOutflow, previousOutflow),
      netDelta: currentNet - previousNet,
    }
  }, [previousMonthData, inflow, spent, invested, monthCloseSummary.net, previousPeriod.month, previousPeriod.year])

  const monthlyActionQueue = useMemo(() => {
    if (!isCurrentMonthView) return []

    const expenseRoute = `/transactions?month=${monthParam}&type=expense`
    const items = []

    if (monthCloseSummary.health === 'at-risk') {
      items.push({
        id: 'close-risk',
        priority: 100,
        tone: 'high',
        title: 'Projected month close is negative',
        message: 'Prioritize optional-expense cuts to recover the close trajectory.',
        actionLabel: 'Review outflows',
        route: expenseRoute,
      })
    }

    if (budgetPressureSignal?.overrunCount > 0 || (budgetPressureSignal?.top?.utilization || 0) >= 80) {
      const categoryRoute = budgetPressureSignal?.top?.categoryId
        ? `${expenseRoute}&category=${encodeURIComponent(budgetPressureSignal.top.categoryId)}`
        : expenseRoute

      items.push({
        id: 'budget-pressure',
        priority: 90,
        tone: budgetPressureSignal?.overrunCount > 0 ? 'high' : 'watch',
        title: budgetPressureSignal?.overrunCount > 0
          ? `${budgetPressureSignal.overrunCount} budget overrun${budgetPressureSignal.overrunCount === 1 ? '' : 's'}`
          : 'Budget utilization is nearing limit',
        message: budgetPressureSignal?.top
          ? `${budgetPressureSignal.top.label} is at ${budgetPressureSignal.top.utilization}% utilization.`
          : 'One or more categories are above safe budget pace.',
        actionLabel: 'Review category',
        route: categoryRoute,
      })
    }

    if (categoryVelocitySignal && categoryVelocitySignal.sharePct >= 35) {
      const velocityRoute = allCatEntries[0]?.[0]
        ? `${expenseRoute}&category=${encodeURIComponent(allCatEntries[0][0])}`
        : expenseRoute

      items.push({
        id: 'category-velocity',
        priority: 75,
        tone: categoryVelocitySignal.tone,
        title: `${categoryVelocitySignal.label} is dominating spend`,
        message: `${categoryVelocitySignal.sharePct}% share this month at ${fmt(categoryVelocitySignal.daily)}/active day.`,
        actionLabel: 'Inspect category',
        route: velocityRoute,
      })
    }

    if (dailyVariabilitySignal?.tone === 'high') {
      items.push({
        id: 'daily-volatility',
        priority: 65,
        tone: 'watch',
        title: 'Daily spending pattern is volatile',
        message: `Daily variability is ${dailyVariabilitySignal.cvPct}% (CV).`,
        actionLabel: peakExpenseDay?.date ? 'Inspect spike day' : 'Open month expenses',
        route: peakExpenseDay?.date
          ? `${expenseRoute}&day=${encodeURIComponent(peakExpenseDay.date)}`
          : expenseRoute,
      })
    }

    if (merchantConcentrationSignal && merchantConcentrationSignal.sharePct >= 25) {
      items.push({
        id: 'merchant-concentration',
        priority: 70,
        tone: merchantConcentrationSignal.tone,
        title: `${merchantConcentrationSignal.label} is driving repeat spend`,
        message: `${merchantConcentrationSignal.sharePct}% of expense spend across ${merchantConcentrationSignal.count} transactions.`,
        actionLabel: 'Inspect merchant',
        route: `${expenseRoute}&q=${encodeURIComponent(merchantConcentrationSignal.queryText)}`,
      })
    }

    return items.sort((a, b) => b.priority - a.priority).slice(0, 3)
  }, [
    isCurrentMonthView,
    monthParam,
    monthCloseSummary.health,
    budgetPressureSignal,
    categoryVelocitySignal,
    dailyVariabilitySignal,
    peakExpenseDay,
    merchantConcentrationSignal,
    allCatEntries,
  ])

  const trackMonthlyActionClick = useCallback((actionId) => {
    const storageKey = 'kosha:monthly-action-queue-clicks-v1'
    const parsed = readLocalJson(storageKey, {})
    const monthBucket = String(monthParam)
    const monthClicks = parsed[monthBucket] || {}

    monthClicks[actionId] = Number(monthClicks[actionId] || 0) + 1
    parsed[monthBucket] = monthClicks

    writeLocalJson(storageKey, parsed)
  }, [monthParam])

  return (
    <PageHeaderPage title="Monthly">

      <PickerNavigator
        className="mb-3"
        label={`${MONTH_NAMES[month - 1]} ${year}`}
        onPrev={prev}
        onNext={next}
        mode="month"
        month={month}
        year={year}
        minYear={MONTH_FILTER_MIN_YEAR}
        maxYear={MONTH_FILTER_MAX_YEAR}
        onSelectMonthYear={({ month: selectedMonth, year: selectedYear }) => {
          const prevOrder = year * 12 + month
          const nextOrder = selectedYear * 12 + selectedMonth
          if (nextOrder !== prevOrder) {
            setPageDirection(nextOrder > prevOrder ? 1 : -1)
          }
          setYear(selectedYear)
          setMonth(selectedMonth)
        }}
      />

      <AnimatePresence mode="wait" initial={false}>
      {loading ? (
        <motion.div
          key="monthly-loading"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
        >
          <SkeletonLayout
            sections={[
              { type: 'block', height: 'h-[260px]' },
              { type: 'block', height: 'h-[220px]' },
              { type: 'block', height: 'h-[180px]' },
            ]}
          />
        </motion.div>
      ) : (
        <motion.div
          key={`${year}-${month}`}
          initial={pageDirection === 0 ? false : { opacity: 0, x: pageDirection * 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: pageDirection === 0 ? 0 : pageDirection * -16 }}
          transition={M3_SPRING_SPATIAL}
          className="page-stack overflow-x-clip"
        >
          {monthError && !data ? (
            <LoadErrorCard title="Couldn’t load this month" onRetry={refetchMonth} />
          ) : !hasMonthData ? (
            <EmptyState
              className="py-10"
              imageUrl="/illustrations/monthly_empty.webp"
              title="No data for this month"
              description="This month is empty right now. Add transactions to unlock month-close insights and reconciliation cues."
              actionLabel={
                isViewingPartner
                  ? 'Go to current month'
                  : year === now.getFullYear() && month === now.getMonth() + 1
                    ? 'Add transaction'
                    : 'Go to current month'
              }
              onAction={() => {
                if (!isViewingPartner && year === now.getFullYear() && month === now.getMonth() + 1) {
                  navigate('/transactions')
                  return
                }
                const curYear = now.getFullYear()
                const curMonth = now.getMonth() + 1
                const prevOrder = year * 12 + month
                const nextOrder = curYear * 12 + curMonth
                if (nextOrder !== prevOrder) setPageDirection(nextOrder > prevOrder ? 1 : -1)
                setYear(curYear)
                setMonth(curMonth)
              }}
              secondaryLabel={
                isViewingPartner
                  ? undefined
                  : year === now.getFullYear() && month === now.getMonth() + 1
                    ? undefined
                    : 'Add transaction'
              }
              onSecondaryAction={
                isViewingPartner || (year === now.getFullYear() && month === now.getMonth() + 1)
                  ? undefined
                  : () => navigate('/transactions')
              }
            />
          ) : (
          <>
          <div className="mb-3">
            <MonthHeroCard month={month} year={year} data={data} />
          </div>

          {monthOverMonthSignal && (
            <div className="fade-up fade-up-2 card p-3.5 border-0">
              <SectionHeader
                className="mb-2"
                title="Month-over-month snapshot"
                subtitle={`Compared to ${monthOverMonthSignal.previousLabel}`}
              />

              <div className="grid grid-cols-3 gap-2">
                <div className="mini-panel p-2.5">
                  <p className="text-caption text-ink-3">Inflow</p>
                  <p className={`text-[13px] font-semibold tabular-nums ${deltaToneClass(monthOverMonthSignal.inflowPct)}`}>
                    {formatPctDelta(monthOverMonthSignal.inflowPct)}
                  </p>
                </div>
                <div className="mini-panel p-2.5">
                  <p className="text-caption text-ink-3">Outflow</p>
                  <p className={`text-[13px] font-semibold tabular-nums ${deltaToneClass(monthOverMonthSignal.outflowPct, { inverse: true })}`}>
                    {formatPctDelta(monthOverMonthSignal.outflowPct)}
                  </p>
                </div>
                <div className="mini-panel p-2.5">
                  <p className="text-caption text-ink-3">Net</p>
                  <p className={`text-[13px] font-semibold tabular-nums ${deltaToneClass(monthOverMonthSignal.netDelta)}`}>
                    {monthOverMonthSignal.netDelta >= 0 ? '+' : '-'}{fmt(Math.abs(monthOverMonthSignal.netDelta))}
                  </p>
                </div>
              </div>
            </div>
          )}

          {monthlyActionQueue.length > 0 && (
            <div className="fade-up fade-up-3 card p-3.5 border-0">
              <SectionHeader
                className="mb-2"
                title="Monthly action queue"
                subtitle="Top fixes to improve your month-end outcome"
                rightText={`${monthlyActionQueue.length} open`}
              />

              <div className="space-y-2">
                {monthlyActionQueue.map((item) => (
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
                      onClick={() => {
                        trackMonthlyActionClick(item.id)
                        navigate(item.route)
                      }}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {item.actionLabel}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(inflow > 0 || spent > 0 || invested > 0) && (
          <div className="fade-up fade-up-4 card p-4 border-0">
            <SectionHeader
              className="mb-2"
              title="Month close summary"
              subtitle="Outcome projection and runway"
              badge={{
                label: monthCloseSummary.statusLabel,
                className: monthCloseSummary.health !== 'at-risk' ? 'bg-income-bg text-income-text' : 'bg-warning-bg text-warning-text',
              }}
            />

            <div className="grid grid-cols-3 gap-2 mb-2.5">
              <div className="mini-panel p-2.5">
                <p className="text-caption text-ink-3">Net close</p>
                {(() => {
                  const displayNet = monthCloseSummary.isEarly ? monthCloseSummary.net : monthCloseSummary.netAtClose
                  return (
                    <p className={`text-[clamp(0.72rem,2.3vw,0.9rem)] font-semibold tabular-nums whitespace-nowrap ${displayNet >= 0 ? 'text-income-text' : 'text-expense-text'}`}>
                      {displayNet >= 0 ? '+' : '-'}{fmt(Math.abs(displayNet))}
                    </p>
                  )
                })()}
              </div>
              <div className="mini-panel p-2.5">
                <p className="text-caption text-ink-3">Outflow</p>
                <p className="text-[clamp(0.72rem,2.3vw,0.9rem)] font-semibold tabular-nums whitespace-nowrap text-ink-2">{fmt(monthCloseSummary.totalOutflow)}</p>
              </div>
              <div className="mini-panel p-2.5">
                <p className="text-caption text-ink-3">{monthCloseSummary.timelineLabel}</p>
                <p className="text-[clamp(0.72rem,2.3vw,0.9rem)] font-semibold tabular-nums whitespace-nowrap text-ink-2">{monthCloseSummary.timelineValue}</p>
              </div>
            </div>

            <p className="text-[11px] text-ink-3">{monthCloseSummary.message}</p>
            <p className="text-[11px] text-ink-3 mt-1.5">
              {monthCloseSummary.confidenceLabel}: {monthCloseSummary.confidenceHint}
            </p>

            <div className="flex flex-wrap gap-2 mt-2.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate(`/transactions?month=${monthParam}`)}
              >
                Open month transactions
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate(`/transactions?month=${monthParam}&type=expense`)}
              >
                Review expenses
              </Button>
            </div>
          </div>
          )}

          {heavyReady && (inflow > 0 || spent > 0 || invested > 0) && (
            <div className="fade-up fade-up-5">
              <Suspense fallback={<MonthlyChartFallback />}>
                <CashflowWaterfallChart
                  totalIncome={earned}
                  totalRepayments={repayments}
                  totalExpense={spent}
                  totalInvestment={invested}
                  periodLabel="Monthly"
                />
              </Suspense>
            </div>
          )}

          {heavyReady && (categoryVelocitySignal || budgetPressureSignal || dailyVariabilitySignal) && (
            <div className="fade-up fade-up-6 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {categoryVelocitySignal && (
                <div className="card p-3.5 border-0">
                  <p className="text-[11px] text-ink-3 tracking-wide">Highest category velocity</p>
                  <p className="text-[14px] font-semibold text-ink mt-1 truncate" title={categoryVelocitySignal.label}>
                    {categoryVelocitySignal.label}
                  </p>
                  <p className={`text-[12px] mt-1 tabular-nums ${bandTextClass(categoryVelocitySignal.tone)}`}>
                    {categoryVelocitySignal.sharePct}% of spend · {fmt(categoryVelocitySignal.spend)}
                  </p>
                  <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                    {fmt(categoryVelocitySignal.daily)} per day
                  </p>
                </div>
              )}

              {budgetPressureSignal && (
                <div className="card p-3.5 border-0">
                  <p className="text-[11px] text-ink-3 tracking-wide">Budget pressure</p>
                  <p className={`text-[14px] font-semibold mt-1 ${bandTextClass(budgetPressureSignal.tone)}`}>
                    {budgetPressureSignal.tone === 'high' ? 'Overrun detected' : budgetPressureSignal.tone === 'watch' ? 'Near limit' : 'Within limits'}
                  </p>
                  <p className="text-[12px] text-ink-2 mt-1 truncate" title={budgetPressureSignal.top.label}>
                    {budgetPressureSignal.top.label}
                  </p>
                  <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                    {budgetPressureSignal.top.utilization}% utilization · {budgetPressureSignal.overrunCount} overrun, {budgetPressureSignal.warningCount} warning
                  </p>
                </div>
              )}

              {dailyVariabilitySignal && (
                <div className="card p-3.5 border-0">
                  <p className="text-[11px] text-ink-3 tracking-wide">Daily variability</p>
                  <p className={`text-[14px] font-semibold mt-1 ${bandTextClass(dailyVariabilitySignal.tone)}`}>
                    {dailyVariabilitySignal.tone === 'high' ? 'Chaotic pattern' : dailyVariabilitySignal.tone === 'watch' ? 'Volatile pattern' : 'Stable pattern'}
                  </p>
                  <p className="text-[12px] text-ink-2 mt-1 tabular-nums">
                    Avg {fmt(dailyVariabilitySignal.avg)} / day
                  </p>
                  <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                    CV {dailyVariabilitySignal.cvPct}% · {dailyVariabilitySignal.activeDays} active days
                  </p>
                </div>
              )}
            </div>
          )}

          {heavyReady && !monthlyExpenseTotalsLoading && Object.keys(monthlyExpenseDailyTotals).length > 0 && (
            <div className="fade-up fade-up-7">
              <Suspense fallback={<MonthlyChartFallback />}>
                <DailySpendTrend
                  dailyTotals={monthlyExpenseDailyTotals}
                  year={year}
                  month={month}
                  onReviewExpenses={() => navigate(`/transactions?month=${monthParam}&type=expense`)}
                  onReviewPeakDay={(dateISO) => navigate(`/transactions?month=${monthParam}&type=expense&day=${encodeURIComponent(dateISO)}`)}
                />
              </Suspense>
            </div>
          )}

          {heavyReady && merchantRows.length > 0 && (
            <div className="fade-up fade-up-8">
              <MerchantIntelCard
                txnRows={merchantRows}
                onReviewExpenses={() => navigate(`/transactions?month=${monthParam}&type=expense`)}
                onReviewMerchant={(merchant) => navigate(`/transactions?month=${monthParam}&type=expense&q=${encodeURIComponent(merchant?.queryText || merchant?.label || '')}`)}
              />
            </div>
          )}

          {heavyReady && allCatEntries.length > 0 && (
            <div className="fade-up fade-up-9">
              <CategorySpendingChart
                entries={allCatEntries}
                total={categoryTotal}
                month={month}
                year={year}
                subtitle="Ranked category share with exact spend values"
                budgetMap={bMap}
                onManageBudgets={!isViewingPartner ? () => setShowBudgetSheet(true) : undefined}
              />
            </div>
          )}

          </>
          )}
        </motion.div>
      )}
      </AnimatePresence>

      <BudgetSheet
        open={showBudgetSheet}
        onClose={() => setShowBudgetSheet(false)}
        budgets={budgets}
        byCategory={data?.byCategory || {}}
      />
      <PartnerViewBanner />
    </PageHeaderPage>
  )
}
