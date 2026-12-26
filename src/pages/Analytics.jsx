import { useCategoryLabel } from '../hooks/useUserCategories'
import { lazy, Suspense, useState, useMemo } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { M3_SPRING_SPATIAL } from '../lib/animations'
import { useYearSummary, useYearDailyExpenseTotals, useBalanceAsOf } from '../hooks/useTransactions'
import { fmt, todayStr } from '../lib/utils'
import { isActiveMonth, positiveMonthCount, rankedCategoryShare } from '../lib/analyticsMetrics'
import { savingsRate as computeSavingsRate, formatSavingsRate, netCashflow } from '../lib/cashflow'
import { bandTextClass, scoreHealthBand, scoreRiskBand } from '../lib/insightBands'
import PageHeaderPage from '../components/layout/PageHeaderPage'
import { MONTH_SHORT } from '../lib/constants'
import { MONTH_FILTER_MIN_YEAR, MONTH_FILTER_MAX_YEAR } from '../lib/dateUtils'
import { safeNumber, clampNumber } from '../lib/safeNumber'
import { useNavigate } from 'react-router-dom'
import SkeletonLayout from '../components/common/SkeletonLayout'
import PickerNavigator from '../components/common/PickerNavigator'
import EmptyState from '../components/common/EmptyState'
import LoadErrorCard from '../components/common/LoadErrorCard'
import { getAuthUserId } from '../lib/authStore'
import { useActiveWallet } from '../lib/walletStore'
import CalendarHeatmap from '../components/cards/analytics/CalendarHeatmap'
import PartnerViewBanner from '../components/common/PartnerViewBanner'

// Lazy-load heavy chart components to defer ~264KB charts vendor bundle
const YearOverYearCards = lazy(() => import('../components/cards/analytics/YearOverYearCards'))
const YearlyPortfolioSnapshotCard = lazy(() => import('../components/cards/analytics/YearlyPortfolioSnapshotCard'))
const InvestmentConsistencyCard = lazy(() => import('../components/cards/analytics/InvestmentConsistencyCard'))
const CashFlowChart = lazy(() => import('../components/analytics/AnalyticsCharts').then(m => ({ default: m.CashFlowChart })))
const CashflowWaterfallChart = lazy(() => import('../components/analytics/AnalyticsCharts').then(m => ({ default: m.CashflowWaterfallChart })))
const SurplusTrajectoryChart = lazy(() => import('../components/analytics/AnalyticsCharts').then(m => ({ default: m.SurplusTrajectoryChart })))
const WhatIfSimulatorCard = lazy(() => import('../components/analytics/AnalyticsCharts').then(m => ({ default: m.WhatIfSimulatorCard })))
const RunwayCoverageChart = lazy(() => import('../components/analytics/AnalyticsCharts').then(m => ({ default: m.RunwayCoverageChart })))

function ChartSkeleton({ height = 'h-[200px]' }) {
  return <div className={`card p-4 ${height} flex items-center justify-center`}><div className="h-3 w-32 rounded-full shimmer opacity-60" /></div>
}

// ── Main page ─────────────────────────────────────────────────────────────
export default function Analytics() {
  const navigate = useNavigate()
  const activeWalletUserId = useActiveWallet()
  const isViewingPartner = !!activeWalletUserId && activeWalletUserId !== getAuthUserId()
  const now = new Date()
  const currentYear = now.getFullYear()
  const [year, setYear] = useState(currentYear)
  const [pageDirection, setPageDirection] = useState(0)

  const { data, loading, error: yearError, refetch: refetchYear } = useYearSummary(year)
  const { data: yearDailyTotals, loading: yearDailyLoading } = useYearDailyExpenseTotals(year)
  const { balance: currentBalance } = useBalanceAsOf(todayStr())

  const flowTrendData = useMemo(() => (data?.monthly || [])
    .map((m, i) => ({
      name: MONTH_SHORT[i],
      Income: Math.round(safeNumber(m?.income)),
      Repayments: Math.round(safeNumber(m?.repayments)),
      Spent: Math.round(safeNumber(m?.expense)),
      Invested: Math.round(safeNumber(m?.investment)),
      Outflow: Math.round(safeNumber(m?.expense) + safeNumber(m?.investment)),
    })), [data?.monthly])

  const surplusData = useMemo(() => (data?.monthly || [])
    .map((m, i) => ({
      name: MONTH_SHORT[i],
      Net: Math.round(netCashflow({ income: m?.income, repayments: m?.repayments, expense: m?.expense, investment: m?.investment })),
    })), [data?.monthly])

  const yoyYears = useMemo(() => {
    const startYear = Math.max(MONTH_FILTER_MIN_YEAR, year - 7)
    return Array.from({ length: year - startYear + 1 }, (_, index) => startYear + index)
      .filter((value) => value >= MONTH_FILTER_MIN_YEAR && value <= MONTH_FILTER_MAX_YEAR)
  }, [year])

  const allCatEntries = useMemo(() => Object.entries(data?.byCategory || {})
    .map(([key, value]) => [key, safeNumber(value)])
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1]), [data?.byCategory])
  const categoryLabel = useCategoryLabel()
  const scenarioCategories = useMemo(() => allCatEntries.map(([id, value]) => ({
    id,
    label: categoryLabel(id),
    value: safeNumber(value),
  })), [allCatEntries, categoryLabel])

  const vehicleData = useMemo(
    () => Object.entries(data?.byVehicle || {})
      .map(([key, value]) => [key, safeNumber(value)])
      .filter(([, value]) => value > 0)
      .sort((a, b) => b[1] - a[1]),
    [data?.byVehicle]
  )

  const yearSummaryCard = useMemo(() => {
    const income = safeNumber(data?.totalIncome)
    const expense = safeNumber(data?.totalExpense)
    const investment = safeNumber(data?.totalInvestment)
    const outflow = expense + investment
    const net = netCashflow({ income, repayments: data?.totalRepayments, expense, investment })
    const savingsRate = computeSavingsRate(income, expense)

    const monthlyRows = (data?.monthly || [])
      .map((row) => ({
        income: safeNumber(row?.income),
        repayments: safeNumber(row?.repayments),
        expense: safeNumber(row?.expense),
        investment: safeNumber(row?.investment),
      }))

    const { positive: positiveMonths, active: activeMonths } = positiveMonthCount(monthlyRows)
    const band = scoreHealthBand(savingsRate ?? 0, { healthy: 20, watch: 5 })

    return {
      income,
      outflow,
      net,
      savingsRate,
      positiveMonths,
      activeMonths,
      band,
    }
  }, [data?.monthly, data?.totalIncome, data?.totalRepayments, data?.totalExpense, data?.totalInvestment])

  const yearHealthSignal = useMemo(() => {
    const monthlyRows = (data?.monthly || [])
      .map((row) => ({
        income: safeNumber(row?.income),
        repayments: safeNumber(row?.repayments),
        expense: safeNumber(row?.expense),
        investment: safeNumber(row?.investment),
      }))
      .filter(isActiveMonth)

    if (!monthlyRows.length) return null

    const { positive: positiveMonths } = positiveMonthCount(monthlyRows)
    const avgSavings = data?.avgSavings ?? null

    const outflowSeries = monthlyRows
      .map((row) => row.expense + row.investment)
      .filter((value) => value > 0)

    const outflowMean = outflowSeries.length
      ? outflowSeries.reduce((sum, value) => sum + value, 0) / outflowSeries.length
      : 0

    const outflowVariance = outflowSeries.length
      ? outflowSeries.reduce((sum, value) => sum + ((value - outflowMean) ** 2), 0) / outflowSeries.length
      : 0

    const outflowCv = outflowMean > 0 ? Math.sqrt(outflowVariance) / outflowMean : 0

    const positiveScore = (positiveMonths / monthlyRows.length) * 50
    const savingsScore = clampNumber(((avgSavings ?? 0) + 10) * 1.5, 0, 30)
    const stabilityScore = clampNumber(20 - (outflowCv * 20), 0, 20)
    const score = Math.round(positiveScore + savingsScore + stabilityScore)
    const band = scoreHealthBand(score, { healthy: 74, watch: 58 })

    return {
      score,
      band,
      positiveMonths,
      activeMonths: monthlyRows.length,
      avgSavings,
    }
  }, [data?.monthly, data?.avgSavings])

  const expenseConcentrationSignal = useMemo(() => {
    const totalExpense = safeNumber(data?.totalExpense)
    if (totalExpense <= 0) return null

    // The top three of three or fewer categories is always 100%.
    const top = rankedCategoryShare(data?.byCategory, { minCategories: 4, top: 3 })
    if (!top) return null
    const topThreeAmount = top.rows.slice(0, 3).reduce((sum, [, amount]) => sum + amount, 0)
    const topThreePct = Math.round((topThreeAmount / totalExpense) * 100)
    const band = scoreRiskBand(topThreePct, { high: 65, watch: 45 })

    return {
      topThreePct,
      topCategoryLabel: categoryLabel(top.categoryId),
      topCategoryAmount: top.amount,
      band,
    }
  }, [data?.totalExpense, data?.byCategory, categoryLabel])

  const hasYearData = useMemo(() => {
    return (
      Number(data?.totalIncome || 0) > 0 ||
      Number(data?.totalExpense || 0) > 0 ||
      Number(data?.totalInvestment || 0) > 0 ||
      allCatEntries.length > 0 ||
      vehicleData.length > 0
    )
  }, [
    data?.totalIncome,
    data?.totalExpense,
    data?.totalInvestment,
    allCatEntries.length,
    vehicleData.length,
  ])

  return (
    <PageHeaderPage title="Analytics">

      {/* ── Year navigator ────────────────────────────────────────────── */}
      <PickerNavigator
        className="mb-3"
        label={year}
        onPrev={() => {
          setPageDirection(-1)
          setYear((y) => Math.max(MONTH_FILTER_MIN_YEAR, y - 1))
        }}
        onNext={() => {
          setPageDirection(1)
          setYear((y) => Math.min(MONTH_FILTER_MAX_YEAR, y + 1))
        }}
        mode="year"
        year={year}
        minYear={MONTH_FILTER_MIN_YEAR}
        maxYear={MONTH_FILTER_MAX_YEAR}
        onSelectYear={(selectedYear) => {
          const clamped = Math.min(MONTH_FILTER_MAX_YEAR, Math.max(MONTH_FILTER_MIN_YEAR, selectedYear))
          if (clamped !== year) setPageDirection(clamped > year ? 1 : -1)
          setYear(clamped)
        }}
      />

      <AnimatePresence mode="wait" initial={false}>
      {loading ? (
        <motion.div
          key="analytics-loading"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
        >
          <SkeletonLayout
            sections={[
              { type: 'grid', cols: 2, count: 4, height: 'h-[110px]' },
              { type: 'block', height: 'h-[220px]' },
              { type: 'block', height: 'h-[170px]' },
              { type: 'block', height: 'h-[180px]' },
            ]}
          />
        </motion.div>
      ) : yearError && !data ? (
        <motion.div
          key="analytics-error"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
        >
          <LoadErrorCard title={`Couldn’t load ${year}`} onRetry={refetchYear} />
        </motion.div>
      ) : (
        <motion.div
          key={year}
          initial={pageDirection === 0 ? false : { opacity: 0, x: pageDirection * 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: pageDirection === 0 ? 0 : pageDirection * -16 }}
          transition={M3_SPRING_SPATIAL}
          className="page-stack overflow-x-clip"
        >
          {hasYearData ? (
            <>
              <div className="fade-up fade-up-1 card p-3.5 border-0">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div>
                    <p className="text-[11px] text-ink-3 tracking-wide">Year summary</p>
                    <p className="text-[14px] font-semibold text-ink mt-1">{year}</p>
                  </div>
                  <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-pill ${yearSummaryCard.band === 'healthy' ? 'bg-income-bg text-income-text' : yearSummaryCard.band === 'watch' ? 'bg-brand-container text-on-brand-container' : 'bg-warning-bg text-warning-text'}`}>
                    {yearSummaryCard.band === 'healthy' ? 'Healthy' : yearSummaryCard.band === 'watch' ? 'Watch' : 'Stressed'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="mini-panel px-3 py-2.5">
                    <p className="text-[11px] text-ink-3 uppercase tracking-wide">Income</p>
                    <p className="text-[13px] font-semibold tabular-nums text-income-text mt-1">{fmt(yearSummaryCard.income)}</p>
                  </div>
                  <div className="mini-panel px-3 py-2.5">
                    <p className="text-[11px] text-ink-3 uppercase tracking-wide">Outflow</p>
                    <p className="text-[13px] font-semibold tabular-nums text-ink mt-1">{fmt(yearSummaryCard.outflow)}</p>
                  </div>
                  <div className="mini-panel px-3 py-2.5">
                    <p className="text-[11px] text-ink-3 uppercase tracking-wide">Net</p>
                    <p className={`text-[13px] font-semibold tabular-nums mt-1 ${yearSummaryCard.net >= 0 ? 'text-income-text' : 'text-warning-text'}`}>
                      {yearSummaryCard.net >= 0 ? '+' : '-'}{fmt(Math.abs(yearSummaryCard.net))}
                    </p>
                  </div>
                  <div className="mini-panel px-3 py-2.5">
                    <p className="text-[11px] text-ink-3 uppercase tracking-wide">Savings</p>
                    <p className={`text-[13px] font-semibold tabular-nums mt-1 ${bandTextClass(yearSummaryCard.band)}`}>
                      {formatSavingsRate(yearSummaryCard.savingsRate)}
                    </p>
                  </div>
                </div>

                <p className="text-[11px] text-ink-3 mt-2 tabular-nums">
                  {yearSummaryCard.positiveMonths}/{yearSummaryCard.activeMonths || 0} months closed positive
                </p>
              </div>

              {(yearDailyLoading || Object.keys(yearDailyTotals || {}).length > 0) && (
                <div className="fade-up fade-up-2">
                  <CalendarHeatmap
                    dailyTotals={yearDailyTotals}
                    year={year}
                    loading={yearDailyLoading}
                  />
                </div>
              )}

              {(yearHealthSignal || expenseConcentrationSignal) && (
                <div className="fade-up fade-up-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {yearHealthSignal && (
                    <div className="card p-3.5 border-0">
                      <p className="text-[11px] text-ink-3 tracking-wide">Year health score</p>
                      <p className={`text-[18px] font-semibold tabular-nums mt-1 ${bandTextClass(yearHealthSignal.band)}`}>
                        {yearHealthSignal.score}/100
                      </p>
                      <p className="text-[11px] text-ink-2 mt-1">
                        {yearHealthSignal.positiveMonths}/{yearHealthSignal.activeMonths} months closed positive
                      </p>
                      <p className="text-[11px] text-ink-3 mt-1 tabular-nums">
                        Avg savings rate {formatSavingsRate(yearHealthSignal.avgSavings)}
                      </p>
                    </div>
                  )}

                  {expenseConcentrationSignal && (
                    <div className="card p-3.5 border-0">
                      <p className="text-[11px] text-ink-3 tracking-wide">Expense concentration</p>
                      <p className={`text-[18px] font-semibold tabular-nums mt-1 ${bandTextClass(expenseConcentrationSignal.band)}`}>
                        {expenseConcentrationSignal.topThreePct}%
                      </p>
                      <p className="text-[11px] text-ink-2 mt-1">
                        Top 3 categories share of annual spend
                      </p>
                      <p className="text-[11px] text-ink-3 mt-1 tabular-nums truncate" title={expenseConcentrationSignal.topCategoryLabel}>
                        {expenseConcentrationSignal.topCategoryLabel}: {fmt(expenseConcentrationSignal.topCategoryAmount)}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {Number(data?.totalInvestment || 0) > 0 && (
                <div className="fade-up fade-up-4">
                  <Suspense fallback={<ChartSkeleton height="h-[340px]" />}>
                    <YearlyPortfolioSnapshotCard data={data} vehicleData={vehicleData} isViewingPartner={isViewingPartner} />
                  </Suspense>
                </div>
              )}


              {/* ── 2. Year-over-year context ───────────────────────── */}
              {yoyYears.length >= 2 && (
                <div className="fade-up fade-up-5">
                  <Suspense fallback={<ChartSkeleton height="h-[380px]" />}>
                    <YearOverYearCards years={yoyYears} currentYear={year} enabled />
                  </Suspense>
                </div>
              )}

              {/* ── 3. Performance trends ─────────────────────────────── */}
              <div className="fade-up fade-up-6">
                <Suspense fallback={<ChartSkeleton height="h-[280px]" />}>
                  <CashFlowChart
                    chartData={flowTrendData}
                    totalIncome={data?.totalIncome}
                  />
                </Suspense>
              </div>
              <div className="fade-up fade-up-7">
                <Suspense fallback={<ChartSkeleton height="h-[280px]" />}>
                  <CashflowWaterfallChart
                    flowData={flowTrendData}
                    totalIncome={data?.totalIncome}
                    totalRepayments={data?.totalRepayments}
                    totalExpense={data?.totalExpense}
                    totalInvestment={data?.totalInvestment}
                    periodLabel="Yearly"
                  />
                </Suspense>
              </div>
              <div className="fade-up fade-up-8">
                <Suspense fallback={<ChartSkeleton height="h-[250px]" />}>
                  <SurplusTrajectoryChart netData={surplusData} />
                </Suspense>
              </div>

              {Number(data?.totalInvestment || 0) > 0 && (
                <div className="fade-up fade-up-9">
                  <Suspense fallback={<ChartSkeleton height="h-[260px]" />}>
                    <InvestmentConsistencyCard monthlyData={data?.monthly} year={year} />
                  </Suspense>
                </div>
              )}

              <div className="fade-up fade-up-9">
                <Suspense fallback={<ChartSkeleton height="h-[270px]" />}>
                  <RunwayCoverageChart
                    flowData={flowTrendData}
                    currentBalance={currentBalance}
                  />
                </Suspense>
              </div>

              {Number(data?.totalExpense || 0) > 0 && (
                <div className="fade-up fade-up-9">
                  <Suspense fallback={<ChartSkeleton height="h-[310px]" />}>
                    <WhatIfSimulatorCard
                      categories={scenarioCategories}
                      totalIncome={data?.totalIncome}
                      totalRepayments={data?.totalRepayments}
                      totalExpense={data?.totalExpense}
                      totalInvestment={data?.totalInvestment}
                    />
                  </Suspense>
                </div>
              )}


            </>
          ) : (
            <EmptyState
              className="py-10"
              imageUrl="/illustrations/yearly_empty.webp"
              title={isViewingPartner ? `No data found` : `No data for ${year}`}
              description={isViewingPartner ? `This partner has no transactions for the year ${year}.` : "This year is empty right now. Add transactions to unlock yearly trends, category intelligence, and YoY comparisons."}
              actionLabel={isViewingPartner ? undefined : (year === currentYear ? 'Add transaction' : 'Go to current year')}
              onAction={isViewingPartner ? undefined : () => {
                if (year === currentYear) {
                  navigate('/transactions')
                  return
                }
                if (currentYear !== year) setPageDirection(currentYear > year ? 1 : -1)
                setYear(currentYear)
              }}
              secondaryLabel={isViewingPartner ? undefined : (year === currentYear ? undefined : 'Add transaction')}
              onSecondaryAction={isViewingPartner ? undefined : (year === currentYear ? undefined : () => navigate('/transactions'))}
            />
          )}

        </motion.div>
      )}
      </AnimatePresence>
      <PartnerViewBanner />
    </PageHeaderPage>
  )
}

